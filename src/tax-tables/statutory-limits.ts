/**
 * Year-indexed IRS statutory limits: Section 179 dollar caps & phase-out thresholds,
 * Section 168(k) Bonus Depreciation rates (TCJA phase-down & OBBBA 100% regime),
 * and Section 280F Listed Property / Luxury Auto annual depreciation caps.
 *
 * CPA REVIEW ITEM: every rate, cap, and acquisition-date cutoff in this module is a
 * statutory figure. A qualified CPA must review these values before taxpayer filing.
 */

import { compareIsoDates, parseIsoDate } from '../core/dates.ts';

/** Tax regime selector for 2025+ bonus depreciation & Section 179 limits. */
export type TaxRegime = 'obbba' | 'tcja';

/** Annual Section 280F passenger automobile depreciation caps (bigint cents, at 100% business use). */
export interface LuxuryAutoCaps {
  readonly year1WithBonusCents: bigint;
  readonly year1NoBonusCents: bigint;
  readonly year2Cents: bigint;
  readonly year3Cents: bigint;
  readonly year4PlusCents: bigint;
}

/** Annual federal statutory depreciation limits for a given tax year. */
export interface AnnualTaxLimits {
  readonly taxYear: number;
  readonly sec179MaxCents: bigint;
  readonly sec179PhaseoutStartCents: bigint;
  readonly sec179SuvCapCents: bigint;
  readonly bonusRateBps: bigint;
  readonly luxuryAutoCaps: LuxuryAutoCaps;
}

const MIN_TABLE_YEAR = 2022;
const MAX_TABLE_YEAR = 2026;
/** CPA REVIEW ITEM: P.L. 119-21 §70301 / IRS Notice 2026-11 acquisition-date cutoff. */
const OBBBA_ACQUISITION_CUTOFF = '2025-01-19';
const OBBBA_SPLIT_TAX_YEAR = 2025;
const TCJA_2025_BONUS_BPS = 4_000n;
const OBBBA_BONUS_BPS = 10_000n;

const TCJA_LIMITS: ReadonlyMap<number, AnnualTaxLimits> = new Map([
  [2022, {
    taxYear: 2022,
    sec179MaxCents: 108_000_000n,
    sec179PhaseoutStartCents: 270_000_000n,
    sec179SuvCapCents: 2_700_000n,
    bonusRateBps: 10_000n,
    luxuryAutoCaps: {
      year1WithBonusCents: 1_920_000n,
      year1NoBonusCents: 1_120_000n,
      year2Cents: 1_800_000n,
      year3Cents: 1_080_000n,
      year4PlusCents: 646_000n,
    },
  }],
  [2023, {
    taxYear: 2023,
    sec179MaxCents: 116_000_000n,
    sec179PhaseoutStartCents: 289_000_000n,
    sec179SuvCapCents: 2_890_000n,
    bonusRateBps: 8_000n,
    luxuryAutoCaps: {
      year1WithBonusCents: 2_020_000n,
      year1NoBonusCents: 1_220_000n,
      year2Cents: 1_950_000n,
      year3Cents: 1_170_000n,
      year4PlusCents: 696_000n,
    },
  }],
  [2024, {
    taxYear: 2024,
    sec179MaxCents: 122_000_000n,
    sec179PhaseoutStartCents: 305_000_000n,
    sec179SuvCapCents: 3_050_000n,
    bonusRateBps: 6_000n,
    luxuryAutoCaps: {
      year1WithBonusCents: 2_040_000n,
      year1NoBonusCents: 1_240_000n,
      year2Cents: 1_980_000n,
      year3Cents: 1_190_000n,
      year4PlusCents: 716_000n,
    },
  }],
  [2025, {
    taxYear: 2025,
    sec179MaxCents: 125_000_000n,
    sec179PhaseoutStartCents: 313_000_000n,
    sec179SuvCapCents: 3_130_000n,
    bonusRateBps: 4_000n,
    luxuryAutoCaps: {
      // CPA REVIEW ITEM: Rev. Proc. 2025-16 TY2025 §280F passenger auto caps.
      year1WithBonusCents: 2_020_000n,
      year1NoBonusCents: 1_220_000n,
      year2Cents: 1_960_000n,
      year3Cents: 1_180_000n,
      year4PlusCents: 706_000n,
    },
  }],
  [2026, {
    taxYear: 2026,
    sec179MaxCents: 129_000_000n,
    sec179PhaseoutStartCents: 322_000_000n,
    sec179SuvCapCents: 3_200_000n,
    bonusRateBps: 2_000n,
    luxuryAutoCaps: {
      // CPA REVIEW ITEM: Rev. Proc. 2026-15 TY2026 §280F passenger auto caps.
      year1WithBonusCents: 2_030_000n,
      year1NoBonusCents: 1_230_000n,
      year2Cents: 1_980_000n,
      year3Cents: 1_190_000n,
      year4PlusCents: 716_000n,
    },
  }],
]);

