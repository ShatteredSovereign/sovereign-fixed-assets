/**
 * Tax Book Depreciation Engine: Federal Tax (MACRS GDS & ADS), AMT, and State books.
 * Enforces Section 179, Bonus Depreciation (§168(k)), Section 280F Luxury Auto caps,
 * <=50% business-use ADS fallback & recapture flagging, and disposal-year convention proration.
 */
import { monthOfDate, parseIsoDate, quarterOfDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulBps } from '../core/money.ts';
import { getAmt150DbRates, getMacrsAdsRates } from '../tax-tables/macrs-ads.ts';
import { getMacrsGdsPersonalRates, type PersonalPropertyClass } from '../tax-tables/macrs-gds.ts';
import { getMacrsNonresidential39Rates, getMacrsResidential275Rates } from '../tax-tables/macrs-real.ts';
import { getAnnualTaxLimitsForAsset, type AnnualTaxLimits, type TaxRegime } from '../tax-tables/statutory-limits.ts';
import { assertListedPropertyType, assertSupportedMacrsClass, resolvedAcquisitionDate } from './asset-validation.ts';
import { accumulateTaxThroughYear } from './book-tax-accum.ts';
import { isRealPropertyClass } from './mid-quarter.ts';
import type { AssetRecord, AssetYearDepreciation, BookType, Convention, DepreciationMethod } from './types.ts';

const HALF_USE_BPS = 5_000n;
const FULL_DISPOSAL_BPS = 10_000n;
const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;
const ADS_RESIDENTIAL_LIFE = 30;
const ADS_NONRESIDENTIAL_LIFE = 40;

/** Inputs for computing a single asset's tax/AMT/state book for a target year. */
export interface TaxBookYearInput {
  readonly asset: AssetRecord;
  readonly targetYear: number;
  readonly book: Exclude<BookType, 'gaap'>;
  readonly convention: Convention;
  readonly sec179AllowedCents: bigint;
  readonly sec179CarryforwardCents: bigint;
  readonly regime: TaxRegime;
  /** When true, expense the item under Treas. Reg. §1.263(a)-1(f) and skip MACRS. */
  readonly deMinimisExpensed?: boolean;
}

/** Compute one year's Federal Tax, AMT, or State depreciation row for an asset. */
export function computeTaxBookYear(input: TaxBookYearInput): AssetYearDepreciation | null {
  const { asset, targetYear, book, convention, regime } = input;
  assertSupportedMacrsClass(asset.propertyClass, asset.id);
  assertListedPropertyType(asset.listedProperty, asset.id);
  const placed = parseIsoDate(asset.placedInServiceDate);
  if (targetYear < placed.year) return null;
  const disposedYear = asset.disposal !== undefined ? parseIsoDate(asset.disposal.disposedDate).year : null;
  if (disposedYear !== null && targetYear > disposedYear && isFullTaxDisposal(asset)) return null;
  if (input.deMinimisExpensed === true) return buildDeMinimisRow(input, placed.year);

  const limits = getAnnualTaxLimitsForAsset(
    placed.year,
    regime,
    resolvedAcquisitionDate(asset),
    asset.placedInServiceDate,
  );
  const bizBasis = mulBps(asset.costCents, asset.businessUseBps);
  const lowBizUse = asset.listedProperty !== 'none' && asset.businessUseBps <= HALF_USE_BPS;
  const sec179 = resolveYear1Sec179(input, bizBasis, lowBizUse);
  const bonus = resolveYear1Bonus({ asset, book, after179Basis: bizBasis - sec179, limits, lowBizUse });
  const regularBasis = clampNonNegative(bizBasis - sec179 - bonus);
  const { method, rates } = selectRates(asset, book, convention, lowBizUse);

  const acc = accumulateTaxThroughYear({
    asset, placedYear: placed.year, targetYear, disposedYear, convention,
    bizBasis, regularBasis, sec179, bonus, rates, limits,
  });
  return buildTaxRow({
    input, placedYear: placed.year, method, bizBasis: acc.effectiveBizBasis, sec179, bonus,
    totalCurrent: acc.resultYearDepr, priorAccum: acc.priorAccum,
    capApplied: acc.capApplied, sec280fCapCents: acc.sec280fCapCents,
  });
}

