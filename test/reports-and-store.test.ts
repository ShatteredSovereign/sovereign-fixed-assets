import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import {
  createFixedAssetsModuleAdapter,
  createStandaloneContext,
  FIXED_ASSETS_CONTRACT_TAG,
  FIXED_ASSETS_MODULE_MANIFEST,
  resolveFixedAssetsBaseDir,
  SOVEREIGN_MODULE_CONTRACT,
} from '../src/module/contract.ts';
import { exportAssetsToCsv, importAssetsFromCsv } from '../src/reports/csv-migration.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { generateForm4797 } from '../src/reports/form-4797.ts';
import { buildGlSyncBatch } from '../src/reports/gl-sync.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';

describe('reports, CSV migration, store & sovereign.module.v1 contract', () => {
  it('imports Asset Keeper Pro / Fixed Assets CS CSV and exports formula-safe Sovereign CSV', () => {
    const akpCsv = [
      'Asset No,Asset Description,Group,Date In Service,Tax Cost,Tax Life,Section 179,Bus Use',
      'AK-1,=Malicious Laptop,computers,03/15/2025,"$2,500.00",5,0,100%',
      'AK-2,Delivery Van,vehicles,2025-05-01,45000.00,5,10000,80%',
    ].join('\n');

    const imported = importAssetsFromCsv(akpCsv, 'asset-keeper');
    assert.equal(imported.length, 2);
    assert.equal(imported[0]?.placedInServiceDate, '2025-03-15');
    assert.equal(imported[1]?.listedProperty, 'passenger-auto');
    assert.equal(imported[1]?.businessUseBps, 8_000n);

    const exported = exportAssetsToCsv(imported);
    assert.ok(exported.includes("'=Malicious Laptop"));
    assert.throws(() => importAssetsFromCsv('only_header\n'), FixedAssetError);
    assert.throws(() => importAssetsFromCsv('a,b\n1,2\n'), FixedAssetError);
  });

  it('generates Form 4562, Form 4797, and balanced GL sync batch with deterministic idempotency keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-store-'));
    try {
      const ctx = createStandaloneContext({ dataDir: dir, companyName: 'Acme CPA', taxYear: 2025 });
      const adapter = createFixedAssetsModuleAdapter(ctx);
      assert.equal(adapter.manifest.contract, SOVEREIGN_MODULE_CONTRACT);
      assert.equal(adapter.manifest.moduleContractTag, FIXED_ASSETS_CONTRACT_TAG);
      assert.equal(adapter.manifest.id, 'fixed-assets');
      assert.equal(FIXED_ASSETS_MODULE_MANIFEST.standalone, true);

      adapter.store.init();
      adapter.store.addAsset({
        id: 'F1',
        name: 'Server Rack',
        category: 'computers',
        placedInServiceDate: '2024-02-01',
        costCents: 2_000_000n,
        propertyClass: 5,
        taxMethod: 'macrs-gds',
        sec179RequestedCents: 0n,
        bonusOptOut: true,
        listedProperty: 'none',
        businessUseBps: 10_000n,
        gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 0n },
      });
      adapter.store.addAsset({
        id: 'F2',
        name: 'Company Sedan',
        category: 'vehicles',
        placedInServiceDate: '2025-04-01',
        costCents: 4_000_000n,
        propertyClass: 5,
        taxMethod: 'macrs-gds',
        sec179RequestedCents: 500_000n,
        bonusOptOut: false,
        listedProperty: 'passenger-auto',
        businessUseBps: 9_000n,
        gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 500_000n },
      });
      adapter.store.recordDisposal('F1', {
        disposedDate: '2025-08-15',
        proceedsCents: 1_800_000n,
        sellingExpensesCents: 50_000n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      });

      const f4562 = generateForm4562(adapter.store.listAssets(), 2025);
      assert.ok(f4562.partIV.line22TotalDeductionCents > 0n);
      assert.equal(f4562.partV.listedAssets.length, 1);

      const f4797 = generateForm4797(adapter.store.listAssets(), 2025);
      assert.equal(f4797.disposals.length, 1);
      assert.ok(f4797.partIII.line25bSec1245RecaptureCents > 0n);

      const gl1 = buildGlSyncBatch(adapter.store.listAssets(), 2025, 'gaap');
      const gl2 = buildGlSyncBatch(adapter.store.listAssets(), 2025, 'gaap');
      assert.equal(gl1.balanced, true);
      assert.equal(gl1.totalDebitsCents, gl1.totalCreditsCents);
      assert.equal(gl1.entries[0]?.idempotencyKey, gl2.entries[0]?.idempotencyKey);

      assert.equal(adapter.store.verifyIntegrity().ok, true);
      assert.throws(() => adapter.store.addAsset(adapter.store.listAssets()[0]!, 'read-only'), FixedAssetError);

      // Tamper detection (FM-025)
      writeFileSync(join(adapter.store.moduleDir, 'assets.json'), '{"assets":[]}');
      assert.equal(adapter.store.verifyIntegrity().ok, false);

      // Resolve sqlite activeBooksPath to parent folder
      const sqliteCtx = { ...ctx, activeBooksPath: join(dir, 'books.sqlite') };
      assert.equal(resolveFixedAssetsBaseDir(sqliteCtx), dir);
      assert.equal(existsSync(join(dir, 'fixed-assets', 'assets.json')), true);
      assert.ok(new FixedAssetsStore(dir).listAssets().length === 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
