/**
 * Portfolio-level multi-book depreciation runner:
 * - Evaluates the automatic 40% Mid-Quarter test per acquisition year
 * - Allocates Section 179 dollar caps, phase-out reductions, SUV caps, and taxable-income carryforwards
 * - Applies STR 39-year classification, de minimis expensing, and class-level bonus opt-out
 * - Generates 5-year depreciation projections across any book
 */
import { parseIsoDate } from '../core/dates.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import {
  assertListedPropertyType,
  assertSupportedMacrsClass,
  classifyShortTermRentalAsset,
  isShortTermRentalAsset,
  STR_COMPLIANCE_NOTE,
} from './asset-validation.ts';
import { computeGaapYear } from './book-gaap.ts';
import { computeTaxBookYear } from './book-tax.ts';
import {
  buildDeMinimisElectionStatement,
  collectDeMinimisAssetIds,
} from './de-minimis.ts';
import { evaluateMidQuarterTest, resolveEffectiveConvention } from './mid-quarter.ts';
import { allocateSection179ForYear, type Sec179Allocation } from './sec179.ts';
import { assertTy2025AcquisitionDates, collectTy2025AcquisitionDateWarnings } from './ty2025-bonus-guard.ts';
import type {
  AssetRecord,
  AssetYearDepreciation,
  BookType,
  DepreciationRunOptions,
  DepreciationWarning,
  PortfolioDepreciationResult,
} from './types.ts';

export { sumSec179ElectedCostCents, sumSec179EligibleCostCents } from './sec179.ts';

interface NormalizedRun {
  readonly assets: readonly AssetRecord[];
  readonly deMinimisIds: ReadonlySet<string>;
}

/** Run depreciation for all assets in the portfolio for a single tax year and book. */
export function runPortfolioDepreciation(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
): PortfolioDepreciationResult {
  const regime: TaxRegime = options.regime ?? 'obbba';
  const normalized = normalizeRunAssets(assets, options);
  assertPortfolioMacrsClasses(normalized.assets);
  assertTy2025AcquisitionDates(normalized.assets, options);
  const sec179 = allocateSection179ForYear(normalized.assets, options, regime, normalized.deMinimisIds);
  const mqOpts = { deMinimisAssetIds: normalized.deMinimisIds };
  const mqByYear = computeMidQuarterMap(normalized.assets, sec179.allowedByAsset, mqOpts);
  const mqTest = evaluateMidQuarterTest(normalized.assets, options.taxYear, sec179.allowedByAsset, mqOpts);

  const rows: AssetYearDepreciation[] = [];
  for (const asset of normalized.assets) {
    const row = computeRowForAsset(asset, { options, regime, mqByYear, sec179, deMinimisIds: normalized.deMinimisIds });
    if (row !== null) rows.push(row);
  }

  return summarizePortfolio({
    options,
    mqTest,
    sec179,
    rows,
    warnings: collectRunWarnings(normalized.assets, options, regime),
    complianceNotes: collectComplianceNotes(normalized.assets),
  });
}

/** Compute a multi-year depreciation projection (default 5 years). */
export function projectPortfolioDepreciation(
  assets: readonly AssetRecord[],
  startYear: number,
  years = 5,
  book: BookType = 'federal-tax',
): readonly PortfolioDepreciationResult[] {
  const regime: TaxRegime = 'obbba';
  const results: PortfolioDepreciationResult[] = [];
  let carryforward = 0n;
  for (let i = 0; i < years; i += 1) {
    const res = runPortfolioDepreciation(assets, {
      taxYear: startYear + i,
      book,
      regime,
      priorSec179CarryforwardCents: carryforward,
    });
    carryforward = res.sec179CarryforwardOutCents;
    results.push(res);
  }
  return results;
}

interface RowComputeCtx {
  readonly options: DepreciationRunOptions;
  readonly regime: TaxRegime;
  readonly mqByYear: ReadonlyMap<number, boolean>;
  readonly sec179: Sec179Allocation;
  readonly deMinimisIds: ReadonlySet<string>;
}

function normalizeRunAssets(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
): NormalizedRun {
  const classified = assets.map((asset) => applyClassBonusOptOut(classifyShortTermRentalAsset(asset), options));
  return { assets: classified, deMinimisIds: collectDeMinimisAssetIds(classified, options) };
}

function applyClassBonusOptOut(asset: AssetRecord, options: DepreciationRunOptions): AssetRecord {
  const classes = options.bonusOptOutPropertyClasses;
  if (classes === undefined || !classes.includes(asset.propertyClass)) return asset;
  return { ...asset, bonusOptOut: true };
}

