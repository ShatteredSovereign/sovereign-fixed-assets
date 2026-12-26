/**
 * Portfolio-level multi-book depreciation runner:
 * - Evaluates the automatic 40% Mid-Quarter test per acquisition year
 * - Allocates Section 179 dollar caps, phase-out reductions, SUV caps, and taxable-income carryforwards
 * - Generates 5-year depreciation projections across any book
 */
import { parseIsoDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulBps } from '../core/money.ts';
import { getAnnualTaxLimits, type TaxRegime } from '../tax-tables/statutory-limits.ts';
import { assertSupportedMacrsClass } from './asset-validation.ts';
import { computeGaapYear } from './book-gaap.ts';
import { computeTaxBookYear } from './book-tax.ts';
import { evaluateMidQuarterTest, isRealPropertyClass, resolveEffectiveConvention } from './mid-quarter.ts';
import { assertTy2025AcquisitionDates, collectTy2025AcquisitionDateWarnings } from './ty2025-bonus-guard.ts';
import type {
  AssetRecord,
  AssetYearDepreciation,
  BookType,
  DepreciationRunOptions,
  PortfolioDepreciationResult,
} from './types.ts';

const HALF_USE_BPS = 5_000n;

interface Sec179Allocation {
  readonly dollarLimitCents: bigint;
  readonly phaseoutReductionCents: bigint;
  readonly allowedByAsset: ReadonlyMap<string, bigint>;
  readonly carryforwardByAsset: ReadonlyMap<string, bigint>;
  readonly totalCarryforwardOutCents: bigint;
}

/** Run depreciation for all assets in the portfolio for a single tax year and book. */
export function runPortfolioDepreciation(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
): PortfolioDepreciationResult {
  const regime: TaxRegime = options.regime ?? 'obbba';
  assertPortfolioMacrsClasses(assets);
  assertTy2025AcquisitionDates(assets, options);
  const sec179 = allocateSection179ForYear(assets, options, regime);
  const mqByYear = computeMidQuarterMap(assets, sec179.allowedByAsset);
  const mqTest = evaluateMidQuarterTest(assets, options.taxYear, sec179.allowedByAsset);

  const rows: AssetYearDepreciation[] = [];
  for (const asset of assets) {
    const row = computeRowForAsset(asset, { options, regime, mqByYear, sec179 });
    if (row !== null) rows.push(row);
  }

  return summarizePortfolio({
    options,
    mqTest,
    sec179,
    rows,
    warnings: collectTy2025AcquisitionDateWarnings(assets, options.taxYear, regime),
  });
}

/** Compute a multi-year depreciation projection (default 5 years). */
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
}

function assertPortfolioMacrsClasses(assets: readonly AssetRecord[]): void {
  for (const asset of assets) {
    assertSupportedMacrsClass(asset.propertyClass, asset.id);
  }
}

function computeRowForAsset(asset: AssetRecord, ctx: RowComputeCtx): AssetYearDepreciation | null {
  const { options, regime, mqByYear, sec179 } = ctx;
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
  });
}

function computeMidQuarterMap(
  assets: readonly AssetRecord[],
  sec179AllowedCurrentYear: ReadonlyMap<string, bigint>,
): ReadonlyMap<number, boolean> {
  const years = new Set<number>();
  for (const a of assets) {
    years.add(parseIsoDate(a.placedInServiceDate).year);
  }
  const map = new Map<number, boolean>();
  for (const yr of years) {
    const test = evaluateMidQuarterTest(assets, yr, sec179AllowedCurrentYear);
    map.set(yr, test.midQuarterTriggered);
  }
  return map;
}

