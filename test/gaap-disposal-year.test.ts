/**
 * GAAP book disposal-year proration: full-month convention.
 * Placed-in-service month is included; disposal month is excluded.
 * Day of month does not change the monthly count.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { mulDivHalfUp } from '../src/core/money.ts';
import { computeGaapYear } from '../src/engine/book-gaap.ts';
import { calculateDisposal } from '../src/engine/disposals.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { generateForm4797 } from '../src/reports/form-4797.ts';

function fa101(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'FA-101',
    name: 'FA-101 mill',
    category: 'machinery-equipment',
    placedInServiceDate: '2022-06-15',
    costCents: 4_000_000n,
    propertyClass: 5,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 0n },
    ...overrides,
  };
}

function disposeOn(date: string, proceedsCents: bigint, portionBps = 10_000n): AssetRecord {
  return fa101({
    disposal: {
      disposedDate: date,
      proceedsCents,
      sellingExpensesCents: 0n,
      disposedPortionBps: portionBps,
      reason: 'sale',
    },
  });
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

describe('GAAP book disposal-year full-month proration', () => {
  it('prorates FA-101 August disposal to 7/12 and a $666.66 GAAP loss', () => {
    const held = fa101();
    assert.equal(computeGaapYear(held, 2022)?.regularDepreciationCents, 466_667n);
    assert.equal(computeGaapYear(held, 2025)?.regularDepreciationCents, 800_000n);

    const sold = disposeOn('2025-08-15', 1_400_000n);
    const row = computeGaapYear(sold, 2025);
    assert.equal(row?.regularDepreciationCents, 466_667n);
    assert.equal(row?.priorAccumulatedCents, 2_066_667n);
    assert.equal(row?.endingAccumulatedCents, 2_533_334n);
    assert.equal(row?.endingAdjustedBasisCents, 1_466_666n);

    const disp = calculateDisposal([sold], 'FA-101');
    assert.equal(disp.gaapAccumulatedDeprCents, 2_533_334n);
    assert.equal(disp.gaapAdjustedBasisCents, 1_466_666n);
    assert.equal(disp.gaapRealizedGainLossCents, -66_666n);

    const wp = generateForm4797([sold], 2025);
    assert.equal(wp.disposals[0]?.gaapRealizedGainLossCents, -66_666n);
  });

  it('reports a GAAP gain when August proceeds exceed prorated adjusted basis', () => {
    const sold = disposeOn('2025-08-01', 2_000_000n);
    const disp = calculateDisposal([sold], 'FA-101');
    assert.equal(disp.gaapAdjustedBasisCents, 1_466_666n);
    assert.equal(disp.gaapRealizedGainLossCents, 533_334n);
  });

  it('uses the same month count for Jul 1, Jul 15, Jul 31 and 7/12 for Aug 1', () => {
    for (const date of ['2025-07-01', '2025-07-15', '2025-07-31']) {
      const row = computeGaapYear(disposeOn(date, 1_400_000n), 2025);
      assert.equal(row?.regularDepreciationCents, 400_000n, date);
    }
    assert.equal(computeGaapYear(disposeOn('2025-08-01', 1_400_000n), 2025)?.regularDepreciationCents, 466_667n);
    assert.equal(computeGaapYear(disposeOn('2025-08-31', 1_400_000n), 2025)?.regularDepreciationCents, 466_667n);
  });

  it('takes $0.00 GAAP depreciation on a January 1 disposal and 11/12 on December 31', () => {
    const jan = disposeOn('2025-01-01', 1_400_000n);
    const janRow = computeGaapYear(jan, 2025);
    assert.equal(janRow?.regularDepreciationCents, 0n);
    assert.equal(janRow?.endingAccumulatedCents, 2_066_667n);
    assert.equal(calculateDisposal([jan], 'FA-101').gaapRealizedGainLossCents, 1_400_000n - 1_933_333n);

    const dec = disposeOn('2025-12-31', 1_400_000n);
    const decRow = computeGaapYear(dec, 2025);
    assert.equal(decRow?.regularDepreciationCents, 733_333n);
    assert.equal(decRow?.endingAccumulatedCents, 2_800_000n);
  });

  it('prorates same-year GAAP book months while MACRS stays $0.00', () => {
    const asset = fa101({
      id: 'SY-GAAP',
      placedInServiceDate: '2025-08-01',
      costCents: 1_400_000n,
      propertyClass: 7,
      gaap: { method: 'sl', usefulLifeYears: 7, salvageValueCents: 0n },
      disposal: {
        disposedDate: '2025-11-30',
        proceedsCents: 900_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const gaap = runPortfolioDepreciation([asset], { taxYear: 2025, book: 'gaap' }).rows[0];
    const tax = runPortfolioDepreciation([asset], { taxYear: 2025, book: 'federal-tax' }).rows[0];
    assert.equal(gaap?.regularDepreciationCents, 50_000n); // Aug-Oct = 3/12 of $2,000
    assert.equal(tax?.totalCurrentDepreciationCents, 0n);
    const disp = calculateDisposal([asset], 'SY-GAAP');
    assert.equal(disp.realizedGainLossCents, -500_000n);
    assert.equal(disp.gaapAdjustedBasisCents, 1_350_000n);
    assert.equal(disp.gaapRealizedGainLossCents, -450_000n);
  });

  it('leaves non-disposed assets on a full GAAP year and stops after a prior-year disposal', () => {
    const held = fa101({ id: 'HELD' });
    assert.equal(computeGaapYear(held, 2024)?.regularDepreciationCents, 800_000n);
    assert.equal(computeGaapYear(held, 2025)?.regularDepreciationCents, 800_000n);

    const prior = disposeOn('2024-08-15', 1_400_000n);
    assert.equal(computeGaapYear(prior, 2024)?.regularDepreciationCents, 466_667n);
    assert.equal(computeGaapYear(prior, 2025), null);
  });

  it('applies the disposal-month exclusion to DDB and partial-disposal short periods', () => {
    const heldDdb = fa101({
      id: 'DDB-1',
      placedInServiceDate: '2024-01-01',
      gaap: { method: 'ddb', usefulLifeYears: 5, salvageValueCents: 0n },
    });
    const ddb: AssetRecord = {
      ...heldDdb,
      disposal: {
        disposedDate: '2025-08-15',
        proceedsCents: 1_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    };
    const full = computeGaapYear(heldDdb, 2025)?.regularDepreciationCents ?? 0n;
    const partialYear = computeGaapYear(ddb, 2025)?.regularDepreciationCents ?? 0n;
    assert.equal(partialYear, mulDivHalfUp(full, 7n, 12n));
    assert.ok(partialYear < full);

    const half = disposeOn('2025-08-15', 700_000n, 5_000n);
    const halfRow = computeGaapYear(half, 2025);
    assert.equal(halfRow?.regularDepreciationCents, 633_334n);
  });

  it('CLI dispose and help document the GAAP disposal-month convention', async () => {
    const help = await captureCli(['--help']);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /disposal month excluded/);

    const dir = mkdtempSync(join(tmpdir(), 'sfa-gaap-disp-'));
    try {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'FA-101', '--name', 'FA-101 mill',
        '--date', '2022-06-15', '--cost', '40000', '--class', '5', '--bonus-opt-out',
        '--gaap-life', '5',
      ])).code, 0);
      const disposed = await captureCli([
        'dispose', '--dir', dir, '--id', 'FA-101', '--date', '2025-08-15', '--proceeds', '14000',
      ]);
      assert.equal(disposed.code, 0);
      assert.match(disposed.stdout, /GAAP realized gain\/loss: -\$666\.66/);

      const schedule = await captureCli([
        'depreciate', '--dir', dir, '--year', '2025', '--book', 'gaap', '--json',
      ]);
      assert.equal(schedule.code, 0);
      const payload = JSON.parse(schedule.stdout) as {
        rows: Array<{ regularDepreciationCents: string; endingAccumulatedCents: string }>;
      };
      assert.equal(payload.rows[0]?.regularDepreciationCents, '466667');
      assert.equal(payload.rows[0]?.endingAccumulatedCents, '2533334');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
