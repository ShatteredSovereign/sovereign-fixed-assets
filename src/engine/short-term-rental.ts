/**
 * Short-term rental (STR / transient-basis) classification under IRC §168(e)(2)(B).
 * Average guest stay of 7 days or less, or 30 days or less with significant personal
 * services, is 39-year nonresidential real property — not 27.5-year residential rental.
 *
 * CPA REVIEW ITEM: confirm STR facts (average stay / personal services) before filing.
 */
import type { AssetRecord } from './types.ts';

const NONRESIDENTIAL_CLASS = 39;

/** CLI / JSON token that classifies a building as 39-year STR nonresidential property. */
export const STR_CLASS_TOKEN = 'str-39';

/** Compliance note surfaced on schedules when STR classification is applied. */
export const STR_COMPLIANCE_NOTE =
  'Short-term rental (average guest stay ≤7 days, or ≤30 days with significant personal services) is 39-year nonresidential real property under IRC §168(e)(2)(B), not 27.5-year residential rental. Table A-7a mid-month rates apply.';

/** True when the asset is tagged as a short-term rental building. */
export function isShortTermRentalAsset(
  asset: Pick<AssetRecord, 'isShortTermRental' | 'assetClass'>,
): boolean {
  return asset.isShortTermRental === true || asset.assetClass === STR_CLASS_TOKEN;
}

/** Force STR buildings onto the 39-year nonresidential recovery class. */
export function classifyShortTermRentalAsset(asset: AssetRecord): AssetRecord {
  if (!isShortTermRentalAsset(asset)) return asset;
  if (asset.propertyClass === NONRESIDENTIAL_CLASS && asset.isShortTermRental === true) {
    return asset;
  }
  return {
    ...asset,
    propertyClass: NONRESIDENTIAL_CLASS,
    isShortTermRental: true,
    assetClass: STR_CLASS_TOKEN,
    category: asset.category === 'residential-building' ? 'commercial-building' : asset.category,
  };
}