function allocateSection179ForYear(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
  regime: TaxRegime,
): Sec179Allocation {
  const limits = getAnnualTaxLimits(options.taxYear, regime);
  const totalEligibleCost = sumSec179EligibleCostCents(assets, options.taxYear);
  const phaseoutReduction = clampNonNegative(totalEligibleCost - limits.sec179PhaseoutStartCents);
  const effectiveDollarCap = clampNonNegative(limits.sec179MaxCents - phaseoutReduction);
  const incomeCap = options.taxableIncomeLimitCents ?? effectiveDollarCap;
  const priorCf = options.priorSec179CarryforwardCents ?? 0n;

  const allowedByAsset = new Map<string, bigint>();
  const carryforwardByAsset = new Map<string, bigint>();
  let remainingDollarCap = effectiveDollarCap;
  let remainingIncomeCap = clampNonNegative(incomeCap - priorCf);
  let totalCarryforward = clampNonNegative(priorCf - incomeCap);

  for (const asset of assets) {
    if (!isSec179EligibleInYear(asset, options.taxYear)) continue;
    const cappedReq = capAssetSec179Request(asset, limits.sec179SuvCapCents);
    const afterDollar = minBig(cappedReq, remainingDollarCap);
    const allowed = minBig(afterDollar, remainingIncomeCap);
    const cf = clampNonNegative(afterDollar - allowed);
    allowedByAsset.set(asset.id, allowed);
    carryforwardByAsset.set(asset.id, cf);
    remainingDollarCap -= afterDollar;
    remainingIncomeCap -= allowed;
    totalCarryforward += cf;
  }

  return {
    dollarLimitCents: effectiveDollarCap,
    phaseoutReductionCents: phaseoutReduction,
    allowedByAsset,
    carryforwardByAsset,
    totalCarryforwardOutCents: totalCarryforward,
  };
}

/** Form 4562 Line 2: business-use cost of §179-eligible property placed in service this year. */
export function sumSec179EligibleCostCents(assets: readonly AssetRecord[], taxYear: number): bigint {
  let sum = 0n;
  for (const a of assets) {
    if (isSec179EligibleInYear(a, taxYear)) {
      sum += mulBps(a.costCents, a.businessUseBps);
    }
  }
  return sum;
}

/** Form 4562 Line 8: current-year §179 elected cost only (excludes prior-year carryover). */
export function sumSec179ElectedCostCents(
  assets: readonly AssetRecord[],
  taxYear: number,
  suvCapCents: bigint,
): bigint {
  let sum = 0n;
  for (const a of assets) {
    if (isSec179EligibleInYear(a, taxYear)) sum += capAssetSec179Request(a, suvCapCents);
  }
  return sum;
}

function isSec179EligibleInYear(asset: AssetRecord, taxYear: number): boolean {
  if (isRealPropertyClass(asset.propertyClass)) return false;
  if (parseIsoDate(asset.placedInServiceDate).year !== taxYear) return false;
  return asset.businessUseBps > HALF_USE_BPS;
}

function capAssetSec179Request(asset: AssetRecord, suvCapCents: bigint): bigint {
  const bizBasis = mulBps(asset.costCents, asset.businessUseBps);
  let req = minBig(asset.sec179RequestedCents, bizBasis);
  if (asset.listedProperty === 'heavy-suv') {
    req = minBig(req, mulBps(suvCapCents, asset.businessUseBps));
  }
  return req;
}

interface PortfolioSummaryInput {
  readonly options: DepreciationRunOptions;
  readonly mqTest: ReturnType<typeof evaluateMidQuarterTest>;
  readonly sec179: Sec179Allocation;
  readonly rows: readonly AssetYearDepreciation[];
  readonly warnings: PortfolioDepreciationResult['warnings'];
}

function summarizePortfolio(s: PortfolioSummaryInput): PortfolioDepreciationResult {
  let total179 = 0n;
  let totalBonus = 0n;
  let totalReg = 0n;
  let totalDepr = 0n;
  for (const r of s.rows) {
    total179 += r.sec179AllowedCents;
    totalBonus += r.bonusDepreciationCents;
    totalReg += r.regularDepreciationCents;
    totalDepr += r.totalCurrentDepreciationCents;
  }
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
    ...(s.options.clientId !== undefined ? { clientId: s.options.clientId } : {}),
    ...(s.options.engagementId !== undefined ? { engagementId: s.options.engagementId } : {}),
  };
}
