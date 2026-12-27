/**
 * Automatic IRS 40% Mid-Quarter Convention Test (IRC §168(d)(3), Reg. §1.168(d)-1(b)(4)).
 * Excludes 27.5-year residential and 39-year nonresidential real property, amounts expensed
 * under §179, property placed in service and disposed in the same tax year, and property
 * expensed under the Treas. Reg. §1.263(a)-1(f) de minimis safe harbor.
 * CPA REVIEW ITEM: confirm the 40% statutory threshold and exclusion rules before taxpayer filing.
 */
import { parseIsoDate, quarterOfDate } from '../core/dates.ts';
import { BPS_ONE_HUNDRED, clampNonNegative, mulBps, mulDivHalfUp } from '../core/money.ts';
import type { AssetRecord, Convention, MidQuarterTestResult, PropertyClass } from './types.ts';

const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;

/** Optional MQ-test inputs that do not live on the asset record. */
export interface MidQuarterTestOptions {
  readonly deMinimisAssetIds?: ReadonlySet<string>;
}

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
  options?: MidQuarterTestOptions,
): MidQuarterTestResult {
  const totals = accumulateMqTotals(assets, taxYear, sec179AllowedByAsset, options);
  const q4PercentageBps =
    totals.totalBasis === 0n ? 0n : mulDivHalfUp(totals.q4Basis, BPS_ONE_HUNDRED, totals.totalBasis);
  const midQuarterTriggered = totals.totalBasis > 0n && totals.q4Basis * 5n > totals.totalBasis * 2n;
  return {
    taxYear,
    totalPersonalPropertyBasisCents: totals.totalBasis,
    q4PersonalPropertyBasisCents: totals.q4Basis,
    q4PercentageBps,
    midQuarterTriggered,
    conventionApplied: midQuarterTriggered ? 'MQ' : 'HY',
    excludedItemsCount: totals.excludedItemsCount,
  };
}

interface MqTotals {
  totalBasis: bigint;
  q4Basis: bigint;
  excludedItemsCount: number;
}

function accumulateMqTotals(
  assets: readonly AssetRecord[],
  taxYear: number,
  sec179AllowedByAsset: ReadonlyMap<string, bigint> | undefined,
  options: MidQuarterTestOptions | undefined,
): MqTotals {
  const totals: MqTotals = { totalBasis: 0n, q4Basis: 0n, excludedItemsCount: 0 };
  for (const asset of assets) {
    addMqAsset(totals, asset, classifyMqAsset(asset, taxYear, sec179AllowedByAsset, options));
  }
  return totals;
}

function addMqAsset(totals: MqTotals, asset: AssetRecord, classified: MqAssetClass): void {
  if (classified.excluded) totals.excludedItemsCount += 1;
  totals.totalBasis += classified.testBasis;
  if (isQ4PersonalBasis(asset, classified.testBasis)) totals.q4Basis += classified.testBasis;
}

function isQ4PersonalBasis(asset: AssetRecord, testBasis: bigint): boolean {
  return testBasis > 0n && quarterOfDate(asset.placedInServiceDate) === 4;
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

interface MqAssetClass {
  readonly testBasis: bigint;
  readonly excluded: boolean;
}

function classifyMqAsset(
  asset: AssetRecord,
  taxYear: number,
  sec179AllowedByAsset: ReadonlyMap<string, bigint> | undefined,
  options: MidQuarterTestOptions | undefined,
): MqAssetClass {
  if (parseIsoDate(asset.placedInServiceDate).year !== taxYear) {
    return { testBasis: 0n, excluded: false };
  }
  if (isMqExcludedCurrentYearAsset(asset, taxYear, options)) {
    return { testBasis: 0n, excluded: true };
  }
  const bizBasis = mulBps(asset.costCents, asset.businessUseBps);
  return {
    testBasis: clampNonNegative(bizBasis - (sec179AllowedByAsset?.get(asset.id) ?? 0n)),
    excluded: false,
  };
}

function isMqExcludedCurrentYearAsset(
  asset: AssetRecord,
  taxYear: number,
  options: MidQuarterTestOptions | undefined,
): boolean {
  if (isRealPropertyClass(asset.propertyClass)) return true;
  if (disposedInSameTaxYear(asset, taxYear)) return true;
  return options?.deMinimisAssetIds?.has(asset.id) === true;
}

/** Treas. Reg. §1.168(d)-1(b)(3): property placed in service and disposed in the same tax year is excluded. */
function disposedInSameTaxYear(asset: AssetRecord, taxYear: number): boolean {
  if (asset.disposal === undefined) return false;
  return parseIsoDate(asset.disposal.disposedDate).year === taxYear;
}