function assertPortfolioMacrsClasses(assets: readonly AssetRecord[]): void {
  for (const asset of assets) {
    assertSupportedMacrsClass(asset.propertyClass, asset.id);
    assertListedPropertyType(asset.listedProperty, asset.id);
  }
}

function computeRowForAsset(asset: AssetRecord, ctx: RowComputeCtx): AssetYearDepreciation | null {
  const { options, regime, mqByYear, sec179, deMinimisIds } = ctx;
  if (options.book === 'gaap') {
    return computeGaapYear(asset, options.taxYear);
  }
  const placedYear = parseIsoDate(asset.placedInServiceDate).year;
  const convention = resolveEffectiveConvention(asset, mqByYear);
  const allowed179 = placedYear === options.taxYear
    ? (sec179.allowedByAsset.get(asset.id) ?? 0n)
    : asset.sec179RequestedCents;
  const cf179 = placedYear === options.taxYear
    ? (sec179.carryforwardByAsset.get(asset.id) ?? 0n)
    : 0n;

  return computeTaxBookYear({
    asset,
    targetYear: options.taxYear,
    book: options.book,
    convention,
    sec179AllowedCents: allowed179,
    sec179CarryforwardCents: cf179,
    regime,
    deMinimisExpensed: deMinimisIds.has(asset.id),
  });
}

function computeMidQuarterMap(
  assets: readonly AssetRecord[],
  sec179AllowedCurrentYear: ReadonlyMap<string, bigint>,
  mqOpts: { readonly deMinimisAssetIds: ReadonlySet<string> },
): ReadonlyMap<number, boolean> {
  const years = new Set<number>();
  for (const a of assets) {
    years.add(parseIsoDate(a.placedInServiceDate).year);
  }
  const map = new Map<number, boolean>();
  for (const yr of years) {
    const test = evaluateMidQuarterTest(assets, yr, sec179AllowedCurrentYear, mqOpts);
    map.set(yr, test.midQuarterTriggered);
  }
  return map;
}

function collectRunWarnings(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
  regime: TaxRegime,
): readonly DepreciationWarning[] {
  const warnings = [...collectTy2025AcquisitionDateWarnings(assets, options.taxYear, regime)];
  for (const asset of assets) {
    if (!isShortTermRentalAsset(asset)) continue;
    warnings.push({
      code: 'SHORT_TERM_RENTAL_39_YEAR',
      assetId: asset.id,
      message: STR_COMPLIANCE_NOTE,
    });
  }
  return warnings;
}

function collectComplianceNotes(assets: readonly AssetRecord[]): readonly string[] {
  return assets.some((asset) => isShortTermRentalAsset(asset)) ? [STR_COMPLIANCE_NOTE] : [];
}

interface PortfolioSummaryInput {
  readonly options: DepreciationRunOptions;
  readonly mqTest: ReturnType<typeof evaluateMidQuarterTest>;
  readonly sec179: Sec179Allocation;
  readonly rows: readonly AssetYearDepreciation[];
  readonly warnings: PortfolioDepreciationResult['warnings'];
  readonly complianceNotes: readonly string[];
}

function summarizePortfolio(s: PortfolioSummaryInput): PortfolioDepreciationResult {
  let total179 = 0n;
  let totalBonus = 0n;
  let totalReg = 0n;
  let totalDepr = 0n;
  let totalDeMinimis = 0n;
  for (const r of s.rows) {
    total179 += r.sec179AllowedCents;
    totalBonus += r.bonusDepreciationCents;
    totalReg += r.regularDepreciationCents;
    totalDepr += r.totalCurrentDepreciationCents;
    totalDeMinimis += r.deMinimisExpenseCents;
  }
  const statement = buildDeMinimisElectionStatement(s.options.taxYear, s.options);
  return {
    taxYear: s.options.taxYear,
    book: s.options.book,
    midQuarterTest: s.mqTest,
    sec179DollarLimitCents: s.sec179.dollarLimitCents,
    sec179PhaseoutReductionCents: s.sec179.phaseoutReductionCents,
    sec179TotalAllowedCents: total179,
    sec179CarryforwardOutCents: s.sec179.totalCarryforwardOutCents,
    totalBonusCents: totalBonus,
    totalRegularDepreciationCents: totalReg,
    totalDepreciationCents: totalDepr,
    rows: s.rows,
    warnings: s.warnings,
    complianceNotes: s.complianceNotes,
    totalDeMinimisExpenseCents: totalDeMinimis,
    ...(statement !== undefined ? { deMinimisElectionStatement: statement } : {}),
    ...(s.options.clientId !== undefined ? { clientId: s.options.clientId } : {}),
    ...(s.options.engagementId !== undefined ? { engagementId: s.options.engagementId } : {}),
  };
}
