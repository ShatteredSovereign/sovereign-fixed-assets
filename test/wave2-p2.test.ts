/**
 * Wave 2 P2: §280F 80% passenger-auto ceiling transparency and TY2025 missing acquisitionDate guard.
 * CPA REVIEW ITEM: statutory caps and bonus rates must be reviewed before taxpayer filing.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import { applySec280fCeiling } from '../src/engine/sec280f.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { getAnnualTaxLimits, resolveBonusRateBps } from '../src/tax-tables/statutory-limits.ts';

function auto(overrides: Partial<AssetRecord> & Pick<AssetRecord, 'id' | 'placedInServiceDate' | 'costCents'>): AssetRecord {
  return {
    name: overrides.id,
    category: 'vehicles',
    propertyClass: 5,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'passenger-auto',
    businessUseBps: 8_000n,
    gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 0n },
    ...overrides,
  };
}

function yearRow(asset: AssetRecord, taxYear: number, regime: 'obbba' | 'tcja' = 'obbba') {
  const run = runPortfolioDepreciation([asset], { taxYear, book: 'federal-tax', regime });
  const row = run.rows.find((r) => r.assetId === asset.id);
  assert.ok(row !== undefined);
  return { run, row };
}

describe('Wave 2 P2 — §280F passenger auto 80% business-use ceiling', () => {
  it('keeps allowed = min(tentative, businessUseCap) and never treats the cap as a floor', () => {
    const limits = getAnnualTaxLimits(2026);
    const asset = auto({ id: 'CAP', placedInServiceDate: '2026-03-01', costCents: 7_000_000n });
    const binding = applySec280fCeiling({
      tentativeCents: 1_120_000n,
      asset,
      limits,
      recoveryYear: 1,
      hasBonusOr179: false,
    });
    assert.equal(binding.sec280fCapCents, 984_000n);
    assert.equal(binding.allowedCents, 984_000n);
    assert.equal(binding.capApplied, true);

    const nonBinding = applySec280fCeiling({
      tentativeCents: 960_000n,
      asset,
      limits,
      recoveryYear: 1,
      hasBonusOr179: false,
    });
    assert.equal(nonBinding.sec280fCapCents, 984_000n);
    assert.equal(nonBinding.allowedCents, 960_000n);
    assert.equal(nonBinding.capApplied, false);
  });

  it('binding-cap: $70,000 auto at 80% use, bonus elected out, caps at $9,840 (TY2026) and $9,760 (TY2025)', () => {
    const car26 = yearRow(auto({
      id: 'BIND-26', placedInServiceDate: '2026-03-01', costCents: 7_000_000n, bonusOptOut: true,
    }), 2026);
    assert.equal(car26.row.businessBasisCents, 5_600_000n);
    assert.equal(car26.row.sec280fCapCents, 984_000n);
    assert.equal(car26.row.section280FCapApplied, true);
    assert.equal(car26.row.totalCurrentDepreciationCents, 984_000n);

    const car25 = yearRow(auto({
      id: 'BIND-25', placedInServiceDate: '2025-03-01', costCents: 7_000_000n, bonusOptOut: true,
    }), 2025);
    assert.equal(car25.row.businessBasisCents, 5_600_000n);
    assert.equal(car25.row.sec280fCapCents, 976_000n);
    assert.equal(car25.row.section280FCapApplied, true);
    assert.equal(car25.row.totalCurrentDepreciationCents, 976_000n);
  });

  it('non-binding: $60,000 auto at 80% use stays at $9,600 below the $9,840 TY2026 ceiling', () => {
    const { row } = yearRow(auto({
      id: 'NB-26', placedInServiceDate: '2026-03-01', costCents: 6_000_000n, bonusOptOut: true,
    }), 2026);
    assert.equal(row.businessBasisCents, 4_800_000n);
    assert.equal(row.totalCurrentDepreciationCents, 960_000n);
    assert.equal(row.section280FCapApplied, false);
    assert.equal(row.sec280fCapCents, 984_000n);
  });

  it('bonus-enabled $60,000 auto at 80% use caps at $16,240 (TY2026) and $16,160 (TY2025)', () => {
    const y26 = yearRow(auto({
      id: 'BON-26', placedInServiceDate: '2026-03-01', costCents: 6_000_000n, bonusOptOut: false,
    }), 2026);
    assert.equal(y26.row.sec280fCapCents, 1_624_000n);
    assert.equal(y26.row.section280FCapApplied, true);
    assert.equal(y26.row.totalCurrentDepreciationCents, 1_624_000n);

    const y25 = yearRow(auto({
      id: 'BON-25',
      acquisitionDate: '2025-01-20',
      placedInServiceDate: '2025-03-01',
      costCents: 6_000_000n,
      bonusOptOut: false,
    }), 2025);
    assert.equal(y25.row.sec280fCapCents, 1_616_000n);
    assert.equal(y25.row.section280FCapApplied, true);
    assert.equal(y25.row.totalCurrentDepreciationCents, 1_616_000n);
  });
});

describe('Wave 2 P2 — TY2025 missing acquisitionDate conservative guard', () => {
  it('defaults omitted TY2025 acquisitionDate to 40% bonus and emits MISSING_TY2025_ACQUISITION_DATE', () => {
    const asset = auto({
      id: 'MISS-ACQ',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      listedProperty: 'none',
      category: 'machinery-equipment',
      businessUseBps: 10_000n,
      bonusOptOut: false,
    });
    const { run, row } = yearRow(asset, 2025, 'obbba');
    assert.equal(resolveBonusRateBps(2025, 'obbba', undefined, '2025-03-01'), 4_000n);
    assert.equal(row.bonusDepreciationCents, 4_000_000n);
    assert.equal(run.warnings.length, 1);
    assert.equal(run.warnings[0]?.code, 'MISSING_TY2025_ACQUISITION_DATE');
    assert.equal(run.warnings[0]?.assetId, 'MISS-ACQ');
    assert.match(run.warnings[0]?.message ?? '', /acquisitionDate is required to claim post-Jan-19-2025 OBBBA 100% bonus/);
  });

  it('grants 100% OBBBA bonus only when acquisitionDate > 2025-01-19 is explicitly provided', () => {
    const dated = auto({
      id: 'HAS-ACQ',
      acquisitionDate: '2025-01-20',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      listedProperty: 'none',
      category: 'machinery-equipment',
      businessUseBps: 10_000n,
      bonusOptOut: false,
    });
    const { run, row } = yearRow(dated, 2025, 'obbba');
    assert.equal(row.bonusDepreciationCents, 10_000_000n);
    assert.equal(run.warnings.length, 0);
    assert.equal(resolveBonusRateBps(2025, 'obbba', '2025-01-20', '2025-03-01'), 10_000n);
  });

  it('strict mode fails closed when a TY2025 bonus-eligible asset omits acquisitionDate', () => {
    const asset = auto({
      id: 'STRICT',
      placedInServiceDate: '2025-03-01',
      costCents: 10_000_000n,
      listedProperty: 'none',
      category: 'machinery-equipment',
      businessUseBps: 10_000n,
      bonusOptOut: false,
    });
    assert.throws(
      () => runPortfolioDepreciation([asset], {
        taxYear: 2025, book: 'federal-tax', regime: 'obbba', strictTy2025AcquisitionDate: true,
      }),
      (err: unknown) => err instanceof FixedAssetError && err.code === 'MISSING_TY2025_ACQUISITION_DATE',
    );
  });
});
