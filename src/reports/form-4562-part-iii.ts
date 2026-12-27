/**
 * IRS Form 4562 Part III (MACRS Depreciation) bucket builder.
 * De minimis safe-harbor items are excluded from depreciable totals.
 */
import { parseIsoDate } from '../core/dates.ts';
import { isPlacedAndFullyDisposedInYear } from '../engine/partial-disposal.ts';
import type { AssetRecord, AssetYearDepreciation, PropertyClass } from '../engine/types.ts';
/** Form 4562 Part III Section B line entry (Lines 19a-19i). */
export interface Form4562MacrsLine {
  readonly line: string;
  readonly propertyClass: PropertyClass;
  readonly basisCents: bigint;
  readonly convention: string;
  readonly depreciationCents: bigint;
}

/** Form 4562 Part III totals. */
export interface Form4562PartIII {
  readonly line17PriorYearMacrsCents: bigint;
  readonly sectionB: readonly Form4562MacrsLine[];
  readonly sectionCAdsTotalCents: bigint;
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

interface PartIIIAcc {
  priorYearMacrs: bigint;
  adsCurrent: bigint;
  readonly gdsBuckets: Map<PropertyClass, { basis: bigint; depr: bigint; conv: string }>;
  readonly deMinimisIds: ReadonlySet<string>;
}

/** Build Form 4562 Part III from current-year federal-tax depreciation rows. */
export function buildForm4562PartIII(
  rows: readonly AssetYearDepreciation[],
  assetMap: ReadonlyMap<string, AssetRecord>,
  taxYear: number,
  deMinimisIds: ReadonlySet<string>,
): Form4562PartIII {
  const acc: PartIIIAcc = { priorYearMacrs: 0n, adsCurrent: 0n, gdsBuckets: new Map(), deMinimisIds };
  for (const r of rows) {
    const a = assetMap.get(r.assetId);
    if (a !== undefined && a.listedProperty === 'none') classifyPartIIIRow(r, a, taxYear, acc);
  }
  return {
    line17PriorYearMacrsCents: acc.priorYearMacrs,
    sectionB: collectSectionB(acc.gdsBuckets),
    sectionCAdsTotalCents: acc.adsCurrent,
  };
}

function classifyPartIIIRow(
  r: AssetYearDepreciation,
  a: AssetRecord,
  taxYear: number,
  acc: PartIIIAcc,
): void {
  if (acc.deMinimisIds.has(a.id)) return;
  if (isPlacedAndFullyDisposedInYear(a, taxYear)) return;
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

function collectSectionB(
  buckets: ReadonlyMap<PropertyClass, { basis: bigint; depr: bigint; conv: string }>,
): Form4562MacrsLine[] {
  const sectionB: Form4562MacrsLine[] = [];
  for (const [cls, line] of GDS_LINE_BY_CLASS.entries()) {
    const b = buckets.get(cls);
    if (b !== undefined) {
      sectionB.push({ line, propertyClass: cls, basisCents: b.basis, convention: b.conv, depreciationCents: b.depr });
    }
  }
  return sectionB;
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
