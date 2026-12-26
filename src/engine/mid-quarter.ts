/**
 * Automatic IRS 40% Mid-Quarter Convention Test (IRC §168(d)(3), Reg. §1.168(d)-1(b)(4)).
 * Excludes 27.5-year residential and 39-year nonresidential real property and amounts expensed under §179.
 * CPA REVIEW ITEM: confirm the 40% statutory threshold and exclusion rules before taxpayer filing.
 */
import { parseIsoDate, quarterOfDate } from '../core/dates.ts';
import { BPS_ONE_HUNDRED, clampNonNegative, mulBps, mulDivHalfUp } from '../core/money.ts';
import type { AssetRecord, Convention, MidQuarterTestResult, PropertyClass } from './types.ts';

const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;

/** True for 27.5-year residential or 39-year nonresidential real property. */
export function isRealPropertyClass(propertyClass: PropertyClass): boolean {
  return propertyClass === RESIDENTIAL_CLASS || propertyClass === NONRESIDENTIAL_CLASS;
}

/**
 * Evaluate the IRS 40% Mid-Quarter test for all personal property placed in service during taxYear.
 * Trigger is the exact statutory comparison `q4Basis / totalBasis > 40%` via BigInt cross-multiplication
 * (`q4Basis * 5 > totalBasis * 2`). 40.0000% stays Half-Year; any excess, including one cent, triggers MQ.
 * CPA REVIEW ITEM: IRC §168(d)(3) / Treas. Reg. §1.168(d)-1.
 */
export function evaluateMidQuarterTest(
  assets: readonly AssetRecord[],
  taxYear: number,
  sec179AllowedByAsset?: ReadonlyMap<string, bigint>,
): MidQuarterTestResult {
  let totalBasis = 0n;
  let q4Basis = 0n;

  for (const asset of assets) {
    const testBasis = eligiblePersonalBasisInYear(asset, taxYear, sec179AllowedByAsset);
    totalBasis += testBasis;
    if (testBasis > 0n && quarterOfDate(asset.placedInServiceDate) === 4) q4Basis += testBasis;
  }

  const q4PercentageBps =
    totalBasis === 0n ? 0n : mulDivHalfUp(q4Basis, BPS_ONE_HUNDRED, totalBasis);
  return {
    taxYear,
    totalPersonalPropertyBasisCents: totalBasis,
    q4PersonalPropertyBasisCents: q4Basis,
    q4PercentageBps,
    midQuarterTriggered: totalBasis > 0n && q4Basis * 5n > totalBasis * 2n,
  };
}

/** Resolve the effective IRS MACRS convention for an asset in its acquisition year. */
export function resolveEffectiveConvention(
  asset: AssetRecord,
  mqTriggeredByYear: ReadonlyMap<number, boolean>,
): Convention {
  if (isRealPropertyClass(asset.propertyClass)) return 'MM';
  if (asset.conventionOverride !== undefined) return asset.conventionOverride;
  const placedYear = parseIsoDate(asset.placedInServiceDate).year;
  return mqTriggeredByYear.get(placedYear) === true ? 'MQ' : 'HY';
}

function eligiblePersonalBasisInYear(
  asset: AssetRecord,
  taxYear: number,
  sec179AllowedByAsset?: ReadonlyMap<string, bigint>,
): bigint {
  if (isRealPropertyClass(asset.propertyClass)) return 0n;
  if (parseIsoDate(asset.placedInServiceDate).year !== taxYear) return 0n;
  if (disposedInSameTaxYear(asset, taxYear)) return 0n;
  const bizBasis = mulBps(asset.costCents, asset.businessUseBps);
  return clampNonNegative(bizBasis - (sec179AllowedByAsset?.get(asset.id) ?? 0n));
}

/** Treas. Reg. §1.168(d)-1(b)(3): property placed in service and disposed in the same tax year is excluded. */
function disposedInSameTaxYear(asset: AssetRecord, taxYear: number): boolean {
  if (asset.disposal === undefined) return false;
  return parseIsoDate(asset.disposal.disposedDate).year === taxYear;
}
