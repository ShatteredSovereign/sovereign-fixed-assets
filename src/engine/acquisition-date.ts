/**
 * Acquisition-date aliasing and placed-in-service validation for OBBBA §168(k).
 * Canonical field remains `acquisitionDate`; `acquiredDate` is accepted as an alias.
 */
import { compareIsoDates, parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import type { AssetRecord } from './types.ts';

/** Resolve the canonical acquisition date from `acquisitionDate` or alias `acquiredDate`. */
export function resolvedAcquisitionDate(
  asset: Pick<AssetRecord, 'acquisitionDate' | 'acquiredDate'>,
): string | undefined {
  const canonical = asset.acquisitionDate;
  const alias = asset.acquiredDate;
  if (canonical !== undefined && alias !== undefined && canonical !== alias) {
    fail('INVALID_DATE', 'acquisitionDate and acquiredDate must match when both are provided');
  }
  return canonical ?? alias;
}

/** Parse acquisition/PIS dates and fail closed when acquisition is after placed-in-service. */
export function assertAcquisitionOnOrBeforePlacedInService(
  acquisitionDate: string | undefined,
  placedInServiceDate: string,
  assetId?: string,
): void {
  parseIsoDate(placedInServiceDate);
  if (acquisitionDate === undefined) return;
  parseIsoDate(acquisitionDate);
  if (compareIsoDates(acquisitionDate, placedInServiceDate) <= 0) return;
  fail(
    'INVALID_DATE',
    `Acquisition date ${acquisitionDate} cannot follow placed-in-service date ${placedInServiceDate}${assetSuffix(assetId)}.`,
  );
}

function assetSuffix(assetId: string | undefined): string {
  return assetId !== undefined && assetId.length > 0 ? ` for asset "${assetId}"` : '';
}
