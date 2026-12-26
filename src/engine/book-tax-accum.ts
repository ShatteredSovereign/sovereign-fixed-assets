/**
 * Multi-year tax-book accumulation, including §280F passenger-auto ceilings.
 */
import { monthOfDate, quarterOfDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulDivHalfUp, mulPpm } from '../core/money.ts';
import { disposalProrationFraction } from '../tax-tables/macrs-gds.ts';
import type { AnnualTaxLimits } from '../tax-tables/statutory-limits.ts';
import { applySec280fCeiling, passengerAutoBusinessUseCapCents } from './sec280f.ts';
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
}

/** Walk each recovery year through `targetYear`, applying §280F ceilings. */
export function accumulateTaxThroughYear(c: TaxAccumCtx): TaxAccumResult {
  let priorAccum = 0n;
  let resultYearDepr = 0n;
  let capApplied = false;
  let sec280fCapCents = 0n;
  for (let yr = c.placedYear; yr <= c.targetYear; yr += 1) {
    const step = computeSingleTaxYearStep({ ...c, yr, recYr: yr - c.placedYear + 1, priorAccum });
    if (yr === c.targetYear) {
      resultYearDepr = step.total;
      capApplied = step.capApplied;
      sec280fCapCents = step.sec280fCapCents;
    } else {
      priorAccum += step.total;
    }
  }
  return { priorAccum, resultYearDepr, capApplied, sec280fCapCents };
}

interface YearStepInput extends TaxAccumCtx {
  readonly yr: number;
  readonly recYr: number;
  readonly priorAccum: bigint;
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

  const ratePpm = s.rates[s.recYr - 1] ?? 0n;
  let reg = mulPpm(s.regularBasis, ratePpm);
  if (s.disposedYear === s.yr && s.yr > s.placedYear) {
    reg = applyDisposalProration(s.asset, s.convention, reg);
  }
  const tentative = minBig(y1Special + reg, remainingBasis);
  const capped = applySec280fCeiling({ ...capInput, tentativeCents: tentative });
  return { total: capped.allowedCents, capApplied: capped.capApplied, sec280fCapCents: capped.sec280fCapCents };
}

function applyDisposalProration(asset: AssetRecord, convention: Convention, fullYearDepr: bigint): bigint {
  if (asset.disposal === undefined) return fullYearDepr;
  const period = convention === 'MM'
    ? monthOfDate(asset.disposal.disposedDate)
    : quarterOfDate(asset.disposal.disposedDate);
  const [num, den] = disposalProrationFraction(convention, period);
  return mulDivHalfUp(fullYearDepr, num, den);
}
