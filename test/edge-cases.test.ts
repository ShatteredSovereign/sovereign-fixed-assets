import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { checkForUpdate } from '../src/cli/check-update.ts';
import { parseFlags } from '../src/cli/commands.ts';
import { buildFeedbackDraft, formatFeedbackText } from '../src/cli/feedback.ts';
import { formatUpdateText, runCli } from '../src/cli/main.ts';
import { processTerminalFacts, showStarLinks } from '../src/cli/star-links.ts';
import { buildAgeHintLine } from '../src/cli/update-notice.ts';
import { FixedAssetError } from '../src/core/errors.ts';
import { getAnnualTaxLimits } from '../src/tax-tables/statutory-limits.ts';
import { calculateDisposal, computeExchange1031 } from '../src/engine/disposals.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import {
  createFixedAssetsModuleAdapter,
  createStandaloneContext,
  resolveFixedAssetsBaseDir,
} from '../src/module/contract.ts';
import { importAssetsFromCsv } from '../src/reports/csv-migration.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { generateForm4797 } from '../src/reports/form-4797.ts';
import { buildGlSyncBatch } from '../src/reports/gl-sync.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';
import { renderDashboardHtml } from '../src/ui/views.ts';

function baseAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'E-1',
    name: 'Test Machine',
    category: 'machinery-equipment',
    placedInServiceDate: '2024-04-10',
    costCents: 10_000_000n,
    propertyClass: 7,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 0n },
    ...overrides,
  };
}

