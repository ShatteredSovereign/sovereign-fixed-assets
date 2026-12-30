import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { createStandaloneContext } from '../src/module/contract.ts';
import {
  buildGlSyncBatch,
  DEFAULT_ACCUM_DEPRECIATION,
  DEFAULT_DEPRECIATION_EXPENSE,
  resolveGlAccount,
} from '../src/reports/gl-sync.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';

function sampleAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'GL-1',
    name: 'CNC Mill',
    category: 'machinery-equipment',
    placedInServiceDate: '2024-03-01',
    costCents: 5_000_000n,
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

function captureCli(argv: readonly string[]) {
  let stdout = '';
  let stderr = '';
  return runCli(argv, {
    stdout: (t) => { stdout += t; },
    stderr: (t) => { stderr += t; },
    terminal: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv },
    isStderrTty: false,
  }).then((code) => ({ code, stdout, stderr }));
}

interface GlJson {
  readonly balanced: boolean;
  readonly totalDebitsCents: string;
  readonly totalCreditsCents: string;
  readonly entries: readonly {
    readonly lines: readonly {
      readonly accountCode: string;
      readonly accountName: string;
      readonly debitCents: string;
      readonly creditCents: string;
    }[];
  }[];
}

function deprLines(batch: GlJson) {
  return batch.entries[0]?.lines ?? [];
}

