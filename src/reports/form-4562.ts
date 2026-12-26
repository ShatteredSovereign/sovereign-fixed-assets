/**
 * IRS Form 4562 (Depreciation and Amortization) line-by-line workpaper generator.
 * Deterministic tie-out from PortfolioDepreciationResult (federal-tax book).
 */
import { parseIsoDate } from '../core/dates.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetRecord, AssetYearDepreciation, PropertyClass } from '../engine/types.ts';
import { getAnnualTaxLimits, type TaxRegime } from '../tax-tables/statutory-limits.ts';

/** Form 4562 Part III Section B line entry (Lines 19a-19i). */
export interface Form4562MacrsLine {
  readonly line: string;
  readonly propertyClass: PropertyClass;
  readonly basisCents: bigint;
  readonly convention: string;
  readonly depreciationCents: bigint;
}

/** Form 4562 Part V Listed Property row. */
export interface Form4562ListedRow {
  readonly assetId: string;
  readonly assetName: string;
  readonly placedInServiceDate: string;
  readonly businessUseBps: bigint;
  readonly costCents: bigint;
  readonly basisForDeprCents: bigint;
  readonly method: string;
  readonly depreciationCents: bigint;
  readonly sec179Cents: bigint;
}

/** Complete IRS Form 4562 line-by-line workpaper. */
export interface Form4562Workpaper {
  readonly form: 'IRS Form 4562';
  readonly taxYear: number;
  readonly midQuarterTriggered: boolean;
  readonly partI: {
    readonly line1MaxAmountCents: bigint;
    readonly line2TotalCostSec179Cents: bigint;
    readonly line3ThresholdCostCents: bigint;
    readonly line4ReductionCents: bigint;
    readonly line5DollarLimitationCents: bigint;
    readonly line8TotalElectedCents: bigint;
    readonly line10CarryoverFromPriorYearCents: bigint;
    readonly line12Sec179ExpenseDeductionCents: bigint;
    readonly line13CarryoverToNextYearCents: bigint;
  };
  readonly partII: {
    readonly line14SpecialAllowanceBonusCents: bigint;
  };
  readonly partIII: {
    readonly line17PriorYearMacrsCents: bigint;
    readonly sectionB: readonly Form4562MacrsLine[];
    readonly sectionCAdsTotalCents: bigint;
  };
  readonly partIV: {
    readonly line21ListedPropertyCents: bigint;
    readonly line22TotalDeductionCents: bigint;
  };
  readonly partV: {
    readonly listedAssets: readonly Form4562ListedRow[];
    readonly line26TotalMoreThan50PctCents: bigint;
    readonly line27Total50PctOrLessCents: bigint;
    readonly line28TotalListedDepreciationCents: bigint;
    readonly line29TotalListedSec179Cents: bigint;
  };
}

const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;
const HALF_USE_BPS = 5_000n;
const GDS_LINE_BY_CLASS: ReadonlyMap<PropertyClass, string> = new Map([
  [3, '19a'],
  [5, '19b'],
  [7, '19c'],
  [10, '19d'],
  [15, '19e'],
  [20, '19f'],
  [RESIDENTIAL_CLASS, '19h'],
  [NONRESIDENTIAL_CLASS, '19i'],
]);

/** Generate a complete IRS Form 4562 workpaper for a given tax year. */
export function generateForm4562(
  assets: readonly AssetRecord[],
  taxYear: number,
  options?: {
    readonly regime?: TaxRegime;
    readonly taxableIncomeLimitCents?: bigint;
    readonly priorSec179CarryforwardCents?: bigint;
  },
): Form4562Workpaper {
  const regime = options?.regime ?? 'obbba';
  const limits = getAnnualTaxLimits(taxYear, regime);
  const run = runPortfolioDepreciation(assets, buildForm4562RunOptions(taxYear, regime, options));

  const assetMap = new Map<string, AssetRecord>(assets.map((a) => [a.id, a]));
  const partV = buildPartV(run.rows, assetMap);
  const partIII = buildPartIII(run.rows, assetMap, taxYear);
  const nonListedBonus = sumNonListedBonus(run.rows, assetMap);
  const totalSec179Cost = sumCurrentYear179Cost(assets, taxYear);

  return {
    form: 'IRS Form 4562',
    taxYear,
    midQuarterTriggered: run.midQuarterTest.midQuarterTriggered,
    partI: {
      line1MaxAmountCents: limits.sec179MaxCents,
      line2TotalCostSec179Cents: totalSec179Cost,
      line3ThresholdCostCents: limits.sec179PhaseoutStartCents,
      line4ReductionCents: run.sec179PhaseoutReductionCents,
      line5DollarLimitationCents: run.sec179DollarLimitCents,
      line8TotalElectedCents: run.sec179TotalAllowedCents + run.sec179CarryforwardOutCents,
      line10CarryoverFromPriorYearCents: options?.priorSec179CarryforwardCents ?? 0n,
      line12Sec179ExpenseDeductionCents: run.sec179TotalAllowedCents,
      line13CarryoverToNextYearCents: run.sec179CarryforwardOutCents,
    },
    partII: { line14SpecialAllowanceBonusCents: nonListedBonus },
    partIII,
    partIV: {
      line21ListedPropertyCents: partV.line28TotalListedDepreciationCents,
      line22TotalDeductionCents: run.totalDepreciationCents,
    },
    partV,
  };
}

