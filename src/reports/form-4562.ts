/**
 * IRS Form 4562 (Depreciation and Amortization) line-by-line workpaper generator.
 * Deterministic tie-out from PortfolioDepreciationResult (federal-tax book).
 */
import { parseIsoDate } from '../core/dates.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetRecord, AssetYearDepreciation, PropertyClass } from '../engine/types.ts';
import { getAnnualTaxLimits, type TaxRegime } from '../tax-tables/statutory-limits.ts';
import { buildForm4562PartI, type Form4562PartI } from './form-4562-part-i.ts';
import { buildForm4562PartV, type Form4562ListedRow } from './form-4562-part-v.ts';

export type { Form4562ListedRow };

/** Form 4562 Part III Section B line entry (Lines 19a-19i). */
export interface Form4562MacrsLine {
  readonly line: string;
  readonly propertyClass: PropertyClass;
  readonly basisCents: bigint;
  readonly convention: string;
  readonly depreciationCents: bigint;
}

/** Complete IRS Form 4562 line-by-line workpaper. */
export interface Form4562Workpaper {
  readonly form: 'IRS Form 4562';
  readonly taxYear: number;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly midQuarterTriggered: boolean;
  readonly partI: Form4562PartI;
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
  readonly partV: ReturnType<typeof buildForm4562PartV>;
}

const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;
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
    readonly clientId?: string;
    readonly engagementId?: string;
    readonly strictTy2025AcquisitionDate?: boolean;
  },
): Form4562Workpaper {
  const regime = options?.regime ?? 'obbba';
  const limits = getAnnualTaxLimits(taxYear, regime);
  const run = runPortfolioDepreciation(assets, buildForm4562RunOptions(taxYear, regime, options));

  const assetMap = new Map<string, AssetRecord>(assets.map((a) => [a.id, a]));
  const partV = buildForm4562PartV(run.rows, assetMap);
  const partIII = buildPartIII(run.rows, assetMap, taxYear);
  const nonListedBonus = sumNonListedBonus(run.rows, assetMap);
  const partI = buildForm4562PartI(assets, taxYear, limits, options);
  const partII = { line14SpecialAllowanceBonusCents: nonListedBonus };
  const line21 = partV.line28TotalListedDepreciationCents;

  return {
    form: 'IRS Form 4562',
    taxYear,
    ...(options?.clientId !== undefined ? { clientId: options.clientId } : {}),
    ...(options?.engagementId !== undefined ? { engagementId: options.engagementId } : {}),
    midQuarterTriggered: run.midQuarterTest.midQuarterTriggered,
    partI,
    partII,
    partIII,
    partIV: {
      line21ListedPropertyCents: line21,
      line22TotalDeductionCents: crossFootLine22(partI, partII, partIII, line21),
    },
    partV,
  };
}

function crossFootLine22(
  partI: Form4562PartI,
  partII: Form4562Workpaper['partII'],
  partIII: Form4562Workpaper['partIII'],
  line21: bigint,
): bigint {
  let sectionB = 0n;
  for (const line of partIII.sectionB) sectionB += line.depreciationCents;
  return partI.line12Sec179ExpenseDeductionCents
    + partII.line14SpecialAllowanceBonusCents
    + partIII.line17PriorYearMacrsCents
    + sectionB
    + partIII.sectionCAdsTotalCents
    + line21;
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

function buildForm4562RunOptions(
  taxYear: number,
  regime: TaxRegime,
  options?: {
    readonly taxableIncomeLimitCents?: bigint;
    readonly priorSec179CarryforwardCents?: bigint;
    readonly clientId?: string;
    readonly engagementId?: string;
    readonly strictTy2025AcquisitionDate?: boolean;
  },
) {
  return {
    taxYear,
    book: 'federal-tax' as const,
    regime,
    ...copyRunOption(options, 'taxableIncomeLimitCents'),
    ...copyRunOption(options, 'priorSec179CarryforwardCents'),
    ...copyRunOption(options, 'clientId'),
    ...copyRunOption(options, 'engagementId'),
    ...copyRunOption(options, 'strictTy2025AcquisitionDate'),
  };
}

function copyRunOption<K extends 'taxableIncomeLimitCents' | 'priorSec179CarryforwardCents' | 'clientId' | 'engagementId' | 'strictTy2025AcquisitionDate'>(
  options: {
    readonly taxableIncomeLimitCents?: bigint;
    readonly priorSec179CarryforwardCents?: bigint;
    readonly clientId?: string;
    readonly engagementId?: string;
    readonly strictTy2025AcquisitionDate?: boolean;
  } | undefined,
  key: K,
): Partial<Record<K, NonNullable<NonNullable<typeof options>[K]>>> {
  if (options === undefined) return {};
  const value = options[key];
  if (value === undefined) return {};
  return { [key]: value } as Partial<Record<K, NonNullable<NonNullable<typeof options>[K]>>>;
}
