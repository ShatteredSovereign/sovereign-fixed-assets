/**
 * Full vs partial disposal helpers. Partial dispositions keep the retained
 * portion in service and scale depreciable basis after the disposal year.
 */
import { parseIsoDate } from '../core/dates.ts';
import { mulBps } from '../core/money.ts';
import type { AssetRecord } from './types.ts';

/** 100.00% disposed, in basis points. */
export const FULL_DISPOSAL_BPS = 10_000n;

/** Calendar year of the recorded disposal, or null when the asset is still held. */
export function disposedYearOf(asset: AssetRecord): number | null {
  if (asset.disposal === undefined) return null;
  return parseIsoDate(asset.disposal.disposedDate).year;
}

/** True when the recorded disposal is a 100% disposition. */
export function isFullDisposal(asset: AssetRecord): boolean {
  return asset.disposal !== undefined && asset.disposal.disposedPortionBps >= FULL_DISPOSAL_BPS;
}

/** True when a full disposal occurred in a year before `taxYear`. */
export function isFullyDisposedBefore(asset: AssetRecord, taxYear: number): boolean {
  const disposedYear = disposedYearOf(asset);
  return disposedYear !== null && taxYear > disposedYear && isFullDisposal(asset);
}

/**
 * Treas. Reg. §1.168(d)-1(b)(3)(ii) / Pub. 946: property placed in service and
 * fully disposed of in the same tax year takes no MACRS depreciation.
 */
export function isPlacedAndFullyDisposedInYear(asset: AssetRecord, taxYear: number): boolean {
  if (!isFullDisposal(asset) || asset.disposal === undefined) return false;
  if (parseIsoDate(asset.placedInServiceDate).year !== taxYear) return false;
  return parseIsoDate(asset.disposal.disposedDate).year === taxYear;
}

/** Retained basis-point share after a partial disposal; 10_000n when none or still in the disposal year. */
export function retainedBpsAfterYear(asset: AssetRecord, taxYear: number): bigint {
  const disposedYear = disposedYearOf(asset);
  if (disposedYear === null || taxYear <= disposedYear) return FULL_DISPOSAL_BPS;
  return retainedPortionBps(asset);
}

/** Portion still held after the disposal event (0n after a full disposal). */
export function retainedPortionBps(asset: AssetRecord): bigint {
  if (asset.disposal === undefined) return FULL_DISPOSAL_BPS;
  if (asset.disposal.disposedPortionBps >= FULL_DISPOSAL_BPS) return 0n;
  if (asset.disposal.disposedPortionBps <= 0n) return FULL_DISPOSAL_BPS;
  return FULL_DISPOSAL_BPS - asset.disposal.disposedPortionBps;
}

/** Scale an integer-cent amount by a retained basis-point share. */
export function scaleCentsByBps(amount: bigint, bps: bigint): bigint {
  if (bps >= FULL_DISPOSAL_BPS) return amount;
  if (bps <= 0n) return 0n;
  return mulBps(amount, bps);
}