function sumCurrentYear179Cost(assets: readonly AssetRecord[], taxYear: number): bigint {
  let sum = 0n;
  for (const a of assets) {
    if (parseIsoDate(a.placedInServiceDate).year === taxYear && a.propertyClass !== RESIDENTIAL_CLASS && a.propertyClass !== NONRESIDENTIAL_CLASS) {
      sum += a.costCents;
    }
  }
  return sum;
}

function sumNonListedBonus(
  rows: readonly AssetYearDepreciation[],
  assetMap: ReadonlyMap<string, AssetRecord>,
): bigint {
  let sum = 0n;
  for (const r of rows) {
    const a = assetMap.get(r.assetId);
    if (a?.listedProperty === 'none') sum += r.bonusDepreciationCents;
  }
  return sum;
}

interface PartIIIAcc {
  priorYearMacrs: bigint;
  adsCurrent: bigint;
  readonly gdsBuckets: Map<PropertyClass, { basis: bigint; depr: bigint; conv: string }>;
}

function classifyPartIIIRow(
  r: AssetYearDepreciation,
  a: AssetRecord,
  taxYear: number,
  acc: PartIIIAcc,
): void {
  if (parseIsoDate(a.placedInServiceDate).year < taxYear) {
    acc.priorYearMacrs += r.regularDepreciationCents;
    return;
  }
  if (r.method === 'macrs-ads') {
    acc.adsCurrent += r.regularDepreciationCents;
    return;
  }
  accumulateGdsBucket(acc.gdsBuckets, r);
}

function buildPartIII(
  rows: readonly AssetYearDepreciation[],
  assetMap: ReadonlyMap<string, AssetRecord>,
  taxYear: number,
): Form4562Workpaper['partIII'] {
  const acc: PartIIIAcc = { priorYearMacrs: 0n, adsCurrent: 0n, gdsBuckets: new Map() };
  for (const r of rows) {
    const a = assetMap.get(r.assetId);
    if (a !== undefined && a.listedProperty === 'none') classifyPartIIIRow(r, a, taxYear, acc);
  }
  const sectionB: Form4562MacrsLine[] = [];
  for (const [cls, line] of GDS_LINE_BY_CLASS.entries()) {
    const b = acc.gdsBuckets.get(cls);
    if (b !== undefined) {
      sectionB.push({ line, propertyClass: cls, basisCents: b.basis, convention: b.conv, depreciationCents: b.depr });
    }
  }
  return { line17PriorYearMacrsCents: acc.priorYearMacrs, sectionB, sectionCAdsTotalCents: acc.adsCurrent };
}

function accumulateGdsBucket(
  buckets: Map<PropertyClass, { basis: bigint; depr: bigint; conv: string }>,
  r: AssetYearDepreciation,
): void {
  const prev = buckets.get(r.propertyClass);
  const regularBasis = r.businessBasisCents - r.sec179AllowedCents - r.bonusDepreciationCents;
  if (prev === undefined) {
    buckets.set(r.propertyClass, { basis: regularBasis, depr: r.regularDepreciationCents, conv: r.convention });
  } else {
    prev.basis += regularBasis;
    prev.depr += r.regularDepreciationCents;
  }
}

function buildPartV(
  rows: readonly AssetYearDepreciation[],
  assetMap: ReadonlyMap<string, AssetRecord>,
): Form4562Workpaper['partV'] {
  const listedAssets: Form4562ListedRow[] = [];
  let moreThan50 = 0n;
  let fiftyOrLess = 0n;
  let listedSec179 = 0n;

  for (const r of rows) {
    const a = assetMap.get(r.assetId);
    if (a === undefined || a.listedProperty === 'none') continue;
    const deprExcl179 = r.bonusDepreciationCents + r.regularDepreciationCents;
    listedAssets.push({
      assetId: a.id,
      assetName: a.name,
      placedInServiceDate: a.placedInServiceDate,
      businessUseBps: a.businessUseBps,
      costCents: a.costCents,
      basisForDeprCents: r.businessBasisCents,
      method: r.method,
      depreciationCents: deprExcl179,
      sec179Cents: r.sec179AllowedCents,
    });
    if (a.businessUseBps > HALF_USE_BPS) moreThan50 += deprExcl179;
    else fiftyOrLess += deprExcl179;
    listedSec179 += r.sec179AllowedCents;
  }

  return {
    listedAssets,
    line26TotalMoreThan50PctCents: moreThan50,
    line27Total50PctOrLessCents: fiftyOrLess,
    line28TotalListedDepreciationCents: moreThan50 + fiftyOrLess,
    line29TotalListedSec179Cents: listedSec179,
  };
}

function buildForm4562RunOptions(
  taxYear: number,
  regime: TaxRegime,
  options?: { readonly taxableIncomeLimitCents?: bigint; readonly priorSec179CarryforwardCents?: bigint },
) {
  return {
    taxYear,
    book: 'federal-tax' as const,
    regime,
    ...(options?.taxableIncomeLimitCents !== undefined ? { taxableIncomeLimitCents: options.taxableIncomeLimitCents } : {}),
    ...(options?.priorSec179CarryforwardCents !== undefined ? { priorSec179CarryforwardCents: options.priorSec179CarryforwardCents } : {}),
  };
}