function isFullTaxDisposal(asset: AssetRecord): boolean {
  return asset.disposal !== undefined && asset.disposal.disposedPortionBps >= FULL_DISPOSAL_BPS;
}

function resolveYear1Sec179(input: TaxBookYearInput, bizBasis: bigint, lowBizUse: boolean): bigint {
  if (lowBizUse || isRealPropertyClass(input.asset.propertyClass)) return 0n;
  if (input.book === 'state' && input.asset.state?.sec179Conformity === false) {
    const cap = input.asset.state.sec179CapCents ?? 0n;
    return minBig(input.sec179AllowedCents, minBig(cap, bizBasis));
  }
  return minBig(input.sec179AllowedCents, bizBasis);
}

interface BonusInput {
  readonly asset: AssetRecord;
  readonly book: Exclude<BookType, 'gaap'>;
  readonly after179Basis: bigint;
  readonly limits: AnnualTaxLimits;
  readonly lowBizUse: boolean;
}

function isBonusIneligible(b: BonusInput): boolean {
  if (b.asset.bonusOptOut || b.lowBizUse || b.asset.taxMethod === 'macrs-ads') return true;
  if (isRealPropertyClass(b.asset.propertyClass)) return true;
  return b.book === 'state' && b.asset.state?.bonusConformity === false;
}

function resolveYear1Bonus(b: BonusInput): bigint {
  if (b.after179Basis <= 0n || isBonusIneligible(b)) return 0n;
  return mulBps(b.after179Basis, b.limits.bonusRateBps);
}

function selectRates(
  asset: AssetRecord,
  book: Exclude<BookType, 'gaap'>,
  convention: Convention,
  lowBizUse: boolean,
): { method: DepreciationMethod; rates: readonly bigint[] } {
  const placedMonth = monthOfDate(asset.placedInServiceDate);
  if (asset.propertyClass === RESIDENTIAL_CLASS) {
    return asset.taxMethod === 'macrs-ads'
      ? { method: 'macrs-ads', rates: getMacrsAdsRates(asset.adsRecoveryYears ?? ADS_RESIDENTIAL_LIFE, 'MM', placedMonth) }
      : { method: 'macrs-gds', rates: getMacrsResidential275Rates(placedMonth) };
  }
  if (asset.propertyClass === NONRESIDENTIAL_CLASS) {
    return asset.taxMethod === 'macrs-ads'
      ? { method: 'macrs-ads', rates: getMacrsAdsRates(asset.adsRecoveryYears ?? ADS_NONRESIDENTIAL_LIFE, 'MM', placedMonth) }
      : { method: 'macrs-gds', rates: getMacrsNonresidential39Rates(placedMonth) };
  }
  return selectPersonalRates(asset, book, convention, lowBizUse);
}

function selectPersonalRates(
  asset: AssetRecord,
  book: Exclude<BookType, 'gaap'>,
  convention: Convention,
  lowBizUse: boolean,
): { method: DepreciationMethod; rates: readonly bigint[] } {
  const placedQuarter = quarterOfDate(asset.placedInServiceDate);
  const personalClass = asset.propertyClass as PersonalPropertyClass;
  if (asset.taxMethod === 'macrs-ads' || lowBizUse) {
    return { method: 'macrs-ads', rates: getMacrsAdsRates(asset.adsRecoveryYears ?? personalClass, convention, placedQuarter) };
  }
  if (book === 'amt') {
    return { method: 'macrs-gds', rates: getAmt150DbRates(asset.adsRecoveryYears ?? personalClass, convention, placedQuarter) };
  }
  const conv = convention === 'MQ' ? 'MQ' : 'HY';
  return { method: 'macrs-gds', rates: getMacrsGdsPersonalRates(personalClass, conv, placedQuarter) };
}

