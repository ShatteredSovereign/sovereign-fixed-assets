/**
 * Spec D — CPA-Verified Golden Acceptance Test Matrix.
 * Every statutory rate/cap/date/recapture assertion is a CPA REVIEW ITEM.
 * A qualified CPA must review these figures before taxpayer filing.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { calculateDisposal } from '../src/engine/disposals.ts';
import { evaluateMidQuarterTest } from '../src/engine/mid-quarter.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import {
  getAnnualTaxLimits,
  luxuryAutoCapForRecoveryYear,
  resolveBonusRateBps,
} from '../src/tax-tables/statutory-limits.ts';

function makeAsset(overrides: Partial<AssetRecord> & Pick<AssetRecord, 'id' | 'placedInServiceDate' | 'costCents' | 'propertyClass'>): AssetRecord {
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

function yearDepr(asset: AssetRecord, taxYear: number, regime: 'obbba' | 'tcja' = 'obbba') {
  const run = runPortfolioDepreciation([asset], { taxYear, book: 'federal-tax', regime });
  const row = run.rows.find((r) => r.assetId === asset.id);
  assert.ok(row !== undefined);
  return row;
}

describe('Spec D Suite 1 — MACRS GDS & ADS golden schedules', () => {
  it('S1-01 3-yr GDS HY $10,000 Year 1 = 33.33% = $3,333.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-01', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 3 }), 2025);
    assert.equal(row.regularDepreciationCents, 333_300n);
    assert.equal(row.convention, 'HY');
  });

  it('S1-02 5-yr GDS HY $10,000 Year 1 = 20.00% = $2,000.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-02', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 5 }), 2025);
    assert.equal(row.regularDepreciationCents, 200_000n);
  });

  it('S1-03 7-yr GDS HY $10,000 Year 1 = 14.29% = $1,429.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-03', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 7 }), 2025);
    assert.equal(row.regularDepreciationCents, 142_900n);
  });

  it('S1-04 15-yr GDS HY $10,000 Year 1 = 5.00% = $500.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-04', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 15 }), 2025);
    assert.equal(row.regularDepreciationCents, 50_000n);
  });

  it('S1-05 27.5-yr GDS MM January $275,000 Year 1 = 3.485% = $9,583.75', () => {
    const row = yearDepr(makeAsset({
      id: 'S1-05', placedInServiceDate: '2025-01-15', costCents: 27_500_000n, propertyClass: 27.5, category: 'residential-building',
    }), 2025);
    assert.equal(row.regularDepreciationCents, 958_375n);
    assert.equal(row.convention, 'MM');
  });

  it('S1-06 39-yr GDS MM June $500,000 Year 1 = 1.391% = $6,955.00', () => {
    const row = yearDepr(makeAsset({
      id: 'S1-06', placedInServiceDate: '2025-06-15', costCents: 50_000_000n, propertyClass: 39, category: 'commercial-building',
    }), 2025);
    assert.equal(row.regularDepreciationCents, 695_500n);
  });

  it('S1-07 5-yr ADS HY $10,000 Year 1 = 10.00% = $1,000.00', () => {
    const row = yearDepr(makeAsset({
      id: 'S1-07', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 5, taxMethod: 'macrs-ads',
    }), 2025);
    assert.equal(row.method, 'macrs-ads');
    assert.equal(row.regularDepreciationCents, 100_000n);
  });

  it('S1-08 7-yr ADS HY $10,000 Year 1 = $714.29', () => {
    const row = yearDepr(makeAsset({
      id: 'S1-08', placedInServiceDate: '2025-03-01', costCents: 1_000_000n, propertyClass: 7, taxMethod: 'macrs-ads',
    }), 2025);
    assert.equal(row.regularDepreciationCents, 71_429n);
  });

  it('S1-09 30-yr ADS MM January $300,000 Year 1 = $9,583.20', () => {
    const row = yearDepr(makeAsset({
      id: 'S1-09', placedInServiceDate: '2025-01-15', costCents: 30_000_000n, propertyClass: 27.5,
      taxMethod: 'macrs-ads', adsRecoveryYears: 30, category: 'residential-building',
    }), 2025);
    assert.equal(row.regularDepreciationCents, 958_320n);
  });

  it('S1-10 40-yr ADS MM January $400,000 Year 1 = $9,583.20', () => {
    const row = yearDepr(makeAsset({
      id: 'S1-10', placedInServiceDate: '2025-01-15', costCents: 40_000_000n, propertyClass: 39,
      taxMethod: 'macrs-ads', adsRecoveryYears: 40, category: 'commercial-building',
    }), 2025);
    assert.equal(row.regularDepreciationCents, 958_320n);
  });

  it('S1-11 27.5-yr SL real property disposal: $0 ordinary §1250 and exact unrecaptured gain', () => {
    const bldg = makeAsset({
      id: 'S1-11',
      placedInServiceDate: '2022-01-15',
      costCents: 27_500_000n,
      propertyClass: 27.5,
      category: 'residential-building',
      disposal: {
        disposedDate: '2025-06-15',
        proceedsCents: 30_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const disp = calculateDisposal([bldg], 'S1-11');
    assert.equal(disp.allocatedAccumulatedDeprCents, 3_416_738n);
    assert.equal(disp.realizedGainLossCents, 5_916_738n);
    assert.equal(disp.sec1250OrdinaryRecaptureCents, 0n);
    assert.equal(disp.section1250OrdinaryRecaptureCents, 0n);
    assert.equal(disp.unrecapturedSec1250GainCents, 3_416_738n);
    assert.equal(disp.section1250UnrecapturedGainCents, 3_416_738n);
    assert.equal(disp.sec1231GainCents, 2_500_000n);
    assert.equal(
      disp.sec1250OrdinaryRecaptureCents + disp.unrecapturedSec1250GainCents + disp.sec1231GainCents,
      disp.realizedGainLossCents,
    );
  });

  it('S1-12 HY disposal-year convention takes 50% of the full-year MACRS amount', () => {
    const equip = makeAsset({
      id: 'S1-12',
      placedInServiceDate: '2024-03-01',
      costCents: 1_000_000n,
      propertyClass: 5,
      disposal: {
        disposedDate: '2025-08-15',
        proceedsCents: 800_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const row = yearDepr(equip, 2025);
    assert.equal(row.regularDepreciationCents, 160_000n); // 32.00% * 1/2 of $10,000
    assert.equal(row.endingAccumulatedCents, 360_000n);
  });

  it('S1-13 39-yr SL real property disposal: $0 ordinary §1250 and exact unrecaptured gain', () => {
    const bldg = makeAsset({
      id: 'S1-13',
      placedInServiceDate: '2022-06-15',
      costCents: 50_000_000n,
      propertyClass: 39,
      category: 'commercial-building',
      disposal: {
        disposedDate: '2025-06-15',
        proceedsCents: 60_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const disp = calculateDisposal([bldg], 'S1-13');
    assert.equal(disp.allocatedAccumulatedDeprCents, 3_847_083n);
    assert.equal(disp.realizedGainLossCents, 13_847_083n);
    assert.equal(disp.sec1250OrdinaryRecaptureCents, 0n);
    assert.equal(disp.unrecapturedSec1250GainCents, 3_847_083n);
    assert.equal(disp.sec1231GainCents, 10_000_000n);
    assert.equal(
      disp.section1245OrdinaryRecaptureCents + disp.unrecapturedSec1250GainCents + disp.sec1231GainCents,
      disp.realizedGainLossCents,
    );
  });

  it('S1-14 MM disposal uses (M-0.5)/12 = 11/24 in June', () => {
    const bldg = makeAsset({
      id: 'S1-14',
      placedInServiceDate: '2023-01-15',
      costCents: 50_000_000n,
      propertyClass: 39,
      category: 'commercial-building',
      disposal: {
        disposedDate: '2025-06-15',
        proceedsCents: 50_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });
    const row = yearDepr(bldg, 2025);
    // Year-3 full MM rate 2.564% of $500,000 = $12,820.00; June MM disposal 11/24 = $5,875.83
    assert.equal(row.regularDepreciationCents, 587_583n);
  });

  it('S1-15 5-yr GDS HY Year 2 = 32.00% = $3,200.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-15', placedInServiceDate: '2024-03-01', costCents: 1_000_000n, propertyClass: 5 }), 2025);
    assert.equal(row.regularDepreciationCents, 320_000n);
  });

  it('S1-16 7-yr GDS HY Year 2 = 24.49% = $2,449.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-16', placedInServiceDate: '2024-03-01', costCents: 1_000_000n, propertyClass: 7 }), 2025);
    assert.equal(row.regularDepreciationCents, 244_900n);
  });

  it('S1-17 15-yr GDS HY Year 2 = 9.50% = $950.00', () => {
    const row = yearDepr(makeAsset({ id: 'S1-17', placedInServiceDate: '2024-03-01', costCents: 1_000_000n, propertyClass: 15 }), 2025);
    assert.equal(row.regularDepreciationCents, 95_000n);
  });
});

describe('Spec D Suite 2 — exact Mid-Quarter 40% test and MQ schedules', () => {
  it('S2-01 40.0000% Q4 stays Half-Year', () => {
    const assets = [
      makeAsset({ id: 'NQ', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_000n, propertyClass: 5 }),
    ];
    const test = evaluateMidQuarterTest(assets, 2025);
    assert.equal(test.q4PersonalPropertyBasisCents, 4_000_000n);
    assert.equal(test.totalPersonalPropertyBasisCents, 10_000_000n);
    assert.equal(test.midQuarterTriggered, false);
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.rows.find((r) => r.assetId === 'NQ')?.convention, 'HY');
  });

  it('S2-02 40.0010% ($40,001 / $100,000) strictly triggers Mid-Quarter', () => {
    const assets = [
      makeAsset({ id: 'NQ', placedInServiceDate: '2025-02-01', costCents: 5_999_900n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_100n, propertyClass: 5 }),
    ];
    const test = evaluateMidQuarterTest(assets, 2025);
    assert.equal(test.midQuarterTriggered, true);
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.rows.find((r) => r.assetId === 'NQ')?.convention, 'MQ');
  });

  it('S2-03 even $40,000.01 / $100,000.00 strictly triggers Mid-Quarter', () => {
    const assets = [
      makeAsset({ id: 'NQ', placedInServiceDate: '2025-02-01', costCents: 5_999_999n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_001n, propertyClass: 5 }),
    ];
    assert.equal(evaluateMidQuarterTest(assets, 2025).midQuarterTriggered, true);
  });

  it('S2-04 real property is excluded from both MQ numerator and denominator', () => {
    const assets = [
      makeAsset({ id: 'Q1', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'R275', placedInServiceDate: '2025-11-15', costCents: 90_000_000n, propertyClass: 27.5, category: 'residential-building' }),
      makeAsset({ id: 'R39', placedInServiceDate: '2025-12-01', costCents: 80_000_000n, propertyClass: 39, category: 'commercial-building' }),
    ];
    const test = evaluateMidQuarterTest(assets, 2025);
    assert.equal(test.totalPersonalPropertyBasisCents, 10_000_000n);
    assert.equal(test.q4PersonalPropertyBasisCents, 4_000_000n);
    assert.equal(test.midQuarterTriggered, false);
  });

  it('S2-05 §179 on Q4 reduces test basis: $30k / $90k = 33.3333% stays HY', () => {
    const assets = [
      makeAsset({ id: 'Q1', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5 }),
      makeAsset({
        id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 8_000_000n, propertyClass: 5, sec179RequestedCents: 5_000_000n,
      }),
    ];
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.midQuarterTest.q4PersonalPropertyBasisCents, 3_000_000n);
    assert.equal(run.midQuarterTest.totalPersonalPropertyBasisCents, 9_000_000n);
    assert.equal(run.midQuarterTest.midQuarterTriggered, false);
    assert.equal(run.rows.find((r) => r.assetId === 'Q1')?.convention, 'HY');
  });

  it('S2-06 §179 on Q1 reduces denominator: $40k / $80k = 50.0000% triggers MQ', () => {
    const assets = [
      makeAsset({
        id: 'Q1', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5, sec179RequestedCents: 2_000_000n,
      }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 4_000_000n, propertyClass: 5 }),
    ];
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.midQuarterTest.q4PersonalPropertyBasisCents, 4_000_000n);
    assert.equal(run.midQuarterTest.totalPersonalPropertyBasisCents, 8_000_000n);
    assert.equal(run.midQuarterTest.midQuarterTriggered, true);
    assert.equal(run.rows.find((r) => r.assetId === 'Q1')?.convention, 'MQ');
  });

  it('S2-MQ-Q1..Q4 Year-1 5-yr MQ rates are 35% / 25% / 15% / 5%', () => {
    const assets = [
      makeAsset({ id: 'Q1', placedInServiceDate: '2025-02-01', costCents: 1_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q2', placedInServiceDate: '2025-05-01', costCents: 1_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q3', placedInServiceDate: '2025-08-01', costCents: 1_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2025-11-01', costCents: 7_000_000n, propertyClass: 5 }),
    ];
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    assert.equal(run.midQuarterTest.midQuarterTriggered, true);
    assert.equal(run.rows.find((r) => r.assetId === 'Q1')?.regularDepreciationCents, 350_000n);
    assert.equal(run.rows.find((r) => r.assetId === 'Q2')?.regularDepreciationCents, 250_000n);
    assert.equal(run.rows.find((r) => r.assetId === 'Q3')?.regularDepreciationCents, 150_000n);
    assert.equal(run.rows.find((r) => r.assetId === 'Q4')?.regularDepreciationCents, 350_000n);
  });

  it('S2-MQ-DISP-Q3 disposal-year convention takes 5/8 of Year-2 MQ depreciation', () => {
    const assets = [
      makeAsset({ id: 'Q1', placedInServiceDate: '2024-02-01', costCents: 5_000_000n, propertyClass: 5 }),
      makeAsset({ id: 'Q4', placedInServiceDate: '2024-11-01', costCents: 6_000_000n, propertyClass: 5 }),
      makeAsset({
        id: 'MQD',
        placedInServiceDate: '2024-08-01',
        costCents: 1_000_000n,
        propertyClass: 5,
        disposal: {
          disposedDate: '2025-08-15',
          proceedsCents: 700_000n,
          sellingExpensesCents: 0n,
          disposedPortionBps: 10_000n,
          reason: 'sale',
        },
      }),
    ];
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
    const row = run.rows.find((r) => r.assetId === 'MQD');
    assert.equal(row?.convention, 'MQ');
    assert.equal(row?.regularDepreciationCents, 212_500n); // 34.00% * 5/8 of $10,000
  });

  it('excludes property placed in service and disposed in the same tax year from the MQ test', () => {
    const assets = [
      makeAsset({ id: 'KEEP', placedInServiceDate: '2025-02-01', costCents: 6_000_000n, propertyClass: 5 }),
      makeAsset({
        id: 'GONE',
        placedInServiceDate: '2025-11-01',
        costCents: 9_000_000n,
        propertyClass: 5,
        disposal: {
          disposedDate: '2025-12-15',
          proceedsCents: 8_000_000n,
          sellingExpensesCents: 0n,
          disposedPortionBps: 10_000n,
          reason: 'sale',
        },
      }),
    ];
    const test = evaluateMidQuarterTest(assets, 2025);
    assert.equal(test.totalPersonalPropertyBasisCents, 6_000_000n);
    assert.equal(test.q4PersonalPropertyBasisCents, 0n);
    assert.equal(test.midQuarterTriggered, false);
  });
});

describe('Spec D Suite 3 — OBBBA/TCJA split, §179, §280F, Form 4562', () => {
  it('S3-01 pre-Jan-20-2025 acquisition takes 40% TCJA bonus: Year 1 total $66,400.00', () => {
    const asset = makeAsset({
      id: 'S3-01',
      acquisitionDate: '2025-01-10',
      placedInServiceDate: '2025-02-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      sec179RequestedCents: 3_000_000n,
      bonusOptOut: false,
    });
    const row = yearDepr(asset, 2025);
    assert.equal(row.sec179AllowedCents, 3_000_000n);
    assert.equal(row.bonusDepreciationCents, 2_800_000n);
    assert.equal(row.regularDepreciationCents, 840_000n);
    assert.equal(row.totalCurrentDepreciationCents, 6_640_000n);
  });

  it('S3-02 post-Jan-19-2025 acquisition takes 100% OBBBA bonus: $100,000.00', () => {
    const asset = makeAsset({
      id: 'S3-02',
      acquisitionDate: '2025-01-20',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      bonusOptOut: false,
    });
    const row = yearDepr(asset, 2025);
    assert.equal(row.bonusDepreciationCents, 10_000_000n);
    assert.equal(row.regularDepreciationCents, 0n);
    assert.equal(row.totalCurrentDepreciationCents, 10_000_000n);
  });

  it('mixed TY2025 portfolio holds both 40% TCJA and 100% OBBBA assets', () => {
    const assets = [
      makeAsset({
        id: 'S3-01', acquisitionDate: '2025-01-10', placedInServiceDate: '2025-02-01',
        costCents: 10_000_000n, propertyClass: 5, sec179RequestedCents: 3_000_000n, bonusOptOut: false,
      }),
      makeAsset({
        id: 'S3-02', acquisitionDate: '2025-01-20', placedInServiceDate: '2025-03-01',
        costCents: 10_000_000n, propertyClass: 5, bonusOptOut: false,
      }),
    ];
    const run = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax', regime: 'obbba' });
    assert.equal(run.rows.find((r) => r.assetId === 'S3-01')?.totalCurrentDepreciationCents, 6_640_000n);
    assert.equal(run.rows.find((r) => r.assetId === 'S3-02')?.bonusDepreciationCents, 10_000_000n);
  });

  it('omitted TY2025 acquisitionDate defaults to conservative 40% TCJA bonus; explicit tcja remains a what-if override', () => {
    const omitted = makeAsset({
      id: 'LEGACY', placedInServiceDate: '2025-03-01', costCents: 10_000_000n, propertyClass: 5, bonusOptOut: false,
    });
    assert.equal(yearDepr(omitted, 2025, 'obbba').bonusDepreciationCents, 4_000_000n);
    assert.equal(yearDepr(omitted, 2025, 'tcja').bonusDepreciationCents, 4_000_000n);
    const dated = makeAsset({
      id: 'DATED', acquisitionDate: '2025-01-20', placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n, propertyClass: 5, bonusOptOut: false,
    });
    assert.equal(yearDepr(dated, 2025, 'tcja').bonusDepreciationCents, 4_000_000n);
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-19', '2025-02-01'), 4_000n);
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-20', '2025-01-19'), 4_000n);
    assert.equal(resolveBonusRateBps(2026, 'obbba', '2025-01-10', '2026-03-01'), 2_000n);
    assert.equal(resolveBonusRateBps(2026, 'obbba', '2025-01-20', '2026-03-01'), 10_000n);
    assert.equal(resolveBonusRateBps(2027, 'obbba', '2025-01-10', '2027-03-01'), 0n);
  });

  it('S3-03 TY2025 §179 phase-out + carryover + income cap matches Form 4562 Part I to the cent', () => {
    const assets = [makeAsset({
      id: 'S3-03', placedInServiceDate: '2025-03-01', costCents: 450_000_000n, propertyClass: 5,
      sec179RequestedCents: 200_000_000n, bonusOptOut: true,
    })];
    const form = generateForm4562(assets, 2025, {
      taxableIncomeLimitCents: 180_000_000n,
      priorSec179CarryforwardCents: 10_000_000n,
    });
    assert.equal(form.partI.line1MaxAmountCents, 250_000_000n);
    assert.equal(form.partI.line2TotalCostSec179Cents, 450_000_000n);
    assert.equal(form.partI.line3ThresholdCostCents, 400_000_000n);
    assert.equal(form.partI.line4ReductionCents, 50_000_000n);
    assert.equal(form.partI.line5DollarLimitationCents, 200_000_000n);
    assert.equal(form.partI.line8TotalElectedCents, 200_000_000n);
    assert.equal(form.partI.line9TentativeDeductionCents, 200_000_000n);
    assert.equal(form.partI.line10CarryoverFromPriorYearCents, 10_000_000n);
    assert.equal(form.partI.line11BusinessIncomeLimitationCents, 180_000_000n);
    assert.equal(form.partI.line12Sec179ExpenseDeductionCents, 180_000_000n);
    assert.equal(form.partI.line13CarryoverToNextYearCents, 30_000_000n);
  });

  it('S3-04 TY2026 §179 caps and omitted-income Line 11 equal Line 5', () => {
    const limits = getAnnualTaxLimits(2026, 'obbba');
    assert.equal(limits.sec179MaxCents, 256_000_000n);
    assert.equal(limits.sec179PhaseoutStartCents, 409_000_000n);
    assert.equal(limits.sec179SuvCapCents, 3_200_000n);
    const form = generateForm4562([
      makeAsset({ id: 'S3-04', placedInServiceDate: '2026-03-01', costCents: 10_000_000n, propertyClass: 5, bonusOptOut: true }),
    ], 2026);
    assert.equal(form.partI.line1MaxAmountCents, 256_000_000n);
    assert.equal(form.partI.line3ThresholdCostCents, 409_000_000n);
    assert.equal(form.partI.line11BusinessIncomeLimitationCents, form.partI.line5DollarLimitationCents);
  });

  it('S3-05 Heavy SUV §179 caps are $31,300 (TY2025) and $32,000 (TY2026) with bonus elected out', () => {
    const suv25 = yearDepr(makeAsset({
      id: 'SUV25', placedInServiceDate: '2025-03-01', costCents: 8_000_000n, propertyClass: 5,
      listedProperty: 'heavy-suv', sec179RequestedCents: 5_000_000n, bonusOptOut: true, category: 'vehicles',
    }), 2025);
    assert.equal(suv25.sec179AllowedCents, 3_130_000n);
    assert.equal(suv25.bonusDepreciationCents, 0n);
    assert.equal(suv25.regularDepreciationCents, 974_000n);
    const suv26 = yearDepr(makeAsset({
      id: 'SUV26', placedInServiceDate: '2026-03-01', costCents: 8_000_000n, propertyClass: 5,
      listedProperty: 'heavy-suv', sec179RequestedCents: 5_000_000n, bonusOptOut: true, category: 'vehicles',
    }), 2026);
    assert.equal(suv26.sec179AllowedCents, 3_200_000n);
    assert.equal(suv26.regularDepreciationCents, 960_000n);
  });

  it('S3-06 §280F 80% business-use caps: TY2025 $16,160/$9,760 vs TY2026 $16,240/$9,840', () => {
    const caps25 = getAnnualTaxLimits(2025).luxuryAutoCaps;
    const caps26 = getAnnualTaxLimits(2026).luxuryAutoCaps;
    assert.equal(luxuryAutoCapForRecoveryYear(caps25, 1, true), 2_020_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps25, 1, false), 1_220_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps25, 2, false), 1_960_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps25, 3, false), 1_180_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps25, 4, false), 706_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps26, 1, true), 2_030_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps26, 1, false), 1_230_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps26, 2, false), 1_980_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps26, 3, false), 1_190_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(caps26, 4, false), 716_000n);

    const car = (year: number, optOut: boolean) => yearDepr(makeAsset({
      id: `CAR-${year}-${optOut ? 'NB' : 'B'}`,
      placedInServiceDate: `${year}-03-01`,
      costCents: 10_000_000n,
      propertyClass: 5,
      listedProperty: 'passenger-auto',
      businessUseBps: 8_000n,
      bonusOptOut: optOut,
      category: 'vehicles',
    }), year);
    assert.equal(car(2025, false).totalCurrentDepreciationCents, 1_616_000n);
    assert.equal(car(2025, true).totalCurrentDepreciationCents, 976_000n);
    assert.equal(car(2026, false).totalCurrentDepreciationCents, 1_624_000n);
    assert.equal(car(2026, true).totalCurrentDepreciationCents, 984_000n);
  });

  it('S3-07 complete TY2026 Form 4562 cross-foot equals $174,938.00', () => {
    const assets = [
      makeAsset({ id: 'SRV', placedInServiceDate: '2024-02-01', costCents: 4_000_000n, propertyClass: 5, bonusOptOut: true }),
      makeAsset({
        id: 'MCH', placedInServiceDate: '2026-02-01', costCents: 12_000_000n, propertyClass: 5,
        sec179RequestedCents: 5_000_000n, bonusOptOut: false,
      }),
      makeAsset({
        id: 'FUR', placedInServiceDate: '2026-03-01', costCents: 7_000_000n, propertyClass: 7,
        bonusOptOut: true, category: 'furniture-fixtures',
      }),
      makeAsset({
        id: 'BLD', placedInServiceDate: '2026-06-15', costCents: 50_000_000n, propertyClass: 39,
        category: 'commercial-building', bonusOptOut: true,
      }),
      makeAsset({
        id: 'CAR', placedInServiceDate: '2026-04-01', costCents: 5_500_000n, propertyClass: 5,
        listedProperty: 'passenger-auto', bonusOptOut: false, category: 'vehicles',
      }),
    ];
    const form = generateForm4562(assets, 2026, {
      taxableIncomeLimitCents: 50_000_000n,
      priorSec179CarryforwardCents: 1_000_000n,
    });
    assert.equal(form.partI.line1MaxAmountCents, 256_000_000n);
    assert.equal(form.partI.line2TotalCostSec179Cents, 24_500_000n);
    assert.equal(form.partI.line3ThresholdCostCents, 409_000_000n);
    assert.equal(form.partI.line4ReductionCents, 0n);
    assert.equal(form.partI.line5DollarLimitationCents, 256_000_000n);
    assert.equal(form.partI.line8TotalElectedCents, 5_000_000n);
    assert.equal(form.partI.line9TentativeDeductionCents, 5_000_000n);
    assert.equal(form.partI.line10CarryoverFromPriorYearCents, 1_000_000n);
    assert.equal(form.partI.line11BusinessIncomeLimitationCents, 50_000_000n);
    assert.equal(form.partI.line12Sec179ExpenseDeductionCents, 6_000_000n);
    assert.equal(form.partI.line13CarryoverToNextYearCents, 0n);
    assert.equal(form.partII.line14SpecialAllowanceBonusCents, 7_000_000n);
    assert.equal(form.partIII.line17PriorYearMacrsCents, 768_000n);
    assert.equal(form.partIII.sectionB.find((l) => l.line === '19c')?.depreciationCents, 1_000_300n);
    assert.equal(form.partIII.sectionB.find((l) => l.line === '19i')?.depreciationCents, 695_500n);
    assert.equal(form.partV.line28TotalListedDepreciationCents, 2_030_000n);
    assert.equal(form.partIV.line21ListedPropertyCents, 2_030_000n);
    assert.equal(form.partIV.line22TotalDeductionCents, 17_493_800n);
  });

  it('persists optional acquisitionDate through the ledger and CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-spec-d-'));
    try {
      const store = new FixedAssetsStore(dir);
      store.init();
      store.addAsset(makeAsset({
        id: 'ACQ-1', acquisitionDate: '2025-01-10', placedInServiceDate: '2025-02-01',
        costCents: 10_000_000n, propertyClass: 5,
      }));
      assert.equal(store.getAsset('ACQ-1')?.acquisitionDate, '2025-01-10');

      let stdout = '';
      const code = await runCli([
        'add', '--dir', dir, '--id', 'ACQ-2', '--name', 'Press', '--date', '2025-03-01',
        '--acquisition-date', '2025-01-20', '--cost', '1000', '--class', '5',
      ], { stdout: (t) => { stdout += t; }, stderr: () => {} });
      assert.equal(code, 0);
      assert.equal(store.getAsset('ACQ-2')?.acquisitionDate, '2025-01-20');
      assert.ok(stdout.includes('ACQ-2'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
