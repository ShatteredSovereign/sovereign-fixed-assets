/**
 * Multi-year tax-book accumulation, including §280F passenger-auto ceilings,
 * Rev. Proc. 2019-13 unrecovered-basis recovery, and partial-disposal retention.
 */
import { monthOfDate, quarterOfDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulBps, mulDivHalfUp, mulPpm } from '../core/money.ts';
import { disposalProrationFraction } from '../tax-tables/macrs-gds.ts';
import type { AnnualTaxLimits } from '../tax-tables/statutory-limits.ts';
import {
  FULL_DISPOSAL_BPS,
  isFullDisposal,
  isPlacedAndFullyDisposedInYear,
  retainedBpsAfterYear,
  scaleCentsByBps,
} from './partial-disposal.ts';
import {
  applySec280fCeiling,
  isPassengerAutoPostRecovery,
  passengerAutoBusinessUseCapCents,
  usesPassengerAutoSafeHarbor,
} from './sec280f.ts';
import type { AssetRecord, Convention } from './types.ts';

/** Inputs for accumulating tax depreciation through a target year. */
export interface TaxAccumCtx {
  readonly asset: AssetRecord;
  readonly placedYear: number;
  readonly targetYear: number;
  readonly disposedYear: number | null;
  readonly convention: Convention;
  readonly bizBasis: bigint;
  readonly regularBasis: bigint;
  readonly sec179: bigint;
  readonly bonus: bigint;
  readonly rates: readonly bigint[];
  readonly limits: AnnualTaxLimits;
}

/** Accumulated prior depreciation plus the target-year amount and §280F metadata. */
export interface TaxAccumResult {
  readonly priorAccum: bigint;
  readonly resultYearDepr: bigint;
  readonly capApplied: boolean;
  readonly sec280fCapCents: bigint;
  readonly effectiveBizBasis: bigint;
}

interface YearWalkState {
  priorAccum: bigint;
  year1Allowed: bigint;
  bizBasis: bigint;
  regularBasis: bigint;
  sec179: bigint;
  bonus: bigint;
}

/** Walk each recovery year through `targetYear`, applying §280F ceilings. */
export function accumulateTaxThroughYear(c: TaxAccumCtx): TaxAccumResult {
  const state: YearWalkState = {
    priorAccum: 0n, year1Allowed: 0n, bizBasis: c.bizBasis,
    regularBasis: c.regularBasis, sec179: c.sec179, bonus: c.bonus,
  };
  let resultYearDepr = 0n;
  let capApplied = false;
  let sec280fCapCents = 0n;
  for (let yr = c.placedYear; yr <= c.targetYear; yr += 1) {
    applyRetainedScale(c, state, yr);
    const recYr = yr - c.placedYear + 1;
    const step = computeSingleTaxYearStep({ ...c, ...state, yr, recYr });
    if (recYr === 1) state.year1Allowed = step.total;
    if (yr === c.targetYear) {
      resultYearDepr = step.total;
      capApplied = step.capApplied;
      sec280fCapCents = step.sec280fCapCents;
    } else {
      state.priorAccum += step.total;
    }
  }
  return {
    priorAccum: state.priorAccum, resultYearDepr, capApplied, sec280fCapCents,
    effectiveBizBasis: state.bizBasis,
  };
}

function applyRetainedScale(c: TaxAccumCtx, state: YearWalkState, yr: number): void {
  const bps = retainedBpsAfterYear(c.asset, yr);
  if (bps >= FULL_DISPOSAL_BPS) return;
  if (yr !== (c.disposedYear ?? -1) + 1) return;
  state.priorAccum = scaleCentsByBps(state.priorAccum, bps);
  state.year1Allowed = scaleCentsByBps(state.year1Allowed, bps);
  state.bizBasis = scaleCentsByBps(c.bizBasis, bps);
  state.regularBasis = scaleCentsByBps(c.regularBasis, bps);
  state.sec179 = scaleCentsByBps(c.sec179, bps);
  state.bonus = scaleCentsByBps(c.bonus, bps);
}

interface YearStepInput extends TaxAccumCtx {
  readonly yr: number;
  readonly recYr: number;
  readonly priorAccum: bigint;
  readonly year1Allowed: bigint;
}

function computeSingleTaxYearStep(s: YearStepInput): {
  total: bigint;
  capApplied: boolean;
  sec280fCapCents: bigint;
} {
  const remainingBasis = clampNonNegative(s.bizBasis - s.priorAccum);
  const y1Special = s.recYr === 1 ? s.sec179 + s.bonus : 0n;
  const capInput = {
    asset: s.asset, limits: s.limits, recoveryYear: s.recYr, hasBonusOr179: y1Special > 0n,
  };
  if (remainingBasis <= 0n) {
    return { total: 0n, capApplied: false, sec280fCapCents: passengerAutoBusinessUseCapCents(capInput) };
  }
  const tentative = minBig(tentativeYearDepr(s, remainingBasis, y1Special), remainingBasis);
  const capped = applySec280fCeiling({ ...capInput, tentativeCents: tentative });
  return { total: capped.allowedCents, capApplied: capped.capApplied, sec280fCapCents: capped.sec280fCapCents };
}

function tentativeYearDepr(s: YearStepInput, remainingBasis: bigint, y1Special: bigint): bigint {
  if (isPlacedAndFullyDisposedInYear(s.asset, s.yr)) return 0n;
  if (isPassengerAutoPostRecovery(s.asset, s.recYr, s.rates.length)) {
    return applyMaybeDisposal(s, remainingBasis);
  }
  return y1Special + applyMaybeDisposal(s, regularYearAmount(s));
}

function applyMaybeDisposal(s: YearStepInput, amount: bigint): bigint {
  if (s.disposedYear === s.yr && s.yr > s.placedYear) {
    return applyDisposalYearAmount(s.asset, s.convention, amount);
  }
  return amount;
}

function regularYearAmount(s: YearStepInput): bigint {
  const ratePpm = s.rates[s.recYr - 1] ?? 0n;
  if (s.recYr > 1 && usesPassengerAutoSafeHarbor(s.asset, s.bonus, s.sec179, s.bizBasis)) {
    const remainingAdj = clampNonNegative(s.bizBasis - s.year1Allowed);
    return mulPpm(remainingAdj, ratePpm);
  }
  return mulPpm(s.regularBasis, ratePpm);
}

function applyDisposalYearAmount(asset: AssetRecord, convention: Convention, fullYearDepr: bigint): bigint {
  const prorated = applyDisposalProration(asset, convention, fullYearDepr);
  if (isFullDisposal(asset) || asset.disposal === undefined) return prorated;
  const disposedBps = asset.disposal.disposedPortionBps;
  const retainedBps = FULL_DISPOSAL_BPS - disposedBps;
  return mulBps(fullYearDepr, retainedBps) + mulBps(prorated, disposedBps);
}

function applyDisposalProration(asset: AssetRecord, convention: Convention, fullYearDepr: bigint): bigint {
  if (asset.disposal === undefined) return fullYearDepr;
  const period = convention === 'MM'
    ? monthOfDate(asset.disposal.disposedDate)
    : quarterOfDate(asset.disposal.disposedDate);
  const [num, den] = disposalProrationFraction(convention, period);
  return mulDivHalfUp(fullYearDepr, num, den);
}