describe('Adversarial & Edge-Case Coverage', () => {
  it('handles short-term ordinary disposal, long-term §1231 loss, and GL loss journal entry', () => {
    const shortTerm = baseAsset({
      id: 'ST-1',
      placedInServiceDate: '2025-02-01',
      costCents: 1_000_000n,
      propertyClass: 5,
      disposal: {
        disposedDate: '2025-09-01',
        proceedsCents: 1_200_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const ltLoss = baseAsset({
      id: 'LT-LOSS',
      placedInServiceDate: '2023-01-15',
      costCents: 5_000_000n,
      propertyClass: 5,
      disposal: {
        disposedDate: '2025-06-15',
        proceedsCents: 500_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });

    const dShort = calculateDisposal([shortTerm], 'ST-1');
    assert.equal(dShort.isLongTerm, false);
    assert.ok(dShort.ordinaryGainLossCents > 0n);

    const dLoss = calculateDisposal([ltLoss], 'LT-LOSS');
    assert.equal(dLoss.isLongTerm, true);
    assert.ok(dLoss.section1231GainLossCents < 0n);

    const f4797 = generateForm4797([shortTerm, ltLoss], 2025);
    assert.equal(f4797.disposals.length, 2);
    assert.ok(f4797.partI.line2DirectSec1231GainLossCents < 0n);
    assert.ok(f4797.partII.line10ShortTermOrdinaryCents > 0n);

    const gl = buildGlSyncBatch([shortTerm, ltLoss], 2025, 'gaap');
    assert.equal(gl.balanced, true);
    assert.ok(gl.entries.some((e) => e.lines.some((l) => l.accountCode === '7200')));

    // Error paths on disposals & 1031
    assert.throws(() => calculateDisposal([shortTerm], 'MISSING'), FixedAssetError);
    assert.throws(() => calculateDisposal([baseAsset({ id: 'NODISP' })], 'NODISP'), FixedAssetError);
    assert.throws(
      () => calculateDisposal([baseAsset({
        id: 'BADDATE',
        placedInServiceDate: '2025-06-01',
        disposal: {
          disposedDate: '2025-01-01', proceedsCents: 0n, sellingExpensesCents: 0n,
          disposedPortionBps: 10_000n, reason: 'sale',
        },
      })], 'BADDATE'),
      FixedAssetError,
    );
    assert.throws(
      () => computeExchange1031([], {
        relinquishedAssetId: 'NOPE', replacementAssetId: 'R2', replacementName: 'X',
        exchangeDate: '2025-01-01', fairMarketValueReceivedCents: 100n, bootReceivedCents: 0n, bootPaidCents: 0n,
      }),
      FixedAssetError,
    );
  });

  it('covers ADS real property, GAAP disposal year & zero UOP units, and Form 4562 ADS/multi-asset buckets', () => {
    const adsRes = baseAsset({
      id: 'ADS-275',
      placedInServiceDate: '2025-03-01',
      propertyClass: 27.5,
      taxMethod: 'macrs-ads',
      adsRecoveryYears: 30,
    });
    const adsComm = baseAsset({
      id: 'ADS-39',
      placedInServiceDate: '2025-03-01',
      propertyClass: 39,
      taxMethod: 'macrs-ads',
    });
    const gdsA = baseAsset({ id: 'G1', placedInServiceDate: '2025-02-01', propertyClass: 5 });
    const gdsB = baseAsset({ id: 'G2', placedInServiceDate: '2025-04-01', propertyClass: 5 });
    const lowListed = baseAsset({
      id: 'L50',
      placedInServiceDate: '2025-02-01',
      propertyClass: 5,
      listedProperty: 'other-listed',
      businessUseBps: 4_000n,
    });
    const uopZero = baseAsset({
      id: 'UOP0',
      placedInServiceDate: '2025-01-01',
      gaap: { method: 'uop', usefulLifeYears: 5, salvageValueCents: 0n, totalEstimatedUnits: 0 },
      disposal: {
        disposedDate: '2025-06-01', proceedsCents: 100n, sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n, reason: 'retirement',
      },
    });

    const f4562 = generateForm4562([adsRes, adsComm, gdsA, gdsB, lowListed], 2025, {
      taxableIncomeLimitCents: 50_000_000n,
      priorSec179CarryforwardCents: 0n,
    });
    assert.ok(f4562.partIII.sectionCAdsTotalCents > 0n);
    assert.equal(f4562.partIII.sectionB.length, 1);
    assert.ok(f4562.partV.line27Total50PctOrLessCents > 0n);

    const gaapRun = runPortfolioDepreciation([uopZero], { taxYear: 2025, book: 'gaap' });
    assert.equal(gaapRun.rows[0]?.regularDepreciationCents, 0n);
    const futureGaap = runPortfolioDepreciation([uopZero], { taxYear: 2026, book: 'gaap' });
    assert.equal(futureGaap.rows.length, 0);
    const pastGaap = runPortfolioDepreciation([uopZero], { taxYear: 2024, book: 'gaap' });
    assert.equal(pastGaap.rows.length, 0);
  });

  it('covers store serialization of optional fields, error branches, and module adapter helpers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-edge-store-'));
    try {
      const store = new FixedAssetsStore(dir);
      const rich = baseAsset({
        id: 'RICH-1',
        description: 'Full metadata asset',
        adsRecoveryYears: 10,
        conventionOverride: 'HY',
        priorBusinessUseBps: 9_000n,
        exchange1031SourceId: 'OLD-1',
        state: { stateCode: 'NY', bonusConformity: false, sec179Conformity: true, sec179CapCents: 5_000_000n },
      });
      store.addAsset(rich);
      assert.equal(store.getAsset('RICH-1')?.state?.stateCode, 'NY');
      assert.equal(store.getAsset('MISSING'), null);

      assert.throws(() => store.addAsset(rich), FixedAssetError);
      assert.throws(() => store.addAsset(baseAsset({ id: '', name: 'X' })), FixedAssetError);
      assert.throws(() => store.addAsset(baseAsset({ id: 'BAD-BPS', businessUseBps: 15_000n })), FixedAssetError);
      assert.throws(() => store.importAssets([rich]), FixedAssetError);

      store.recordDisposal('RICH-1', {
        disposedDate: '2025-05-01', proceedsCents: 500n, sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n, reason: 'sale', notes: 'sold',
      });
      assert.throws(() => store.recordDisposal('RICH-1', {
        disposedDate: '2025-06-01', proceedsCents: 0n, sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n, reason: 'sale',
      }), FixedAssetError);

      const ctx = createStandaloneContext({ dataDir: dir, taxYear: 2025, seatRole: 'read-only' });
      const adapter = createFixedAssetsModuleAdapter(ctx);
      assert.equal(adapter.project(3).length, 3);
      assert.equal(resolveFixedAssetsBaseDir({ ...ctx, activeBooksPath: null }, dir), dir);

      // Corrupt ledger detection
      writeFileSync(join(store.moduleDir, 'assets.json'), '{"notAssets":1}');
      assert.throws(() => store.listAssets(), FixedAssetError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('covers CSV edge cases, CLI flags/feedback/update branches, and UI form-POST & read-only HTML', async () => {
    assert.throws(() => importAssetsFromCsv('name,placed_in_service,cost,property_class\n,2025-01-01,100,5\n'), FixedAssetError);
    assert.throws(() => importAssetsFromCsv('name,placed_in_service,cost,property_class\nA,2025-01-01,100,99\n'), FixedAssetError);
    const clamped = importAssetsFromCsv('name,placed_in_service,cost,category,business_use_pct,gaap_life\nA,2025-01-01,100,unknown_cat,150%,bad\n');
    assert.equal(clamped[0]?.category, 'other');
    assert.equal(clamped[0]?.businessUseBps, 10_000n);
    const zeroGl = buildGlSyncBatch([], 2025, 'gaap');
    assert.equal(zeroGl.entries.length, 0);
    const retireGl = buildGlSyncBatch([baseAsset({
      id: 'RET-1',
      placedInServiceDate: '2025-01-01',
      costCents: 1_000_000n,
      disposal: { disposedDate: '2025-06-01', proceedsCents: 0n, sellingExpensesCents: 0n, disposedPortionBps: 10_000n, reason: 'retirement' },
    })], 2025, 'gaap');
    assert.equal(retireGl.balanced, true);

    const flags = parseFlags(['positional', '--year=2025', '--json']);
    assert.equal(flags.get('year'), '2025');
    assert.equal(flags.get('json'), 'true');

    const draft = buildFeedbackDraft({ type: 'bug' });
    const fbText = formatFeedbackText(draft, true);
    assert.ok(fbText.includes('github.com/ShatteredSovereign/sovereign-fixed-assets'));

    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['--format', 'json'] }), false);
    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['--format=json'] }), false);
    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: { CI: 'false' }, argv: ['--help'] }), true);
    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: { CI: '0' }, argv: ['--json=true'] }), false);
    const customLim = getAnnualTaxLimits(2026, 'tcja', { bonusRateBps: 5_000n });
    assert.equal(customLim.bonusRateBps, 5_000n);
    const ddbMulti = baseAsset({ id: 'DDB-M', placedInServiceDate: '2022-01-01', gaap: { method: 'ddb', usefulLifeYears: 5, salvageValueCents: 0n } });
    assert.ok(runPortfolioDepreciation([ddbMulti], { taxYear: 2026, book: 'gaap' }).totalDepreciationCents > 0n);
    assert.equal(typeof processTerminalFacts([]).stdoutIsTty, 'boolean');

    assert.equal(
      buildAgeHintLine({
        toolName: 'sfa', version: '0.1.0', releaseDate: '2026-01-01',
        now: new Date('2027-01-01T00:00:00Z'), isStderrTty: true, argv: [],
        env: { NO_UPDATE_NOTIFIER: '1' },
      }),
      null,
    );

    const badResp = await checkForUpdate(() => Promise.resolve(new Response('', { status: 500 })), '0.1.0');
    assert.equal(badResp.status, 'error');
    const missingVer = await checkForUpdate(() => Promise.resolve(new Response('{}', { status: 200 })), '0.1.0');
    assert.equal(missingVer.status, 'error');

    const dir = mkdtempSync(join(tmpdir(), 'sfa-edge-ui-'));
    const roCtx = createStandaloneContext({ dataDir: dir, taxYear: 2025, seatRole: 'read-only' });
    const roAdapter = createFixedAssetsModuleAdapter(roCtx);
    const roHtml = renderDashboardHtml({
      context: roCtx, storageDir: roAdapter.store.moduleDir, book: 'federal-tax',
      assets: [], schedule: roAdapter.runDepreciation(), form4562: roAdapter.form4562(), form4797: roAdapter.form4797(),
    });
    assert.ok(roHtml.includes('Read-only seat'));

    const rwCtx = createStandaloneContext({ dataDir: dir, taxYear: 2025, seatRole: 'owner' });
    const server = await startFixedAssetsUiServer({ context: rwCtx, port: 0 });
    try {
      // URL-encoded form POST redirect
      const formRes = await fetch(server.url + '/api/assets', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'null',
          'sec-fetch-site': 'same-origin',
        },
        body: `csrf=${server.csrfToken}&id=FORM-1&name=Scanner&placedInServiceDate=2025-03-01&cost=800&propertyClass=5&sec179=0`,
        redirect: 'manual',
      });
      assert.equal(formRes.status, 303);

      // Invalid JSON triggers 400/500 error handler
      const badPost = await fetch(server.url + '/api/assets', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': server.csrfToken },
        body: JSON.stringify({ id: '', name: '', placedInServiceDate: 'bad', cost: '0' }),
      });
      assert.equal(badPost.status, 400);

      // Home page with asset row rendered
      const homeHtml = await (await fetch(server.url + '/?book=gaap')).text();
      assert.equal((await fetch(server.url + '/?book=invalid')).status, 200);
      assert.equal((await fetch(server.url + '/api/depreciate?book=invalid')).status, 200);
      assert.ok(formatUpdateText({ package: 'x', currentVersion: '0.1.0', latestVersion: '0.2.0', updateAvailable: true, status: 'update-available', installMode: 'global', upgradeCommand: 'npm i -g x' }).includes('0.2.0'));
      assert.ok(formatUpdateText({ package: 'x', currentVersion: '0.1.0', latestVersion: '0.1.0', updateAvailable: false, status: 'up-to-date', installMode: 'global', upgradeCommand: 'npm i -g x' }).includes('up to date'));
      assert.ok(formatUpdateText({ package: 'x', currentVersion: '0.1.0', latestVersion: null, updateAvailable: false, status: 'unpublished', installMode: 'global', upgradeCommand: 'npm i -g x' }).includes('not published'));
      assert.ok(formatUpdateText({ package: 'x', currentVersion: '0.1.0', latestVersion: null, updateAvailable: false, status: 'error', installMode: 'global', upgradeCommand: 'npm i -g x', error: 'net' }).includes('net'));
      assert.ok(homeHtml.includes('FORM-1'));
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }

    // CLI non-JSON export-csv and list on empty dir
    const emptyDir = mkdtempSync(join(tmpdir(), 'sfa-empty-'));
    try {
      let out = '';
      await runCli(['list', '--dir', emptyDir], { stdout: (t) => { out += t; }, stderr: () => {} });
      assert.ok(out.includes('No fixed assets'));
      let csvOut = '';
      await runCli(['export-csv', '--dir', emptyDir], { stdout: (t) => { csvOut += t; }, stderr: () => {} });
      assert.ok(csvOut.includes('asset_id'));
      let jOut = '';
      const emit = (t: string) => { jOut += t; };
      await runCli(['init', '--dir', emptyDir], { stdout: emit, stderr: () => {} });
      await runCli(['list', '--dir', emptyDir, '--json'], { stdout: emit, stderr: () => {} });
      await runCli(['depreciate', '--dir', emptyDir, '--year', '2025', '--taxable-income', '1000', '--json'], { stdout: emit, stderr: () => {} });
      await runCli(['project', '--dir', emptyDir, '--start', '2025', '--json'], { stdout: emit, stderr: () => {} });
      await runCli(['form-4562', '--dir', emptyDir, '--year', '2025', '--json'], { stdout: emit, stderr: () => {} });
      await runCli(['form-4797', '--dir', emptyDir, '--year', '2025', '--json'], { stdout: emit, stderr: () => {} });
      await runCli(['feedback', '--type', 'bug', '--title', 'X', '--summary', 'Y'], { stdout: emit, stderr: () => {} });
      assert.ok(jOut.includes('Feedback draft'));
      await runCli(['add', '--dir', emptyDir, '--id', 'J1', '--name', 'Desk', '--date', '2024-01-01', '--cost', '500', '--class', '7', '--method', 'macrs-ads', '--bonus-opt-out', 'true'], { stdout: emit, stderr: () => {} });
      await runCli(['dispose', '--dir', emptyDir, '--id', 'J1', '--date', '2025-06-01', '--proceeds', '100', '--json'], { stdout: emit, stderr: () => {} });
      await runCli(['add', '--dir', emptyDir, '--id', 'J2', '--name', 'Bldg', '--date', '2024-01-01', '--cost', '50000', '--class', '39'], { stdout: emit, stderr: () => {} });
      await runCli(['exchange-1031', '--dir', emptyDir, '--id', 'J2', '--date', '2025-06-01', '--fmv', '60000', '--json'], { stdout: emit, stderr: () => {} });
      const csvF = join(emptyDir, 'c.csv');
      writeFileSync(csvF, 'name,placed_in_service,cost\nChair,2025-01-01,200\n');
      await runCli(['import-csv', '--dir', emptyDir, '--file', csvF], { stdout: emit, stderr: () => {} });
      assert.ok(jOut.includes('Imported 1'));
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
