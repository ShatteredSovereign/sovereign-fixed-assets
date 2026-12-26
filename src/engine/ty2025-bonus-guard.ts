/**
 * TY2025 missing-acquisitionDate conservative guard.
 * Omitting acquisitionDate must not silently grant OBBBA 100% bonus.
 */
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { isRealPropertyClass } from './mid-quarter.ts';
import type { AssetRecord, DepreciationRunOptions, DepreciationWarning } from './types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { isMissingTy2025AcquisitionDate } from '../tax-tables/statutory-limits.ts';

const HALF_USE_BPS = 5_000n;
const TY2025 = 2025;

/** Structured warning code emitted when TY2025 acquisitionDate is omitted. */
export const MISSING_TY2025_ACQUISITION_DATE = 'MISSING_TY2025_ACQUISITION_DATE' as const;

const WARNING_MESSAGE =
  'acquisitionDate is required to claim post-Jan-19-2025 OBBBA 100% bonus depreciation; defaulting conservatively to pre-Jan-19 TCJA 40% bonus.';

/** True when the asset could claim year-1 bonus depreciation in the given tax year. */
export function isTy2025BonusEligibleAsset(asset: AssetRecord, taxYear: number): boolean {
  if (taxYear !== TY2025) return false;
  if (parseIsoDate(asset.placedInServiceDate).year !== TY2025) return false;
  if (asset.bonusOptOut || asset.taxMethod === 'macrs-ads') return false;
  if (isRealPropertyClass(asset.propertyClass)) return false;
  if (asset.listedProperty !== 'none' && asset.businessUseBps <= HALF_USE_BPS) return false;
  return true;
}

/** Collect structured warnings for TY2025 bonus-eligible assets missing acquisitionDate. */
export function collectTy2025AcquisitionDateWarnings(
  assets: readonly AssetRecord[],
  taxYear: number,
  regime: TaxRegime,
): readonly DepreciationWarning[] {
  if (regime === 'tcja' || taxYear !== TY2025) return [];
  const warnings: DepreciationWarning[] = [];
  for (const asset of assets) {
    if (!needsTy2025AcquisitionDateWarning(asset, taxYear)) continue;
    warnings.push({
      code: MISSING_TY2025_ACQUISITION_DATE,
      assetId: asset.id,
      message: WARNING_MESSAGE,
    });
  }
  return warnings;
}

/** Fail closed when strict mode is on and a TY2025 bonus-eligible asset omits acquisitionDate. */
export function assertTy2025AcquisitionDates(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
): void {
  if (options.strictTy2025AcquisitionDate !== true) return;
  if (options.taxYear !== TY2025) return;
  for (const asset of assets) {
    if (!isTy2025BonusEligibleAsset(asset, options.taxYear)) continue;
    if (!isMissingTy2025AcquisitionDate(options.taxYear, asset.acquisitionDate)) continue;
    fail(
      'MISSING_TY2025_ACQUISITION_DATE',
      `Asset "${asset.id}": acquisitionDate is required to claim post-Jan-19-2025 OBBBA 100% bonus depreciation.`,
    );
  }
}

function needsTy2025AcquisitionDateWarning(asset: AssetRecord, taxYear: number): boolean {
  if (!isTy2025BonusEligibleAsset(asset, taxYear)) return false;
  return isMissingTy2025AcquisitionDate(taxYear, asset.acquisitionDate);
}
