/**
 * IRS Form 4562 Part V listed-property rows and Lines 26-29 totals.
 */
import type { AssetRecord, AssetYearDepreciation } from '../engine/types.ts';

const HALF_USE_BPS = 5_000n;

/** Form 4562 Part V Listed Property row. */
export interface Form4562ListedRow {
  readonly assetId: string;
  readonly assetName: string;
  readonly placedInServiceDate: string;
  readonly businessUseBps: bigint;
  readonly costCents: bigint;
  readonly basisForDeprCents: bigint;
  readonly method: string;
  readonly depreciationCents: bigint;
  readonly sec179Cents: bigint;
}

/** Form 4562 Part V totals. */
export interface Form4562PartV {
  readonly listedAssets: readonly Form4562ListedRow[];
  readonly line26TotalMoreThan50PctCents: bigint;
  readonly line27Total50PctOrLessCents: bigint;
  readonly line28TotalListedDepreciationCents: bigint;
  readonly line29TotalListedSec179Cents: bigint;
}

/** Build Form 4562 Part V from depreciation rows and the asset register. */
export function buildForm4562PartV(
  rows: readonly AssetYearDepreciation[],
  assetMap: ReadonlyMap<string, AssetRecord>,
): Form4562PartV {
  const listedAssets: Form4562ListedRow[] = [];
  let moreThan50 = 0n;
  let fiftyOrLess = 0n;
  let listedSec179 = 0n;

  for (const r of rows) {
    const a = assetMap.get(r.assetId);
    if (a === undefined || a.listedProperty === 'none') continue;
    const deprExcl179 = r.bonusDepreciationCents + r.regularDepreciationCents;
    listedAssets.push(listedRow(a, r, deprExcl179));
    if (a.businessUseBps > HALF_USE_BPS) moreThan50 += deprExcl179;
    else fiftyOrLess += deprExcl179;
    listedSec179 += r.sec179AllowedCents;
  }

  return {
    listedAssets,
    line26TotalMoreThan50PctCents: moreThan50,
    line27Total50PctOrLessCents: fiftyOrLess,
    line28TotalListedDepreciationCents: moreThan50 + fiftyOrLess,
    line29TotalListedSec179Cents: listedSec179,
  };
}

function listedRow(a: AssetRecord, r: AssetYearDepreciation, deprExcl179: bigint): Form4562ListedRow {
  return {
    assetId: a.id,
    assetName: a.name,
    placedInServiceDate: a.placedInServiceDate,
    businessUseBps: a.businessUseBps,
    costCents: a.costCents,
    basisForDeprCents: r.businessBasisCents,
    method: r.method,
    depreciationCents: deprExcl179,
    sec179Cents: r.sec179AllowedCents,
  };
}
