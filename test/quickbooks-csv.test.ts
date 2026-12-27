import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { FixedAssetError } from '../src/core/errors.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import { createStandaloneContext } from '../src/module/contract.ts';
import { importAssetsFromCsv, importAssetsFromCsvDetailed } from '../src/reports/csv-migration.ts';
import { importQuickBooksFixedAssetCsv } from '../src/reports/quickbooks-csv.ts';
import { mapQuickBooksCategory, mapQuickBooksMethod } from '../src/reports/quickbooks-map.ts';
import { isQuickBooksFixedAssetCsv } from '../src/reports/quickbooks-parse.ts';
import { importCsvFromUiBody } from '../src/ui/import-api.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';

const QB_HEADER = 'Asset Name,Purchase Description,Purchase Date,Purchase Cost,Asset Account,Accumulated Depreciation,Disposal Date,Sale Price,Asset Type,Useful Life,Method';

describe('QuickBooks Fixed Asset List CSV importer', () => {
  it('imports valid rows, ties accumulated depreciation, and records disposed assets', () => {
    const csv = [
      'Fixed Asset Item List',
      QB_HEADER,
      'Laptop,Dell XPS,03/15/2024,"$2,500.00",Computers,800.00,,,Computer,5,MACRS',
      'Delivery Van,Ford,2023-05-01,45000.00,Vehicles,12000.00,06/01/2025,18000.00,Automobile,5,MACRS',
      'Total,,,,,,,,,',
    ].join('\n');

    const result = importQuickBooksFixedAssetCsv(csv, 2026);
    assert.equal(result.assets.length, 2);
    assert.equal(result.assets[0]?.name, 'Laptop');
    assert.equal(result.assets[0]?.placedInServiceDate, '2024-03-15');
    assert.equal(result.assets[0]?.propertyClass, 5);
    assert.equal(result.assets[0]?.category, 'computers');
    assert.equal(result.assets[0]?.priorAccumulatedCents, 80_000n);
    assert.equal(result.assets[0]?.businessUseBps, 10_000n);
    assert.equal(result.assets[1]?.disposal?.disposedDate, '2025-06-01');
    assert.equal(result.assets[1]?.disposal?.proceedsCents, 1_800_000n);
    assert.equal(result.assets[1]?.listedProperty, 'passenger-auto');

    const laptop = result.assets[0];
    assert.ok(laptop);
    const computed = runPortfolioDepreciation([laptop], { taxYear: 2026, book: 'federal-tax' });
    const prior = computed.rows[0]?.priorAccumulatedCents ?? -1n;
    if (prior !== 80_000n) {
      assert.ok(result.warnings.some((w) => w.code === 'ACCUM_TIEOUT'));
    } else {
      assert.equal(result.warnings.filter((w) => w.code === 'ACCUM_TIEOUT').length, 0);
    }
  });

  it('emits review warnings for ambiguous categories and keeps auto-detect working', () => {
    const csv = [
      'Item,Date Acquired,Cost,Category,Useful Life,Method',
      'Shop Press,2025-02-01,9000,Equipment,,MACRS',
    ].join('\n');
    const detailed = importAssetsFromCsvDetailed(csv, 'auto');
    assert.equal(detailed.assets.length, 1);
    assert.equal(detailed.assets[0]?.propertyClass, 7);
    assert.ok(detailed.warnings.some((w) => w.code === 'LOW_CONFIDENCE_CATEGORY'));

    const leasehold = importQuickBooksFixedAssetCsv([
      QB_HEADER,
      'Office Buildout,TI,2024-01-10,20000,LHI,0,,,Leasehold Improvements,,MACRS',
    ].join('\n'));
    assert.ok(leasehold.warnings.some((w) => w.code === 'LOW_CONFIDENCE_CATEGORY'));
    assert.equal(leasehold.assets[0]?.category, 'leasehold-improvements');
  });

  it('fails closed on malformed dates, negative costs, hostile rows, and accum over cost', () => {
    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date\nX,100,not-a-date\n'), FixedAssetError);
    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date\nX,-5,2025-01-01\n'), FixedAssetError);
    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date\nX,"($1,234.56)",2025-01-01\n'), FixedAssetError);
    const zeroParen = importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date\nZero,($0.00),2025-01-01\n');
    assert.equal(zeroParen.assets[0]?.costCents, 0n);
    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date,Accumulated Depreciation\nX,100,2025-01-01,250\n'), FixedAssetError);
    assert.throws(() => importQuickBooksFixedAssetCsv('only-header\n'), FixedAssetError);
    assert.throws(
      () => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date,Disposal Date\nX,100,2025-06-01,2025-01-01\n'),
      FixedAssetError,
    );
    const hostile = importQuickBooksFixedAssetCsv([
      QB_HEADER,
      '"=cmd|calc",Ignore,2025-01-15,1000,FA,0,,,Computer,5,MACRS',
    ].join('\n'));
    assert.equal(hostile.assets[0]?.name, '=cmd|calc');
  });

  it('exposes QuickBooks import on the CLI and the local UI upload endpoint', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-qb-'));
    try {
      const file = join(dir, 'qb.csv');
      writeFileSync(file, [QB_HEADER, 'Desk,Oak,2025-04-01,1200.00,Furniture,0,,,Furniture,7,MACRS'].join('\n'));
      let out = '';
      const code = await runCli(['import-csv', '--dir', dir, '--file', file, '--format', 'quickbooks-csv', '--json'], {
        stdout: (t) => { out += t; },
        stderr: () => {},
      });
      assert.equal(code, 0);
      assert.equal((JSON.parse(out) as { imported: number }).imported, 1);

      const ui = await startFixedAssetsUiServer({
        context: createStandaloneContext({ dataDir: dir, taxYear: 2025 }),
        port: 0,
      });
      try {
        const home = await (await fetch(ui.url + '/')).text();
        assert.ok(home.includes('csv-drop'));
        assert.ok(home.includes('QuickBooks Fixed Asset List'));
        const imported = await fetch(ui.url + '/api/import-csv', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
          body: JSON.stringify({
            format: 'quickbooks-csv',
            csv: [QB_HEADER, 'Chair,Mesh,2025-05-01,400.00,Furniture,0,,,Furniture,7,SL'].join('\n'),
          }),
        });
        assert.equal(imported.status, 201);
        const body = await imported.json() as { imported: number };
        assert.equal(body.imported, 1);
        const bad = await fetch(ui.url + '/api/import-csv', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
          body: JSON.stringify({ csv: '' }),
        });
        assert.equal(bad.status, 400);
      } finally {
        await ui.close();
      }

      const sovereign = importAssetsFromCsv('name,placed_in_service,cost\nPrinter,2025-02-01,1200\n');
      assert.equal(sovereign[0]?.name, 'Printer');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('covers category mapping, ADS methods, missing sale price, and hostile UI bodies', () => {
    assert.equal(mapQuickBooksMethod('Straight Line').taxMethod, 'macrs-ads');
    assert.equal(mapQuickBooksMethod('ADS').ads, true);
    assert.equal(mapQuickBooksMethod('MACRS').taxMethod, 'macrs-gds');
    assert.equal(mapQuickBooksCategory('', '27.5 years').category, 'residential-building');
    assert.equal(mapQuickBooksCategory('', '39').propertyClass, 39);
    assert.equal(mapQuickBooksCategory('', '15').category, 'land-improvements');
    assert.equal(mapQuickBooksCategory('', '7').category, 'furniture-fixtures');
    assert.equal(mapQuickBooksCategory('', '5').category, 'machinery-equipment');
    assert.equal(mapQuickBooksCategory('Residential Rental', '').convention, 'MM');
    assert.equal(mapQuickBooksCategory('Warehouse', '').propertyClass, 39);
    assert.equal(mapQuickBooksCategory('Land', '').confidence, 'low');
    assert.equal(mapQuickBooksCategory('Building', '').confidence, 'low');
    assert.equal(mapQuickBooksCategory('Mystery', 'n/a').confidence, 'low');
    assert.equal(isQuickBooksFixedAssetCsv(['name', 'cost']), false);
    assert.equal(isQuickBooksFixedAssetCsv(['item', 'cost', 'date', 'category']), true);

    const disposed = importQuickBooksFixedAssetCsv([
      'Asset Name,Purchase Date,Purchase Cost,Disposal Date,Asset Type,Useful Life,Method,Asset ID',
      'Old Press,2022-01-15,5000,2025-03-01,Machinery,7,Straight Line,QB-PRESS',
    ].join('\n'));
    assert.equal(disposed.assets[0]?.id, 'QB-PRESS');
    assert.equal(disposed.assets[0]?.taxMethod, 'macrs-ads');
    assert.ok(disposed.warnings.some((w) => w.code === 'DISPOSED_MISSING_PRICE'));

    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost\nX,100\n'), FixedAssetError);
    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date\nX,abc,2025-01-01\n'), FixedAssetError);
    assert.throws(() => importQuickBooksFixedAssetCsv('Asset Name,Purchase Cost,Purchase Date\nX,100,\n'), FixedAssetError);

    const dir = mkdtempSync(join(tmpdir(), 'sfa-qb-ui-body-'));
    try {
      const store = new FixedAssetsStore(dir);
      store.init();
      const ctx = createStandaloneContext({ dataDir: dir, taxYear: 2025 });
      assert.throws(() => importCsvFromUiBody('{', store, ctx), FixedAssetError);
      assert.throws(() => importCsvFromUiBody('[]', store, ctx), FixedAssetError);
      assert.throws(() => importCsvFromUiBody('null', store, ctx), FixedAssetError);
      assert.throws(() => importCsvFromUiBody(JSON.stringify({ csv: 'name,placed_in_service,cost\nA,2025-01-01,1', format: 'nope' }), store, ctx), FixedAssetError);
      const auto = importCsvFromUiBody(JSON.stringify({ csv: 'name,placed_in_service,cost\nAutoAsset,2025-01-01,10', format: '' }), store, ctx);
      assert.equal(auto.imported, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
