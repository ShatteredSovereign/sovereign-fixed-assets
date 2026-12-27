/**
 * IRC §1031 like-kind exchanges of real property.
 * Disposal-year MACRS uses the relinquished asset's convention through the
 * month (or quarter) of exchange before computing adjusted basis.
 */
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { clampNonNegative, minBig } from '../core/money.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { assertAssetCategory } from './asset-validation.ts';
import { isRealPropertyClass } from './mid-quarter.ts';
import { runPortfolioDepreciation } from './portfolio.ts';
import type { AssetRecord, Exchange1031Result } from './types.ts';

/** Input for an IRC §1031 like-kind exchange of real property. */
export interface Exchange1031Input {
  readonly relinquishedAssetId: string;
  readonly replacementAssetId: string;
  readonly replacementName: string;
  readonly exchangeDate: string;
  readonly fairMarketValueReceivedCents: bigint;
  readonly bootReceivedCents: bigint;
  readonly bootPaidCents: bigint;
  /** Optional replacement category override; defaults to the relinquished asset category. */
  readonly replacementCategory?: AssetRecord['category'];
}

/**
 * Compute an IRC §1031 like-kind exchange (post-TCJA: real property only)
 * and return both the exchange summary and the replacement AssetRecord with carryover basis.
 */
export function computeExchange1031(
  assets: readonly AssetRecord[],
  input: Exchange1031Input,
  regime: TaxRegime = 'obbba',
): { readonly summary: Exchange1031Result; readonly replacementAsset: AssetRecord } {
  const relinquished = requireRelinquishedRealProperty(assets, input.relinquishedAssetId);
  const adjBasis = relinquishedAdjustedBasisAtExchange(assets, relinquished, input, regime);
  const amounts = exchangeGainAmounts(input, adjBasis);
  const summary = buildExchangeSummary(relinquished, input, adjBasis, amounts);
  return { summary, replacementAsset: buildReplacementAsset(relinquished, input, amounts.carryoverBasis) };
}

function requireRelinquishedRealProperty(
  assets: readonly AssetRecord[],
  assetId: string,
): AssetRecord {
  const relinquished = assets.find((a) => a.id === assetId);
  if (relinquished === undefined) fail('ASSET_NOT_FOUND', `Asset not found: "${assetId}"`);
  if (!isRealPropertyClass(relinquished.propertyClass)) {
    fail('NOT_ELIGIBLE_1031', 'IRC §1031 like-kind exchanges apply only to real property (27.5-yr or 39-yr)');
  }
  return relinquished;
}

function relinquishedAdjustedBasisAtExchange(
  assets: readonly AssetRecord[],
  relinquished: AssetRecord,
  input: Exchange1031Input,
  regime: TaxRegime,
): bigint {
  const exchYear = parseIsoDate(input.exchangeDate).year;
  const disposedForBasis = assetsForExchangeYearBasis(assets, relinquished, input);
  const run = runPortfolioDepreciation(disposedForBasis, { taxYear: exchYear, book: 'federal-tax', regime });
  const row = run.rows.find((r) => r.assetId === relinquished.id);
  return row?.endingAdjustedBasisCents ?? relinquished.costCents;
}

function assetsForExchangeYearBasis(
  assets: readonly AssetRecord[],
  relinquished: AssetRecord,
  input: Exchange1031Input,
): readonly AssetRecord[] {
  const disposed: AssetRecord = {
    ...relinquished,
    disposal: {
      disposedDate: input.exchangeDate,
      proceedsCents: input.fairMarketValueReceivedCents + input.bootReceivedCents,
      sellingExpensesCents: 0n,
      disposedPortionBps: 10_000n,
      reason: 'exchange-1031',
    },
  };
  return assets.map((asset) => (asset.id === relinquished.id ? disposed : asset));
}

interface ExchangeGainAmounts {
  readonly realizedGain: bigint;
  readonly recognizedGain: bigint;
  readonly deferredGain: bigint;
  readonly carryoverBasis: bigint;
}

function exchangeGainAmounts(input: Exchange1031Input, adjBasis: bigint): ExchangeGainAmounts {
  const amountRealized = input.fairMarketValueReceivedCents + input.bootReceivedCents;
  const realizedGain = amountRealized - (adjBasis + input.bootPaidCents);
  const recognizedGain = realizedGain > 0n ? minBig(realizedGain, input.bootReceivedCents) : 0n;
  const deferredGain = realizedGain > 0n ? realizedGain - recognizedGain : 0n;
  const carryoverBasis = clampNonNegative(
    adjBasis + input.bootPaidCents - input.bootReceivedCents + recognizedGain,
  );
  return { realizedGain, recognizedGain, deferredGain, carryoverBasis };
}

function buildExchangeSummary(
  relinquished: AssetRecord,
  input: Exchange1031Input,
  adjBasis: bigint,
  amounts: ExchangeGainAmounts,
): Exchange1031Result {
  return {
    relinquishedAssetId: relinquished.id,
    replacementAssetId: input.replacementAssetId,
    exchangeDate: input.exchangeDate,
    relinquishedAdjustedBasisCents: adjBasis,
    fairMarketValueReceivedCents: input.fairMarketValueReceivedCents,
    bootReceivedCents: input.bootReceivedCents,
    bootPaidCents: input.bootPaidCents,
    realizedGainCents: amounts.realizedGain,
    recognizedGainCents: amounts.recognizedGain,
    deferredGainCents: amounts.deferredGain,
    replacementCarryoverBasisCents: amounts.carryoverBasis,
  };
}

function buildReplacementAsset(
  relinquished: AssetRecord,
  input: Exchange1031Input,
  carryoverBasis: bigint,
): AssetRecord {
  return {
    id: input.replacementAssetId,
    name: input.replacementName,
    category: replacementCategoryOf(relinquished, input),
    placedInServiceDate: input.exchangeDate,
    costCents: carryoverBasis,
    propertyClass: relinquished.propertyClass,
    taxMethod: relinquished.taxMethod,
    sec179RequestedCents: 0n,
    bonusOptOut: relinquished.bonusOptOut,
    listedProperty: relinquished.listedProperty,
    businessUseBps: relinquished.businessUseBps,
    gaap: relinquished.gaap,
    exchange1031SourceId: relinquished.id,
    ...optionalReplacementFields(relinquished),
  };
}

function replacementCategoryOf(
  relinquished: AssetRecord,
  input: Exchange1031Input,
): AssetRecord['category'] {
  if (input.replacementCategory === undefined) return relinquished.category;
  return assertAssetCategory(input.replacementCategory);
}

const OPTIONAL_REPLACEMENT_KEYS = [
  'description',
  'adsRecoveryYears',
  'conventionOverride',
  'state',
  'clientId',
  'engagementId',
  'isShortTermRental',
  'assetClass',
] as const;

function optionalReplacementFields(relinquished: AssetRecord): Partial<AssetRecord> {
  const out: Partial<AssetRecord> = {};
  for (const key of OPTIONAL_REPLACEMENT_KEYS) {
    const value = relinquished[key];
    if (value !== undefined) Object.assign(out, { [key]: value });
  }
  return out;
}
