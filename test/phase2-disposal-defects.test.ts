/**
 * Phase 2 Sovereign Suite regression coverage:
 * same-year PIS/disposal, §1031 mid-month basis and category, --listed validation,
 * and GAAP disposal gain/loss.
 * CPA REVIEW ITEM: statutory figures must be reviewed before taxpayer filing.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { FixedAssetError } from '../src/core/errors.ts';
import { calculateDisposal, computeExchange1031 } from '../src/engine/disposals.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { generateForm4797 } from '../src/reports/form-4797.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';

function makeAsset(
  overrides: Partial<AssetRecord> & Pick<AssetRecord, 'id' | 'placedInServiceDate' | 'costCents' | 'propertyClass'>,
): AssetRecord {
  return {
    name: overrides.id,
    category: 'machinery-equipment',
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: 7, salvageValueCents: 0n },
    ...overrides,
  };
}

async function captureCli(argv: readonly string[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    stdout: (t) => { stdout += t; },
    stderr: (t) => { stderr += t; },
  });
  return { code, stdout, stderr };
}

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'sfa-phase2-'));
  return Promise.resolve(fn(dir)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

describe('Same-year placed-in-service and disposal Treas. Reg. §1.168(d)-1(b)(3)(ii)', () => {
  it('takes $0.00 MACRS, realizes a $5,000.00 tax loss, and is excluded from Form 4562', () => {
    const asset = makeAsset({
      id: 'SY-1',
      name: 'Same-year mill',
      placedInServiceDate: '2026-08-01',
      costCents: 1_400_000n,
      propertyClass: 7,
      disposal: {
        disposedDate: '2026-11-30',
        proceedsCents: 900_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const row = runPortfolioDepreciation([asset], { taxYear: 2026, book: 'federal-tax' }).rows[0];
    assert.equal(row?.totalCurrentDepreciationCents, 0n);
    assert.equal(row?.regularDepreciationCents, 0n);
    assert.equal(row?.bonusDepreciationCents, 0n);
    assert.equal(row?.sec179AllowedCents, 0n);
    assert.equal(row?.endingAdjustedBasisCents, 1_400_000n);

    const disp = calculateDisposal([asset], 'SY-1');
    assert.equal(disp.realizedGainLossCents, -500_000n);
    assert.equal(disp.adjustedBasisCents, 1_400_000n);
    assert.equal(typeof disp.gaapRealizedGainLossCents, 'bigint');

    const f4562 = generateForm4562([asset], 2026);
    assert.equal(f4562.partIV.line22TotalDeductionCents, 0n);
    assert.equal(f4562.partIII.sectionB.length, 0);
  });

  it('CLI dispose prints tax and GAAP gain/loss for the same-year sale', async () => {
    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      const added = await captureCli([
        'add', '--dir', dir, '--id', 'SY-CLI', '--name', 'Same-year mill',
        '--date', '2026-08-01', '--cost', '14000', '--class', '7', '--bonus-opt-out',
      ]);
      assert.equal(added.code, 0);
      const disposed = await captureCli([
        'dispose', '--dir', dir, '--id', 'SY-CLI', '--date', '2026-11-30', '--proceeds', '9000',
      ]);
      assert.equal(disposed.code, 0);
      assert.match(disposed.stdout, /Tax realized gain\/loss: -\$5,000\.00/);
      assert.match(disposed.stdout, /GAAP realized gain\/loss:/);

      const json = await captureCli([
        'form-4797', '--dir', dir, '--year', '2026', '--json',
      ]);
      assert.equal(json.code, 0);
      const wp = JSON.parse(json.stdout) as {
        disposals: Array<{ realizedGainLossCents: string; gaapRealizedGainLossCents: string }>;
      };
      assert.equal(wp.disposals[0]?.realizedGainLossCents, '-500000');
      assert.equal(typeof wp.disposals[0]?.gaapRealizedGainLossCents, 'string');
    });
  });
});

describe('IRC §1031 mid-month disposal-year depreciation and replacement category', () => {
  it('uses June mid-month depreciation (5.5 months) before relinquished adjusted basis', () => {
    const held = makeAsset({
      id: 'RE-39',
      name: 'Office',
      category: 'commercial-building',
      placedInServiceDate: '2020-01-15',
      costCents: 39_000_000n,
      propertyClass: 39,
      gaap: { method: 'sl', usefulLifeYears: 39, salvageValueCents: 0n },
    });
    const sold: AssetRecord = {
      ...held,
      disposal: {
        disposedDate: '2026-06-01',
        proceedsCents: 50_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    };
    const sale = calculateDisposal([sold], 'RE-39');
    const fullYear = runPortfolioDepreciation([held], { taxYear: 2026, book: 'federal-tax' }).rows[0];
    const exch = computeExchange1031([held], {
      relinquishedAssetId: 'RE-39',
      replacementAssetId: 'RE-39R',
      replacementName: 'Replacement office',
      exchangeDate: '2026-06-01',
      fairMarketValueReceivedCents: 50_000_000n,
      bootReceivedCents: 0n,
      bootPaidCents: 0n,
    });
    assert.equal(exch.summary.relinquishedAdjustedBasisCents, sale.adjustedBasisCents);
    assert.notEqual(exch.summary.relinquishedAdjustedBasisCents, fullYear?.endingAdjustedBasisCents);
    assert.equal(exch.replacementAsset.category, 'commercial-building');
    assert.equal(exch.replacementAsset.propertyClass, 39);
  });

  it('preserves relinquished category on CLI add/exchange and honors --replacement-category', async () => {
    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      const added = await captureCli([
        'add', '--dir', dir, '--id', 'BLDG', '--name', 'Warehouse',
        '--date', '2020-01-15', '--cost', '390000', '--class', '39',
      ]);
      assert.equal(added.code, 0);
      const listed = JSON.parse((await captureCli(['list', '--dir', dir, '--json'])).stdout) as {
        assets: Array<{ category: string }>;
      };
      assert.equal(listed.assets[0]?.category, 'commercial-building');

      const exchanged = await captureCli([
        'exchange-1031', '--dir', dir, '--id', 'BLDG', '--date', '2026-06-01',
        '--fmv', '500000', '--replacement-id', 'BLDG-R', '--replacement-name', 'New warehouse', '--json',
      ]);
      assert.equal(exchanged.code, 0);
      const payload = JSON.parse(exchanged.stdout) as {
        replacementAsset: { category: string; propertyClass: number };
      };
      assert.equal(payload.replacementAsset.category, 'commercial-building');
      assert.equal(payload.replacementAsset.propertyClass, 39);
    });

    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'BLDG2', '--name', 'Warehouse',
        '--date', '2020-01-15', '--cost', '390000', '--class', '39',
      ])).code, 0);
      const overridden = await captureCli([
        'exchange-1031', '--dir', dir, '--id', 'BLDG2', '--date', '2026-06-01',
        '--fmv', '500000', '--replacement-id', 'BLDG2-R',
        '--replacement-category', 'residential-building', '--json',
      ]);
      assert.equal(overridden.code, 0);
      const payload = JSON.parse(overridden.stdout) as { replacementAsset: { category: string } };
      assert.equal(payload.replacementAsset.category, 'residential-building');
    });
  });
});

describe('Strict --listed flag validation IRC §280F', () => {
  it('rejects unknown --listed values and lists valid enum tokens', async () => {
    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      for (const listed of ['auto', 'banana']) {
        const rejected = await captureCli([
          'add', '--dir', dir, '--id', `BAD-${listed}`, '--name', 'Car',
          '--date', '2026-03-01', '--cost', '40000', '--class', '5', '--listed', listed,
        ]);
        assert.equal(rejected.code, 1);
        assert.match(rejected.stderr, /passenger-auto/);
        assert.match(rejected.stderr, /heavy-suv/);
        assert.match(rejected.stderr, /other-listed/);
        assert.match(rejected.stderr, new RegExp(listed));
      }
      const ok = await captureCli([
        'add', '--dir', dir, '--id', 'CAR', '--name', 'Sedan',
        '--date', '2026-03-01', '--cost', '40000', '--class', '5', '--listed', 'passenger-auto',
      ]);
      assert.equal(ok.code, 0);
    });
  });

  it('rejects unknown listedProperty on store write', async () => {
    await withTempDir((dir) => {
      const store = new FixedAssetsStore(dir);
      store.init();
      const bad = makeAsset({
        id: 'BAD-LISTED',
        placedInServiceDate: '2026-03-01',
        costCents: 4_000_000n,
        propertyClass: 5,
        listedProperty: 'auto' as AssetRecord['listedProperty'],
      });
      assert.throws(() => store.addAsset(bad), (err: unknown) => {
        assert.ok(err instanceof FixedAssetError);
        assert.match(err.message, /passenger-auto/);
        return true;
      });
    });
  });
});

describe('GAAP book disposal gain/loss', () => {
  it('includes GAAP accumulated depreciation, adjusted basis, and realized gain/loss', () => {
    const asset = makeAsset({
      id: 'GAAP-1',
      placedInServiceDate: '2024-01-15',
      costCents: 10_000_000n,
      propertyClass: 7,
      gaap: { method: 'sl', usefulLifeYears: 7, salvageValueCents: 0n },
      disposal: {
        disposedDate: '2026-06-15',
        proceedsCents: 6_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const disp = calculateDisposal([asset], 'GAAP-1');
    const gaapRow = runPortfolioDepreciation([asset], { taxYear: 2026, book: 'gaap' }).rows[0];
    assert.equal(disp.gaapAccumulatedDeprCents, gaapRow?.endingAccumulatedCents);
    assert.equal(disp.gaapAdjustedBasisCents, gaapRow?.endingAdjustedBasisCents);
    assert.equal(disp.gaapRealizedGainLossCents, 6_000_000n - (gaapRow?.endingAdjustedBasisCents ?? 0n));
    assert.notEqual(disp.gaapRealizedGainLossCents, disp.realizedGainLossCents);

    const wp = generateForm4797([asset], 2026);
    assert.equal(wp.disposals[0]?.gaapRealizedGainLossCents, disp.gaapRealizedGainLossCents);
    assert.equal(wp.disposals[0]?.realizedGainLossCents, disp.realizedGainLossCents);
  });
});
