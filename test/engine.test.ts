import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { FixedAssetError } from '../src/core/errors.ts';
import { calculateDisposal, computeExchange1031 } from '../src/engine/disposals.ts';
import { evaluateMidQuarterTest } from '../src/engine/mid-quarter.ts';
import { projectPortfolioDepreciation, runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';

function makeAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'FA-1',
    name: 'CNC Mill',
    category: 'machinery-equipment',
    placedInServiceDate: '2025-03-15',
    costCents: 10_000_000n, // $100,000
    propertyClass: 7,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 1_000_000n },
    ...overrides,
  };
}

describe('engine/multi-book depreciation', () => {
  it('computes Federal Tax GDS, GAAP SL/DDB/UOP, AMT, and decoupled State books in parallel', () => {
    const slAsset = makeAsset({
      id: 'A-SL',
      placedInServiceDate: '2025-01-10',
      costCents: 10_000_000n,
      bonusOptOut: false,
      state: { stateCode: 'CA', bonusConformity: false, sec179Conformity: false, sec179CapCents: 2_500_000n },
    });
    const ddbAsset = makeAsset({
      id: 'A-DDB',
      placedInServiceDate: '2025-01-10',
      gaap: { method: 'ddb', usefulLifeYears: 5, salvageValueCents: 1_000_000n },
    });
    const uopAsset = makeAsset({
      id: 'A-UOP',
      placedInServiceDate: '2025-01-10',
      gaap: {
        method: 'uop',
        usefulLifeYears: 5,
        salvageValueCents: 1_000_000n,
        totalEstimatedUnits: 1000,
        annualUnits: { '2025': 250 },
      },
    });
    const assets = [slAsset, ddbAsset, uopAsset];

    const fed = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax', regime: 'obbba' });
    assert.equal(fed.rows.find((r) => r.assetId === 'A-SL')?.bonusDepreciationCents, 10_000_000n);

    const state = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'state', regime: 'obbba' });
    const stateRow = state.rows.find((r) => r.assetId === 'A-SL');
    assert.equal(stateRow?.bonusDepreciationCents, 0n);
    assert.equal(stateRow?.regularDepreciationCents, 1_429_000n); // 14.29% of $100k

    const amt = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'amt', regime: 'obbba' });
    assert.equal(amt.rows.length, 3);

    const gaap = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'gaap' });
    assert.equal(gaap.rows.find((r) => r.assetId === 'A-SL')?.regularDepreciationCents, 1_800_000n); // ($100k-$10k)/5
    assert.equal(gaap.rows.find((r) => r.assetId === 'A-DDB')?.regularDepreciationCents, 4_000_000n); // 2/5 of $100k
    assert.equal(gaap.rows.find((r) => r.assetId === 'A-UOP')?.regularDepreciationCents, 2_250_000n); // 250/1000 of $90k
  });

  it('automatically triggers 40% Mid-Quarter convention when Q4 personal property > 40%', () => {
    const q1 = makeAsset({ id: 'Q1', placedInServiceDate: '2025-02-01', costCents: 5_000_000n, propertyClass: 5 });
    const q4 = makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 6_000_000n, propertyClass: 5 });
    const bldg = makeAsset({ id: 'BLDG', placedInServiceDate: '2025-01-15', costCents: 100_000_000n, propertyClass: 39 });

    const test = evaluateMidQuarterTest([q1, q4, bldg], 2025);
    assert.equal(test.midQuarterTriggered, true);
    assert.equal(test.q4PersonalPropertyBasisCents, 6_000_000n);

    const run = runPortfolioDepreciation([q1, q4, bldg], { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.rows.find((r) => r.assetId === 'Q1')?.convention, 'MQ');
    assert.equal(run.rows.find((r) => r.assetId === 'Q4')?.regularDepreciationCents, 300_000n); // 5.00% Table A-5 Q4 5-yr
    assert.equal(run.rows.find((r) => r.assetId === 'BLDG')?.convention, 'MM');
  });

  it('enforces Section 179 phase-out, SUV cap, and taxable-income carryforward', () => {
    const suv = makeAsset({
      id: 'SUV',
      listedProperty: 'heavy-suv',
      costCents: 8_000_000n,
      sec179RequestedCents: 5_000_000n,
      propertyClass: 5,
    });
    const run = runPortfolioDepreciation([suv], {
      taxYear: 2025,
      book: 'federal-tax',
      regime: 'tcja',
      taxableIncomeLimitCents: 2_000_000n,
    });
    assert.equal(run.sec179TotalAllowedCents, 2_000_000n);
    assert.equal(run.sec179CarryforwardOutCents, 1_130_000n); // SUV cap $31,300 - $20,000 income limit
  });

  it('enforces §280F luxury auto cap, <=50% business-use ADS fallback, and recapture flag', () => {
    const car = makeAsset({
      id: 'CAR-1',
      listedProperty: 'passenger-auto',
      costCents: 6_000_000n,
      propertyClass: 5,
      businessUseBps: 8_000n, // 80%
      bonusOptOut: false,
    });
    const run = runPortfolioDepreciation([car], { taxYear: 2025, book: 'federal-tax' });
    const row = run.rows[0]!;
    assert.equal(row.section280FCapApplied, true);
    assert.equal(row.totalCurrentDepreciationCents, 1_616_000n); // 80% of $20,200

    const lowBiz = makeAsset({
      id: 'CAR-2',
      listedProperty: 'passenger-auto',
      businessUseBps: 4_000n,
      priorBusinessUseBps: 8_000n,
      bonusOptOut: false,
    });
    const lowRun = runPortfolioDepreciation([lowBiz], { taxYear: 2025, book: 'federal-tax' });
    assert.equal(lowRun.rows[0]?.method, 'macrs-ads');
    assert.equal(lowRun.rows[0]?.bonusDepreciationCents, 0n);
    assert.equal(lowRun.rows[0]?.section280FRecaptureFlag, true);
  });

  it('projects 5 years of depreciation and calculates disposals, §1245/§1250 recapture, and §1031 exchanges', () => {
    const equip = makeAsset({
      id: 'EQ-1',
      placedInServiceDate: '2023-03-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      disposal: {
        disposedDate: '2025-06-15',
        proceedsCents: 9_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const disp = calculateDisposal([equip], 'EQ-1');
    assert.equal(disp.isLongTerm, true);
    assert.ok(disp.section1245OrdinaryRecaptureCents > 0n);

    const bldg = makeAsset({
      id: 'RE-1',
      name: 'Warehouse',
      category: 'commercial-building',
      placedInServiceDate: '2022-01-15',
      costCents: 50_000_000n,
      propertyClass: 39,
      disposal: {
        disposedDate: '2025-06-01',
        proceedsCents: 60_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 5_000n, // 50% partial disposal
        reason: 'sale',
      },
    });
    const reDisp = calculateDisposal([bldg], 'RE-1');
    assert.ok(reDisp.section1250UnrecapturedGainCents > 0n);
    assert.ok(reDisp.section1231GainLossCents > 0n);

    const exchSource = makeAsset({
      id: 'RE-2',
      name: 'Duplex',
      category: 'residential-building',
      placedInServiceDate: '2022-01-15',
      costCents: 40_000_000n,
      propertyClass: 27.5,
    });
    const exch = computeExchange1031([exchSource], {
      relinquishedAssetId: 'RE-2',
      replacementAssetId: 'RE-3',
      replacementName: 'Fourplex',
      exchangeDate: '2025-07-01',
      fairMarketValueReceivedCents: 55_000_000n,
      bootReceivedCents: 2_000_000n,
      bootPaidCents: 0n,
    });
    assert.equal(exch.summary.recognizedGainCents, 2_000_000n);
    assert.ok(exch.summary.deferredGainCents > 0n);
    assert.equal(exch.replacementAsset.costCents, exch.summary.replacementCarryoverBasisCents);

    assert.throws(
      () => computeExchange1031([makeAsset({ id: 'P1' })], {
        relinquishedAssetId: 'P1',
        replacementAssetId: 'P2',
        replacementName: 'Truck',
        exchangeDate: '2025-07-01',
        fairMarketValueReceivedCents: 1_000_000n,
        bootReceivedCents: 0n,
        bootPaidCents: 0n,
      }),
      FixedAssetError,
    );

    const proj = projectPortfolioDepreciation([makeAsset({ id: 'P5', placedInServiceDate: '2025-04-01' })], 2025, 5);
    assert.equal(proj.length, 5);
  });

  it('property-based conservation invariant: endingAccumulated + endingAdjustedBasis === businessBasis (FM-018)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 50_000_000 }),
        fc.constantFrom<3 | 5 | 7 | 10 | 15 | 20>(3, 5, 7, 10, 15, 20),
        (costCentsNum, cls) => {
          const asset = makeAsset({ costCents: BigInt(costCentsNum), propertyClass: cls });
          const run = runPortfolioDepreciation([asset], { taxYear: 2025, book: 'federal-tax' });
          const row = run.rows[0]!;
          assert.equal(row.endingAccumulatedCents + row.endingAdjustedBasisCents, row.businessBasisCents);
        },
      ),
      { numRuns: 50 },
    );
  });
});
