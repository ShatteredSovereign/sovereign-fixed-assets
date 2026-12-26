/**
 * IRC §280F passenger-automobile depreciation ceiling.
 * The statutory cap is a ceiling, never a floor: allowed = min(tentative, businessUseCap).
 * CPA REVIEW ITEM: Rev. Proc. 2025-16 / 2026-15 §280F caps must be reviewed before filing.
 * Unrecovered basis after a capped 100% bonus year follows Rev. Proc. 2019-13.
 */
import { minBig, mulBps } from '../core/money.ts';
import { luxuryAutoCapForRecoveryYear, type AnnualTaxLimits } from '../tax-tables/statutory-limits.ts';
import type { AssetRecord } from './types.ts';

/** Inputs for the §280F passenger-auto ceiling. */
export interface Sec280fCeilingInput {
  readonly tentativeCents: bigint;
  readonly asset: AssetRecord;
  readonly limits: AnnualTaxLimits;
  readonly recoveryYear: number;
  readonly hasBonusOr179: boolean;
}

/** Result of applying the §280F passenger-auto ceiling to tentative depreciation. */
export interface Sec280fCeilingResult {
  readonly allowedCents: bigint;
  readonly capApplied: boolean;
  readonly sec280fCapCents: bigint;
}

/** Business-use-prorated §280F cap in cents, or 0n when the asset is not a passenger auto. */
export function passengerAutoBusinessUseCapCents(input: Omit<Sec280fCeilingInput, 'tentativeCents'>): bigint {
  if (input.asset.listedProperty !== 'passenger-auto') return 0n;
  const cap100 = luxuryAutoCapForRecoveryYear(input.limits.luxuryAutoCaps, input.recoveryYear, input.hasBonusOr179);
  return mulBps(cap100, input.asset.businessUseBps);
}

/**
 * Apply the §280F ceiling. `allowed = min(tentativeDepreciation, businessUseCap)`.
 * Non-passenger-auto property is returned unchanged with a zero cap.
 */
export function applySec280fCeiling(input: Sec280fCeilingInput): Sec280fCeilingResult {
  const sec280fCapCents = passengerAutoBusinessUseCapCents(input);
  if (input.asset.listedProperty !== 'passenger-auto') {
    return { allowedCents: input.tentativeCents, capApplied: false, sec280fCapCents };
  }
  const allowedCents = minBig(input.tentativeCents, sec280fCapCents);
  return {
    allowedCents,
    capApplied: allowedCents < input.tentativeCents,
    sec280fCapCents,
  };
}

/** True when Rev. Proc. 2019-13 safe-harbor recovery applies (100% bonus, no §179). */
export function usesPassengerAutoSafeHarbor(
  asset: AssetRecord,
  bonusCents: bigint,
  sec179Cents: bigint,
  bizBasisCents: bigint,
): boolean {
  if (asset.listedProperty !== 'passenger-auto') return false;
  if (sec179Cents > 0n || bonusCents <= 0n) return false;
  return bonusCents === bizBasisCents;
}

/** True when a passenger auto still has unrecovered basis after the MACRS table ends. */
export function isPassengerAutoPostRecovery(
  asset: AssetRecord,
  recoveryYear: number,
  tableLength: number,
): boolean {
  return asset.listedProperty === 'passenger-auto' && recoveryYear > tableLength;
}