const OBBBA_OVERRIDES: ReadonlyMap<number, Partial<AnnualTaxLimits>> = new Map([
  [2025, {
    // CPA REVIEW ITEM: P.L. 119-21 §70306 / Rev. Proc. 2025-32 §2.24 TY2025 §179 caps.
    sec179MaxCents: 250_000_000n,
    sec179PhaseoutStartCents: 400_000_000n,
    bonusRateBps: 10_000n,
  }],
  [2026, {
    // CPA REVIEW ITEM: P.L. 119-21 §70306 / Rev. Proc. 2025-32 §2.24 TY2026 §179 caps.
    sec179MaxCents: 256_000_000n,
    sec179PhaseoutStartCents: 409_000_000n,
    bonusRateBps: 10_000n,
  }],
]);

/** Look up statutory tax limits for a year under either 'obbba' (default) or 'tcja' regime. */
export function getAnnualTaxLimits(
  taxYear: number,
  regime: TaxRegime = 'obbba',
  override?: Partial<AnnualTaxLimits>,
): AnnualTaxLimits {
  const clampedYear = Math.min(MAX_TABLE_YEAR, Math.max(MIN_TABLE_YEAR, taxYear));
  const base = TCJA_LIMITS.get(clampedYear) ?? TCJA_LIMITS.get(MAX_TABLE_YEAR);
  if (base === undefined) {
    throw new Error('Unreachable: statutory limits table missing');
  }
  const regimePatch = regime === 'obbba' ? OBBBA_OVERRIDES.get(clampedYear) : undefined;
  return {
    ...base,
    ...regimePatch,
    ...override,
    taxYear,
    luxuryAutoCaps: override?.luxuryAutoCaps ?? base.luxuryAutoCaps,
  };
}

/**
 * Resolve the §168(k) bonus rate for one asset.
 * Precedence (CPA REVIEW ITEM: P.L. 119-21 §70301 / IRS Notice 2026-11):
 * 1. Explicit portfolio `regime: 'tcja'` keeps TCJA rates for legacy / what-if runs.
 * 2. When `acquisitionDate` is present under OBBBA, that date controls TY2025:
 *    acquired on/before 2025-01-19 -> 40% TCJA bonus; acquired after 2025-01-19
 *    AND placed in service after 2025-01-19 -> 100% OBBBA bonus.
 * 3. When `acquisitionDate` is omitted in TY2025, default conservatively to
 *    pre-Jan-19 TCJA 40% (`4000` bps). OBBBA 100% requires an explicit
 *    `acquisitionDate` after 2025-01-19. Explicit `regime: 'tcja'` remains 40%.
 */
export function resolveBonusRateBps(
  taxYear: number,
  regime: TaxRegime,
  acquisitionDate: string | undefined,
  placedInServiceDate: string,
): bigint {
  if (regime === 'tcja' || taxYear !== OBBBA_SPLIT_TAX_YEAR) {
    return getAnnualTaxLimits(taxYear, regime).bonusRateBps;
  }
  if (acquisitionDate === undefined) return TCJA_2025_BONUS_BPS;
  parseIsoDate(acquisitionDate);
  parseIsoDate(placedInServiceDate);
  if (compareIsoDates(acquisitionDate, OBBBA_ACQUISITION_CUTOFF) <= 0) return TCJA_2025_BONUS_BPS;
  if (compareIsoDates(placedInServiceDate, OBBBA_ACQUISITION_CUTOFF) > 0) return OBBBA_BONUS_BPS;
  return TCJA_2025_BONUS_BPS;
}

/** True when TY2025 OBBBA bonus needs an explicit acquisitionDate. */
export function isMissingTy2025AcquisitionDate(
  taxYear: number,
  acquisitionDate: string | undefined,
): boolean {
  return taxYear === OBBBA_SPLIT_TAX_YEAR && acquisitionDate === undefined;
}

/** Conservative TY2025 TCJA bonus rate used when acquisitionDate is omitted. */
export const TY2025_CONSERVATIVE_BONUS_BPS = TCJA_2025_BONUS_BPS;

/** Annual limits with the per-asset TY2025 acquisition-date bonus split applied. */
export function getAnnualTaxLimitsForAsset(
  taxYear: number,
  regime: TaxRegime,
  acquisitionDate: string | undefined,
  placedInServiceDate: string,
): AnnualTaxLimits {
  const base = getAnnualTaxLimits(taxYear, regime);
  return {
    ...base,
    bonusRateBps: resolveBonusRateBps(taxYear, regime, acquisitionDate, placedInServiceDate),
  };
}

/** Return the Section 280F luxury auto cap for a given recovery year (1-based). */
export function luxuryAutoCapForRecoveryYear(
  caps: LuxuryAutoCaps,
  recoveryYear: number,
  hasBonusOr179: boolean,
): bigint {
  if (recoveryYear <= 1) {
    return hasBonusOr179 ? caps.year1WithBonusCents : caps.year1NoBonusCents;
  }
  if (recoveryYear === 2) return caps.year2Cents;
  if (recoveryYear === 3) return caps.year3Cents;
  return caps.year4PlusCents;
}
