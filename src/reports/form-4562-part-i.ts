/**
 * IRS Form 4562 Part I (Section 179) line-by-line computation.
 * CPA REVIEW ITEM: §179 dollar limits, phase-out, and taxable-income limitation
 * must be reviewed by a qualified CPA before taxpayer filing.
 */
import { clampNonNegative, maxBig, minBig } from '../core/money.ts';
import { collectDeMinimisAssetIds, type DeMinimisElectionOptions } from '../engine/de-minimis.ts';
import { sumSec179ElectedCostCents, sumSec179EligibleCostCents } from '../engine/portfolio.ts';
import type { AssetRecord } from '../engine/types.ts';
import type { AnnualTaxLimits } from '../tax-tables/statutory-limits.ts';

/** Form 4562 Part I lines required for a faithful IRS tie-out. */
export interface Form4562PartI {
  readonly line1MaxAmountCents: bigint;
  readonly line2TotalCostSec179Cents: bigint;
  readonly line3ThresholdCostCents: bigint;
  readonly line4ReductionCents: bigint;
  readonly line5DollarLimitationCents: bigint;
  readonly line8TotalElectedCents: bigint;
  readonly line9TentativeDeductionCents: bigint;
  readonly line10CarryoverFromPriorYearCents: bigint;
  readonly line11BusinessIncomeLimitationCents: bigint;
  readonly line12Sec179ExpenseDeductionCents: bigint;
  readonly line13CarryoverToNextYearCents: bigint;
}

/** Optional Part I inputs supplied by the taxpayer / preparer. */
export interface Form4562PartIOptions extends DeMinimisElectionOptions {
  readonly taxableIncomeLimitCents?: bigint;
  readonly priorSec179CarryforwardCents?: bigint;
}

/** Build Form 4562 Part I from statutory limits and the current-year asset register. */
export function buildForm4562PartI(
  assets: readonly AssetRecord[],
  taxYear: number,
  limits: AnnualTaxLimits,
  options?: Form4562PartIOptions,
): Form4562PartI {
  const line1 = limits.sec179MaxCents;
  const deMinimisIds = collectDeMinimisAssetIds(assets, options ?? {});
  const line2 = sumSec179EligibleCostCents(assets, taxYear, deMinimisIds);
  const line3 = limits.sec179PhaseoutStartCents;
  const line4 = clampNonNegative(line2 - line3);
  const line5 = clampNonNegative(line1 - line4);
  const line8 = sumSec179ElectedCostCents(assets, taxYear, limits.sec179SuvCapCents, deMinimisIds);
  const line9 = minBig(line5, line8);
  const line10 = options?.priorSec179CarryforwardCents ?? 0n;
  const line11 = businessIncomeLimitation(line5, options?.taxableIncomeLimitCents);
  const line12 = minBig(line9 + line10, line11);
  return {
    line1MaxAmountCents: line1,
    line2TotalCostSec179Cents: line2,
    line3ThresholdCostCents: line3,
    line4ReductionCents: line4,
    line5DollarLimitationCents: line5,
    line8TotalElectedCents: line8,
    line9TentativeDeductionCents: line9,
    line10CarryoverFromPriorYearCents: line10,
    line11BusinessIncomeLimitationCents: line11,
    line12Sec179ExpenseDeductionCents: line12,
    line13CarryoverToNextYearCents: (line9 + line10) - line12,
  };
}

function businessIncomeLimitation(line5: bigint, taxableIncomeLimitCents: bigint | undefined): bigint {
  if (taxableIncomeLimitCents === undefined) return line5;
  return minBig(line5, maxBig(0n, taxableIncomeLimitCents));
}