interface TaxRowBuildInput {
  readonly input: TaxBookYearInput;
  readonly placedYear: number;
  readonly method: DepreciationMethod;
  readonly bizBasis: bigint;
  readonly sec179: bigint;
  readonly bonus: bigint;
  readonly totalCurrent: bigint;
  readonly priorAccum: bigint;
  readonly capApplied: boolean;
  readonly sec280fCapCents: bigint;
}

function buildTaxRow(b: TaxRowBuildInput): AssetYearDepreciation {
  const { asset, targetYear, book, convention } = b.input;
  const isY1 = targetYear === b.placedYear;
  const y1Sec179 = isY1 ? minBig(b.sec179, b.totalCurrent) : 0n;
  const y1Bonus = isY1 ? minBig(b.bonus, clampNonNegative(b.totalCurrent - y1Sec179)) : 0n;
  const regular = clampNonNegative(b.totalCurrent - y1Sec179 - y1Bonus);
  const endingAccum = b.priorAccum + b.totalCurrent;
  const recaptureFlag =
    asset.listedProperty !== 'none' &&
    asset.priorBusinessUseBps !== undefined &&
    asset.priorBusinessUseBps > HALF_USE_BPS &&
    asset.businessUseBps <= HALF_USE_BPS;

  return {
    assetId: asset.id,
    assetName: asset.name,
    category: asset.category,
    book,
    taxYear: targetYear,
    recoveryYear: targetYear - b.placedYear + 1,
    propertyClass: asset.propertyClass,
    method: b.method,
    convention,
    originalCostCents: asset.costCents,
    businessBasisCents: b.bizBasis,
    sec179AllowedCents: y1Sec179,
    sec179CarryforwardCents: isY1 ? b.input.sec179CarryforwardCents : 0n,
    bonusDepreciationCents: y1Bonus,
    regularDepreciationCents: regular,
    totalCurrentDepreciationCents: b.totalCurrent,
    priorAccumulatedCents: b.priorAccum,
    endingAccumulatedCents: endingAccum,
    endingAdjustedBasisCents: clampNonNegative(b.bizBasis - endingAccum),
    section280FCapApplied: b.capApplied,
    section280FRecaptureFlag: recaptureFlag,
    sec280fCapCents: b.sec280fCapCents,
    deMinimisExpenseCents: 0n,
  };
}

function buildDeMinimisRow(input: TaxBookYearInput, placedYear: number): AssetYearDepreciation {
  const { asset, targetYear, book, convention } = input;
  const bizBasis = mulBps(asset.costCents, asset.businessUseBps);
  const isY1 = targetYear === placedYear;
  const expense = isY1 ? bizBasis : 0n;
  const endingAccum = bizBasis;
  return {
    assetId: asset.id,
    assetName: asset.name,
    category: asset.category,
    book,
    taxYear: targetYear,
    recoveryYear: targetYear - placedYear + 1,
    propertyClass: asset.propertyClass,
    method: asset.taxMethod,
    convention,
    originalCostCents: asset.costCents,
    businessBasisCents: bizBasis,
    sec179AllowedCents: 0n,
    sec179CarryforwardCents: 0n,
    bonusDepreciationCents: 0n,
    regularDepreciationCents: 0n,
    totalCurrentDepreciationCents: 0n,
    priorAccumulatedCents: isY1 ? 0n : bizBasis,
    endingAccumulatedCents: endingAccum,
    endingAdjustedBasisCents: 0n,
    section280FCapApplied: false,
    section280FRecaptureFlag: false,
    sec280fCapCents: 0n,
    deMinimisExpenseCents: expense,
  };
}