describe('GL export COA defaults and overrides', () => {
  it('resolves code and name overrides without using 6500 Travel and Meals', () => {
    assert.equal(DEFAULT_DEPRECIATION_EXPENSE.accountCode, '6800');
    assert.equal(DEFAULT_ACCUM_DEPRECIATION.accountCode, '1510');
    assert.deepEqual(resolveGlAccount(undefined, DEFAULT_DEPRECIATION_EXPENSE), DEFAULT_DEPRECIATION_EXPENSE);
    assert.deepEqual(resolveGlAccount('  ', DEFAULT_DEPRECIATION_EXPENSE), DEFAULT_DEPRECIATION_EXPENSE);
    assert.deepEqual(resolveGlAccount('6850', DEFAULT_DEPRECIATION_EXPENSE), {
      accountCode: '6850',
      accountName: 'Depreciation Expense',
    });
    assert.deepEqual(resolveGlAccount('Plant Depreciation', DEFAULT_DEPRECIATION_EXPENSE), {
      accountCode: '6800',
      accountName: 'Plant Depreciation',
    });
  });

  it('debits 6800 and credits 1510 by default and stays balanced to the cent', () => {
    const computer = sampleAsset({ id: 'GL-C', name: 'Server', category: 'computers' });
    const batch = buildGlSyncBatch([sampleAsset(), computer], 2025, 'gaap');
    assert.equal(batch.balanced, true);
    assert.equal(batch.totalDebitsCents, batch.totalCreditsCents);
    const lines = batch.entries[0]?.lines ?? [];
    const debit = lines.find((l) => l.debitCents > 0n);
    assert.equal(debit?.accountCode, '6800');
    assert.equal(debit?.accountName, 'Depreciation Expense');
    assert.equal(lines.some((l) => l.accountCode === '6500'), false);
    const credits = lines.filter((l) => l.creditCents > 0n);
    assert.equal(credits.length > 0, true);
    assert.equal(credits.every((l) => l.accountCode === '1510'), true);
    assert.equal(credits.every((l) => l.accountName === 'Accumulated Depreciation'), true);
    const creditSum = credits.reduce((acc, l) => acc + l.creditCents, 0n);
    assert.equal(debit?.debitCents, creditSum);
  });

  it('applies custom depreciation and accum-depr account overrides', () => {
    const batch = buildGlSyncBatch([sampleAsset()], 2025, 'gaap', {
      depreciationAccount: '6850',
      accumDeprAccount: '1515',
    });
    const lines = batch.entries[0]?.lines ?? [];
    assert.equal(lines.find((l) => l.debitCents > 0n)?.accountCode, '6850');
    assert.equal(lines.filter((l) => l.creditCents > 0n).every((l) => l.accountCode === '1515'), true);
    assert.equal(batch.balanced, true);

    const named = buildGlSyncBatch([sampleAsset()], 2025, 'gaap', {
      depreciationAccount: 'Plant Depreciation',
      accumDeprAccount: 'Accum Depr - Plant',
    });
    const namedLines = named.entries[0]?.lines ?? [];
    assert.equal(namedLines.find((l) => l.debitCents > 0n)?.accountName, 'Plant Depreciation');
    assert.equal(namedLines.find((l) => l.debitCents > 0n)?.accountCode, '6800');
    assert.equal(namedLines.find((l) => l.creditCents > 0n)?.accountName, 'Accum Depr - Plant');
    assert.equal(namedLines.find((l) => l.creditCents > 0n)?.accountCode, '1510');
  });

  it('books a 1031 exchange as a like-kind transfer, not a cash sale', () => {
    const relinquished = sampleAsset({
      id: 'RE-OLD',
      name: 'Old Building',
      category: 'commercial-building',
      placedInServiceDate: '2020-01-15',
      costCents: 20_000_000n,
      propertyClass: 39,
      disposal: {
        disposedDate: '2026-06-15',
        proceedsCents: 25_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'exchange-1031',
        notes: '§1031 exchange into RE-NEW',
      },
    });
    const replacement = sampleAsset({
      id: 'RE-NEW',
      name: 'New Building',
      category: 'commercial-building',
      placedInServiceDate: '2026-06-15',
      costCents: 16_708_767n,
      propertyClass: 39,
      exchange1031SourceId: 'RE-OLD',
    });
    const batch = buildGlSyncBatch([relinquished, replacement], 2026, 'gaap');
    assert.equal(batch.balanced, true);
    const entry = batch.entries.find((e) => e.reference === 'SFA-1031-RE-OLD');
    assert.ok(entry);
    assert.equal(entry.lines.some((l) => l.accountCode === '1010' && l.debitCents === 25_000_000n), false);
    assert.equal(entry.lines.some((l) => l.memo.includes('replacement property')), true);
    assert.equal(entry.lines.some((l) => l.memo.includes('like-kind exchange')), true);

    const missingReplacement = buildGlSyncBatch([relinquished], 2026, 'federal-tax');
    const orphan = missingReplacement.entries.find((e) => e.reference === 'SFA-1031-RE-OLD');
    assert.ok(orphan);
    assert.equal(missingReplacement.balanced, true);
    assert.equal(orphan.lines.some((l) => l.accountCode === '1010' && l.debitCents > 0n), true);

    const bootPaidReplacement = sampleAsset({
      ...replacement,
      costCents: replacement.costCents + 500_000n,
    });
    const bootPaid = buildGlSyncBatch([relinquished, bootPaidReplacement], 2026, 'gaap');
    const paid = bootPaid.entries.find((e) => e.reference === 'SFA-1031-RE-OLD');
    assert.ok(paid);
    assert.equal(bootPaid.balanced, true);
    assert.equal(paid.lines.some((l) => l.accountCode === '1010' && l.creditCents > 0n), true);
  });

  it('clears 1510 on disposal and removes computer cost from 1500, not 1510', () => {
    const disposed = sampleAsset({
      id: 'GL-D',
      category: 'computers',
      disposal: {
        disposedDate: '2025-08-15',
        proceedsCents: 1_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const batch = buildGlSyncBatch([disposed], 2025, 'gaap');
    assert.equal(batch.balanced, true);
    const disp = batch.entries.find((e) => e.reference.startsWith('SFA-DISP-'));
    assert.ok(disp);
    assert.equal(disp.lines.some((l) => l.accountCode === '1510' && l.debitCents > 0n), true);
    assert.equal(disp.lines.some((l) => l.accountCode === '1500' && l.creditCents > 0n), true);
    assert.equal(disp.lines.some((l) => l.accountCode === '1510' && l.creditCents > 0n), false);
  });

  it('CLI gl-export uses 6800/1510 defaults and honors --depreciation-account / --accum-depr-account', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-gl-cli-'));
    try {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'FA-1', '--name', 'Lathe', '--date', '2024-03-01',
        '--cost', '50000', '--class', '7', '--category', 'machinery-equipment',
      ])).code, 0);

      const defaults = await captureCli(['gl-export', '--dir', dir, '--year', '2025']);
      assert.equal(defaults.code, 0);
      const parsed = JSON.parse(defaults.stdout) as GlJson;
      assert.equal(parsed.balanced, true);
      assert.equal(parsed.totalDebitsCents, parsed.totalCreditsCents);
      const lines = deprLines(parsed);
      assert.equal(lines.find((l) => BigInt(l.debitCents) > 0n)?.accountCode, '6800');
      assert.equal(lines.some((l) => l.accountCode === '6500'), false);
      assert.equal(lines.filter((l) => BigInt(l.creditCents) > 0n).every((l) => l.accountCode === '1510'), true);

      const overridden = await captureCli([
        'gl-export', '--dir', dir, '--year', '2025',
        '--depreciation-account', '6850',
        '--accum-depr-account', 'Accum Depr Custom',
      ]);
      assert.equal(overridden.code, 0);
      const custom = JSON.parse(overridden.stdout) as GlJson;
      const customLines = deprLines(custom);
      assert.equal(customLines.find((l) => BigInt(l.debitCents) > 0n)?.accountCode, '6850');
      assert.equal(customLines.find((l) => BigInt(l.creditCents) > 0n)?.accountName, 'Accum Depr Custom');
      assert.equal(customLines.find((l) => BigInt(l.creditCents) > 0n)?.accountCode, '1510');
      assert.equal(custom.balanced, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('UI gl-sync JSON honors depreciationAccount and accumDeprAccount query overrides', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-gl-ui-'));
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, taxYear: 2025 }),
      port: 0,
    });
    try {
      const denied = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'UI-GL', name: 'Mill', placedInServiceDate: '2024-02-01',
          cost: '10000.00', propertyClass: '7', sec179: '0',
        }),
      });
      assert.equal(denied.status, 403);
      const created = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'null',
          referer: ui.url + '/',
        },
        body: JSON.stringify({
          id: 'UI-GL', name: 'Mill', placedInServiceDate: '2024-02-01',
          cost: '10000.00', propertyClass: '7', sec179: '0', csrf: ui.csrfToken,
        }),
      });
      assert.equal(created.status, 201);
      const home = await (await fetch(ui.url + '/')).text();
      assert.match(home, /id="gl-export"/);
      assert.match(home, /name="depreciationAccount"/);
      assert.match(home, /name="csrf"/);

      const defaults = await (await fetch(ui.url + '/api/gl-sync')).json() as GlJson;
      assert.equal(defaults.balanced, true);
      assert.equal(deprLines(defaults).find((l) => BigInt(l.debitCents) > 0n)?.accountCode, '6800');
      assert.equal(deprLines(defaults).some((l) => l.accountCode === '6500'), false);

      const custom = await (await fetch(
        ui.url + '/api/gl-sync?depreciationAccount=6850&accumDeprAccount=1595',
      )).json() as GlJson;
      assert.equal(deprLines(custom).find((l) => BigInt(l.debitCents) > 0n)?.accountCode, '6850');
      assert.equal(deprLines(custom).filter((l) => BigInt(l.creditCents) > 0n).every((l) => l.accountCode === '1595'), true);
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
