/**
 * Native CPA fixed-asset tax engine capabilities:
 * Mid-Quarter >40% test, 39-year / STR Table A-7a, OBBBA bonus cutoff, de minimis safe harbor.
 * CPA REVIEW ITEM: statutory figures must be reviewed before taxpayer filing.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { evaluateMidQuarterTest } from '../src/engine/mid-quarter.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import { getMacrsGdsPersonalRates, type PersonalPropertyClass, type Quarter } from '../src/tax-tables/macrs-gds.ts';
import { getMacrsNonresidential39Rates } from '../src/tax-tables/macrs-real.ts';
import { resolveBonusRateBps } from '../src/tax-tables/statutory-limits.ts';
import { mulPpm } from '../src/core/money.ts';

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
    gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 0n },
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

describe('MACRS Mid-Quarter >40% Q4 test and convention audit', () => {
  it('keeps Half-Year at exactly 40.00% and triggers Mid-Quarter at 40.01%', () => {
    const hy = [
      makeAsset({ id: 'NQ', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_000n, propertyClass: 5 }),
    ];
    const hyTest = evaluateMidQuarterTest(hy, 2025);
    assert.equal(hyTest.q4PercentageBps, 4_000n);
    assert.equal(hyTest.midQuarterTriggered, false);
    assert.equal(hyTest.conventionApplied, 'HY');

    const mq = [
      makeAsset({ id: 'NQ', placedInServiceDate: '2025-02-01', costCents: 5_999_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_001_000n, propertyClass: 5 }),
    ];
    const mqTest = evaluateMidQuarterTest(mq, 2025);
    assert.equal(mqTest.q4PersonalPropertyBasisCents, 4_001_000n);
    assert.equal(mqTest.totalPersonalPropertyBasisCents, 10_000_000n);
    assert.equal(mqTest.q4PercentageBps, 4_001n);
    assert.equal(mqTest.midQuarterTriggered, true);
    assert.equal(mqTest.conventionApplied, 'MQ');
  });

  it('reduces Q4 basis by elected §179 and excludes same-year disposals and real property', () => {
    const assets = [
      makeAsset({
        id: 'Q1', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5, sec179RequestedCents: 2_000_000n,
      }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_000n, propertyClass: 5 }),
      makeAsset({
        id: 'GONE',
        placedInServiceDate: '2025-12-01',
        costCents: 9_000_000n,
        propertyClass: 5,
        disposal: {
          disposedDate: '2025-12-20',
          proceedsCents: 1n,
          sellingExpensesCents: 0n,
          disposedPortionBps: 10_000n,
          reason: 'sale',
        },
      }),
      makeAsset({
        id: 'BLDG', placedInServiceDate: '2025-11-15', costCents: 50_000_000n, propertyClass: 39, category: 'commercial-building',
      }),
    ];
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.midQuarterTest.q4PersonalPropertyBasisCents, 4_000_000n);
    assert.equal(run.midQuarterTest.totalPersonalPropertyBasisCents, 8_000_000n);
    assert.equal(run.midQuarterTest.midQuarterTriggered, true);
    assert.equal(run.midQuarterTest.excludedItemsCount, 2);
    assert.equal(run.rows.find((r) => r.assetId === 'Q1')?.convention, 'MQ');
  });

  it('applies Pub 946 Tables A-2..A-5 year-1 rates for every personal class and quarter', () => {
    const classes: readonly PersonalPropertyClass[] = [3, 5, 7, 10, 15, 20];
    const quarters: readonly { q: Quarter; date: string }[] = [
      { q: 1, date: '2025-02-01' },
      { q: 2, date: '2025-05-01' },
      { q: 3, date: '2025-08-01' },
      { q: 4, date: '2025-11-01' },
    ];
    for (const cls of classes) {
      for (const { q, date } of quarters) {
        const filler = makeAsset({
          id: `FILL-${cls}-${q}`,
          placedInServiceDate: '2025-11-15',
          costCents: 90_000_000n,
          propertyClass: 5,
        });
        const asset = makeAsset({
          id: `MQ-${cls}-${q}`,
          placedInServiceDate: date,
          costCents: 1_000_000n,
          propertyClass: cls,
        });
        const run = runPortfolioDepreciation([asset, filler], { taxYear: 2025, book: 'federal-tax' });
        assert.equal(run.midQuarterTest.midQuarterTriggered, true);
        const expected = mulPpm(1_000_000n, getMacrsGdsPersonalRates(cls, 'MQ', q)[0] ?? 0n);
        assert.equal(run.rows.find((r) => r.assetId === asset.id)?.regularDepreciationCents, expected);
        assert.equal(run.rows.find((r) => r.assetId === asset.id)?.convention, 'MQ');
      }
    }
  });
});

describe('39-year Table A-7a and short-term rental classification', () => {
  it('matches Table A-7a year-1 mid-month rates for all 12 months', () => {
    const y1Ppm = [
      24_610n, 22_470n, 20_330n, 18_190n, 16_050n, 13_910n,
      11_770n, 9_630n, 7_490n, 5_350n, 3_210n, 1_070n,
    ];
    for (let month = 1; month <= 12; month += 1) {
      const rates = getMacrsNonresidential39Rates(month);
      assert.equal(rates[0], y1Ppm[month - 1]);
      assert.equal(rates[1], 25_640n);
      const mm = String(month).padStart(2, '0');
      const row = runPortfolioDepreciation([
        makeAsset({
          id: `NR-${mm}`,
          placedInServiceDate: `2025-${mm}-15`,
          costCents: 10_000_000n,
          propertyClass: 39,
          category: 'commercial-building',
        }),
      ], { taxYear: 2025, book: 'federal-tax' }).rows[0];
      assert.equal(row?.convention, 'MM');
      assert.equal(row?.regularDepreciationCents, mulPpm(10_000_000n, y1Ppm[month - 1] ?? 0n));
    }
  });

  it('classifies STR buildings as 39-year nonresidential and emits the compliance note', () => {
    const str = makeAsset({
      id: 'STR-1',
      placedInServiceDate: '2025-06-15',
      costCents: 50_000_000n,
      propertyClass: 27.5,
      category: 'residential-building',
      isShortTermRental: true,
    });
    const run = runPortfolioDepreciation([str], { taxYear: 2025, book: 'federal-tax' });
    const row = run.rows[0];
    assert.equal(row?.propertyClass, 39);
    assert.equal(row?.convention, 'MM');
    assert.equal(row?.regularDepreciationCents, 695_500n);
    assert.equal(run.complianceNotes.length, 1);
    assert.match(run.complianceNotes[0] ?? '', /average guest stay ≤7 days/);
    assert.equal(run.warnings.some((w) => w.code === 'SHORT_TERM_RENTAL_39_YEAR'), true);
  });
});

describe('OBBBA 100% bonus acquisition-date cutoff', () => {
  it('splits Jan 19 vs Jan 20 2025 acquisition dates across 2025-2027 placed-in-service years', () => {
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-19', '2025-03-01'), 4_000n);
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-20', '2025-03-01'), 10_000n);
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-20', '2025-01-19'), 4_000n);
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-20', '2025-01-20'), 10_000n);
    assert.equal(resolveBonusRateBps(2026, 'obbba', '2025-01-19', '2026-03-01'), 2_000n);
    assert.equal(resolveBonusRateBps(2026, 'obbba', '2025-01-20', '2026-03-01'), 10_000n);
    assert.equal(resolveBonusRateBps(2027, 'obbba', '2025-01-19', '2027-03-01'), 0n);
    assert.equal(resolveBonusRateBps(2027, 'obbba', '2025-01-20', '2027-03-01'), 10_000n);
    assert.equal(resolveBonusRateBps(2025, 'obbba', undefined, '2025-03-01'), 4_000n);
    assert.equal(resolveBonusRateBps(2026, 'obbba', undefined, '2026-03-01'), 10_000n);
  });

  it('applies acquiredDate alias, class-level opt-out, §179, and §280F interaction', () => {
    const post = makeAsset({
      id: 'POST',
      acquiredDate: '2025-01-20',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      bonusOptOut: false,
    });
    const postRow = runPortfolioDepreciation([post], { taxYear: 2025, book: 'federal-tax' }).rows[0];
    assert.equal(postRow?.bonusDepreciationCents, 10_000_000n);

    const opted = runPortfolioDepreciation([post], {
      taxYear: 2025,
      book: 'federal-tax',
      bonusOptOutPropertyClasses: [5],
    }).rows[0];
    assert.equal(opted?.bonusDepreciationCents, 0n);
    assert.equal(opted?.regularDepreciationCents, 2_000_000n);

    const with179 = makeAsset({
      id: 'S179',
      acquisitionDate: '2025-01-20',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      sec179RequestedCents: 3_000_000n,
      bonusOptOut: false,
    });
    const row179 = runPortfolioDepreciation([with179], { taxYear: 2025, book: 'federal-tax' }).rows[0];
    assert.equal(row179?.sec179AllowedCents, 3_000_000n);
    assert.equal(row179?.bonusDepreciationCents, 7_000_000n);

    const car = makeAsset({
      id: 'CAR',
      acquisitionDate: '2025-01-20',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      listedProperty: 'passenger-auto',
      bonusOptOut: false,
      category: 'vehicles',
    });
    const carRow = runPortfolioDepreciation([car], { taxYear: 2025, book: 'federal-tax' }).rows[0];
    assert.equal(carRow?.section280FCapApplied, true);
    assert.equal(carRow?.totalCurrentDepreciationCents, 2_020_000n);
  });
});

describe('De minimis safe harbor Treas. Reg. §1.263(a)-1(f)', () => {
  it('qualifies $2,500.00 and rejects $2,500.01 without an AFS; $5,000.00 with an AFS', () => {
    const ok = makeAsset({
      id: 'DM-OK', placedInServiceDate: '2025-03-01', costCents: 250_000n, propertyClass: 5, deMinimisSafeHarbor: true,
    });
    const run = runPortfolioDepreciation([ok], {
      taxYear: 2025, book: 'federal-tax', deMinimisElection: true, taxpayerName: 'Acme LLC', taxpayerTin: '12-3456789', taxpayerAddress: '1 Main St',
    });
    assert.equal(run.rows[0]?.deMinimisExpenseCents, 250_000n);
    assert.equal(run.rows[0]?.regularDepreciationCents, 0n);
    assert.equal(run.totalDeMinimisExpenseCents, 250_000n);
    assert.equal(run.midQuarterTest.totalPersonalPropertyBasisCents, 0n);
    assert.equal(run.midQuarterTest.excludedItemsCount, 1);
    assert.match(run.deMinimisElectionStatement?.statementText ?? '', /Section 1.263\(a\)-1\(f\) de minimis safe harbor election/);
    assert.match(run.deMinimisElectionStatement?.statementText ?? '', /Acme LLC/);
    assert.match(run.deMinimisElectionStatement?.statementText ?? '', /\$2,500.00/);

    const over = makeAsset({
      id: 'DM-OVER', placedInServiceDate: '2025-03-01', costCents: 250_001n, propertyClass: 5, deMinimisSafeHarbor: true,
    });
    assert.throws(
      () => runPortfolioDepreciation([over], { taxYear: 2025, book: 'federal-tax', deMinimisElection: true }),
      /exceeds the de minimis threshold/,
    );

    const afs = makeAsset({
      id: 'DM-AFS', placedInServiceDate: '2025-03-01', costCents: 500_000n, propertyClass: 7, deMinimisSafeHarbor: true,
    });
    const afsRun = runPortfolioDepreciation([afs], {
      taxYear: 2025, book: 'federal-tax', deMinimisElection: true, hasApplicableFinancialStatement: true,
    });
    assert.equal(afsRun.rows[0]?.deMinimisExpenseCents, 500_000n);
    assert.equal(afsRun.deMinimisElectionStatement?.thresholdCents, 500_000n);

    const afsOver = makeAsset({
      id: 'DM-AFS-OVER', placedInServiceDate: '2025-03-01', costCents: 500_001n, propertyClass: 7, deMinimisSafeHarbor: true,
    });
    assert.throws(
      () => runPortfolioDepreciation([afsOver], {
        taxYear: 2025, book: 'federal-tax', deMinimisElection: true, hasApplicableFinancialStatement: true,
      }),
      /exceeds the de minimis threshold/,
    );
  });

  it('excludes de minimis items from Form 4562 depreciable totals', () => {
    const assets = [
      makeAsset({
        id: 'DM', placedInServiceDate: '2025-04-01', costCents: 200_000n, propertyClass: 5, deMinimisSafeHarbor: true,
      }),
      makeAsset({
        id: 'MACRS', placedInServiceDate: '2025-04-01', costCents: 1_000_000n, propertyClass: 5,
      }),
    ];
    const form = generateForm4562(assets, 2025, { deMinimisElection: true });
    assert.equal(form.totalDeMinimisExpenseCents, 200_000n);
    assert.equal(form.partIII.sectionB.find((l) => l.line === '19b')?.basisCents, 1_000_000n);
    assert.equal(form.partI.line2TotalCostSec179Cents, 1_000_000n);
  });
});

describe('CLI and JSON output for the four CPA capabilities', () => {
  it('adds STR and de minimis assets, then prints convention audit, compliance note, and election statement', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-cpa-native-'));
    try {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'STR', '--name', 'Cabin', '--date', '2025-06-15',
        '--cost', '500000', '--class', 'str-39', '--acquired-date', '2025-05-01',
      ])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'DM', '--name', 'Tool', '--date', '2025-03-01',
        '--cost', '2500.00', '--class', '5', '--de-minimis',
      ])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'Q4', '--name', 'Press', '--date', '2025-11-01',
        '--cost', '40000', '--class', '5', '--bonus-opt-out', 'true',
      ])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'NQ', '--name', 'Lathe', '--date', '2025-02-01',
        '--cost', '60000', '--class', '5', '--bonus-opt-out', 'true',
      ])).code, 0);

      const store = new FixedAssetsStore(dir);
      assert.equal(store.getAsset('STR')?.propertyClass, 39);
      assert.equal(store.getAsset('STR')?.isShortTermRental, true);
      assert.equal(store.getAsset('STR')?.acquisitionDate, '2025-05-01');

      const human = await captureCli([
        'depreciate', '--dir', dir, '--year', '2025',
        '--de-minimis-election', '--taxpayer-name', 'Acme LLC', '--tin', '12-3456789', '--address', '1 Main St',
      ]);
      assert.equal(human.code, 0);
      assert.match(human.stdout, /Convention audit: applied=HY/);
      assert.match(human.stdout, /excluded=2/);
      assert.match(human.stdout, /average guest stay/);
      assert.match(human.stdout, /Section 1.263\(a\)-1\(f\) de minimis safe harbor election/);
      assert.match(human.stdout, /\$2,500.00/);

      const json = await captureCli([
        'depreciate', '--dir', dir, '--year', '2025', '--json',
        '--de-minimis-election', '--taxpayer-name', 'Acme LLC', '--tin', '12-3456789', '--address', '1 Main St',
      ]);
      assert.equal(json.code, 0);
      const parsed = JSON.parse(json.stdout) as {
        midQuarterTest: { conventionApplied: string; excludedItemsCount: number; q4PercentageBps: string };
        deMinimisElectionStatement: { thresholdDisplay: string };
        complianceNotes: string[];
        totalDeMinimisExpenseCents: string;
      };
      assert.equal(parsed.midQuarterTest.conventionApplied, 'HY');
      assert.equal(parsed.midQuarterTest.excludedItemsCount, 2);
      assert.equal(parsed.deMinimisElectionStatement.thresholdDisplay, '$2,500.00');
      assert.equal(parsed.totalDeMinimisExpenseCents, '250000');
      assert.equal(parsed.complianceNotes.length, 1);

      const form = await captureCli([
        'form-4562', '--dir', dir, '--year', '2025', '--json', '--de-minimis-election',
      ]);
      assert.equal(form.code, 0);
      const wp = JSON.parse(form.stdout) as { totalDeMinimisExpenseCents: string; midQuarterTest: { excludedItemsCount: number } };
      assert.equal(wp.totalDeMinimisExpenseCents, '250000');
      assert.equal(wp.midQuarterTest.excludedItemsCount, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when acquisitionDate is after placed-in-service or aliases disagree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-acq-'));
    try {
      const store = new FixedAssetsStore(dir);
      store.init();
      assert.throws(
        () => store.addAsset(makeAsset({
          id: 'BAD', acquisitionDate: '2025-04-01', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 5,
        })),
        /cannot follow placed-in-service/,
      );
      assert.throws(
        () => store.addAsset(makeAsset({
          id: 'ALIAS',
          acquisitionDate: '2025-01-10',
          acquiredDate: '2025-01-20',
          placedInServiceDate: '2025-03-01',
          costCents: 1_000_000n,
          propertyClass: 5,
        })),
        /must match/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
