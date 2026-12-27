/**
 * Section 179 dollar-cap, phase-out, SUV-cap, and taxable-income allocation.
 * De minimis safe-harbor items are excluded from eligible cost and elections.
 */
import { parseIsoDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulBps } from '../core/money.ts';
import { getAnnualTaxLimits, type TaxRegime } from '../tax-tables/statutory-limits.ts';
import { isRealPropertyClass } from './mid-quarter.ts';
import { isPlacedAndFullyDisposedInYear } from './partial-disposal.ts';
import type { AssetRecord, DepreciationRunOptions } from './types.ts';

const HALF_USE_BPS = 5_000n;

/** Allocated §179 amounts for one tax year. */
export interface Sec179Allocation {
  readonly dollarLimitCents: bigint;
  readonly phaseoutReductionCents: bigint;
  readonly allowedByAsset: ReadonlyMap<string, bigint>;
  readonly carryforwardByAsset: ReadonlyMap<string, bigint>;
  readonly totalCarryforwardOutCents: bigint;
}

/** Allocate current-year §179 elections across eligible assets. */
export function allocateSection179ForYear(
  assets: readonly AssetRecord[],
  options: DepreciationRunOptions,
  regime: TaxRegime,
  deMinimisIds: ReadonlySet<string>,
): Sec179Allocation {
  const limits = getAnnualTaxLimits(options.taxYear, regime);
  const totalEligibleCost = sumSec179EligibleCostCents(assets, options.taxYear, deMinimisIds);
  const phaseoutReduction = clampNonNegative(totalEligibleCost - limits.sec179PhaseoutStartCents);
  const effectiveDollarCap = clampNonNegative(limits.sec179MaxCents - phaseoutReduction);
  const incomeCap = options.taxableIncomeLimitCents ?? effectiveDollarCap;
  const priorCf = options.priorSec179CarryforwardCents ?? 0n;

  const allowedByAsset = new Map<string, bigint>();
  const carryforwardByAsset = new Map<string, bigint>();
  let remainingDollarCap = effectiveDollarCap;
  let remainingIncomeCap = clampNonNegative(incomeCap - priorCf);
  let totalCarryforward = clampNonNegative(priorCf - incomeCap);

  for (const asset of assets) {
    if (!isSec179EligibleInYear(asset, options.taxYear, deMinimisIds)) continue;
    const cappedReq = capAssetSec179Request(asset, limits.sec179SuvCapCents);
    const afterDollar = minBig(cappedReq, remainingDollarCap);
    const allowed = minBig(afterDollar, remainingIncomeCap);
    allowedByAsset.set(asset.id, allowed);
    carryforwardByAsset.set(asset.id, clampNonNegative(afterDollar - allowed));
    remainingDollarCap -= afterDollar;
    remainingIncomeCap -= allowed;
    totalCarryforward += clampNonNegative(afterDollar - allowed);
  }

  return {
    dollarLimitCents: effectiveDollarCap,
    phaseoutReductionCents: phaseoutReduction,
    allowedByAsset,
    carryforwardByAsset,
    totalCarryforwardOutCents: totalCarryforward,
  };
}

/** Form 4562 Line 2: business-use cost of §179-eligible property placed in service this year. */
export function sumSec179EligibleCostCents(
  assets: readonly AssetRecord[],
  taxYear: number,
  deMinimisIds: ReadonlySet<string> = new Set(),
): bigint {
  let sum = 0n;
  for (const a of assets) {
    if (isSec179EligibleInYear(a, taxYear, deMinimisIds)) {
      sum += mulBps(a.costCents, a.businessUseBps);
    }
  }
  return sum;
}

/** Form 4562 Line 8: current-year §179 elected cost only (excludes prior-year carryover). */
export function sumSec179ElectedCostCents(
  assets: readonly AssetRecord[],
  taxYear: number,
  suvCapCents: bigint,
  deMinimisIds: ReadonlySet<string> = new Set(),
): bigint {
  let sum = 0n;
  for (const a of assets) {
    if (isSec179EligibleInYear(a, taxYear, deMinimisIds)) sum += capAssetSec179Request(a, suvCapCents);
  }
  return sum;
}

function isSec179EligibleInYear(
  asset: AssetRecord,
  taxYear: number,
  deMinimisIds: ReadonlySet<string>,
): boolean {
  if (deMinimisIds.has(asset.id)) return false;
  if (isPlacedAndFullyDisposedInYear(asset, taxYear)) return false;
  if (isRealPropertyClass(asset.propertyClass)) return false;
  if (parseIsoDate(asset.placedInServiceDate).year !== taxYear) return false;
  return asset.businessUseBps > HALF_USE_BPS;
}

function capAssetSec179Request(asset: AssetRecord, suvCapCents: bigint): bigint {
  const bizBasis = mulBps(asset.costCents, asset.businessUseBps);
  let req = minBig(asset.sec179RequestedCents, bizBasis);
  if (asset.listedProperty === 'heavy-suv') {
    req = minBig(req, mulBps(suvCapCents, asset.businessUseBps));
  }
  return req;
}
