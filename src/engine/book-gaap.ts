/**
 * GAAP Book Depreciation Engine: Straight-Line (SL), Double-Declining Balance (DDB
 * with automatic switch to SL), and Units of Production (UOP).
 * Uses exact integer cents and never depreciates below salvage value.
 */
import { monthOfDate, parseIsoDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulBps, mulDivHalfUp } from '../core/money.ts';
import {
  disposedYearOf,
  FULL_DISPOSAL_BPS,
  isFullDisposal,
  isFullyDisposedBefore,
  retainedBpsAfterYear,
  scaleCentsByBps,
} from './partial-disposal.ts';
import type { AssetRecord, AssetYearDepreciation } from './types.ts';

const MONTHS_PER_YEAR = 12;
const MONTHS_PER_YEAR_BIG = 12n;

interface GaapYearCtx {
  readonly asset: AssetRecord;
  readonly year: number;
  readonly priorAccum: bigint;
  readonly remainingDepreciable: bigint;
  readonly activeMonths: number;
}

interface GaapWalk {
  priorAccum: bigint;
  currentDepr: bigint;
  costCents: bigint;
}

/** Calculate one year's GAAP depreciation row for an asset (and its cumulative balance). */
export function computeGaapYear(asset: AssetRecord, targetYear: number): AssetYearDepreciation | null {
  const placed = parseIsoDate(asset.placedInServiceDate);
  if (targetYear < placed.year) return null;
  if (isFullyDisposedBefore(asset, targetYear)) return null;
  const walk = accumulateGaapThroughYear(asset, placed.year, targetYear);
  return buildGaapRow(asset, targetYear, placed.year, walk);
}

function accumulateGaapThroughYear(asset: AssetRecord, placedYear: number, targetYear: number): GaapWalk {
  const walk: GaapWalk = { priorAccum: 0n, currentDepr: 0n, costCents: asset.costCents };
  const disposedYear = disposedYearOf(asset);
  for (let yr = placedYear; yr <= targetYear; yr += 1) {
    scaleGaapWalkIfRetained(asset, walk, yr, disposedYear);
    const yearAsset = gaapAssetForWalk(asset, walk.costCents);
    const depreciableBase = clampNonNegative(yearAsset.costCents - yearAsset.gaap.salvageValueCents);
    const remaining = clampNonNegative(depreciableBase - walk.priorAccum);
    const activeMonths = activeMonthsInYear(asset, yr);
    const rawDepr = computeRawGaapForYear({
      asset: yearAsset, year: yr, priorAccum: walk.priorAccum, remainingDepreciable: remaining, activeMonths,
    });
    const bounded = minBig(rawDepr, remaining);
    if (yr === targetYear) walk.currentDepr = bounded;
    else walk.priorAccum += bounded;
  }
  return walk;
}

function scaleGaapWalkIfRetained(
  asset: AssetRecord,
  walk: GaapWalk,
  yr: number,
  disposedYear: number | null,
): void {
  const bps = retainedBpsAfterYear(asset, yr);
  if (bps >= FULL_DISPOSAL_BPS || disposedYear === null || yr !== disposedYear + 1) return;
  walk.priorAccum = scaleCentsByBps(walk.priorAccum, bps);
  walk.costCents = scaleCentsByBps(asset.costCents, bps);
}

function gaapAssetForWalk(asset: AssetRecord, costCents: bigint): AssetRecord {
  if (costCents === asset.costCents) return asset;
  return {
    ...asset,
    costCents,
    gaap: { ...asset.gaap, salvageValueCents: scaleCentsByBps(asset.gaap.salvageValueCents, retainedAfter(asset)) },
  };
}

function retainedAfter(asset: AssetRecord): bigint {
  return retainedBpsAfterYear(asset, (disposedYearOf(asset) ?? 0) + 1);
}

function buildGaapRow(
  asset: AssetRecord,
  targetYear: number,
  placedYear: number,
  walk: GaapWalk,
): AssetYearDepreciation {
  const endingAccum = walk.priorAccum + walk.currentDepr;
  return {
    assetId: asset.id,
    assetName: asset.name,
    category: asset.category,
    book: 'gaap',
    taxYear: targetYear,
    recoveryYear: targetYear - placedYear + 1,
    propertyClass: asset.propertyClass,
    method: asset.gaap.method,
    convention: 'MM',
    originalCostCents: asset.costCents,
    businessBasisCents: walk.costCents,
    sec179AllowedCents: 0n,
    sec179CarryforwardCents: 0n,
    bonusDepreciationCents: 0n,
    regularDepreciationCents: walk.currentDepr,
    totalCurrentDepreciationCents: walk.currentDepr,
    priorAccumulatedCents: walk.priorAccum,
    endingAccumulatedCents: endingAccum,
    endingAdjustedBasisCents: clampNonNegative(walk.costCents - endingAccum),
    section280FCapApplied: false,
    section280FRecaptureFlag: false,
    sec280fCapCents: 0n,
    deMinimisExpenseCents: 0n,
  };
}

function activeMonthsInYear(asset: AssetRecord, year: number): number {
  const placed = parseIsoDate(asset.placedInServiceDate);
  const startMonth = year === placed.year ? monthOfDate(asset.placedInServiceDate) : 1;
  let endMonth = MONTHS_PER_YEAR;
  if (asset.disposal !== undefined && isFullDisposal(asset)) {
    const disp = parseIsoDate(asset.disposal.disposedDate);
    if (disp.year === year) endMonth = disp.month;
  }
  return Math.max(0, endMonth - startMonth + 1);
}

function computeRawGaapForYear(c: GaapYearCtx): bigint {
  if (c.remainingDepreciable <= 0n || c.activeMonths <= 0) return 0n;
  const { method, usefulLifeYears, salvageValueCents } = c.asset.gaap;
  const depreciableBase = clampNonNegative(c.asset.costCents - salvageValueCents);
  if (method === 'uop') return computeUopForYear(c.asset, c.year, depreciableBase);
  if (method === 'sl') {
    const annual = mulDivHalfUp(depreciableBase, 1n, BigInt(usefulLifeYears));
    return blendPartialDisposalMonths(c, mulDivHalfUp(annual, BigInt(c.activeMonths), MONTHS_PER_YEAR_BIG));
  }
  return blendPartialDisposalMonths(c, computeDdbForYear(c));
}

function blendPartialDisposalMonths(c: GaapYearCtx, fullYearDepr: bigint): bigint {
  const disposedYear = disposedYearOf(c.asset);
  if (disposedYear !== c.year || isFullDisposal(c.asset) || c.asset.disposal === undefined) return fullYearDepr;
  const dispMonth = parseIsoDate(c.asset.disposal.disposedDate).month;
  const placed = parseIsoDate(c.asset.placedInServiceDate);
  const startMonth = c.year === placed.year ? monthOfDate(c.asset.placedInServiceDate) : 1;
  const disposedMonths = Math.max(0, dispMonth - startMonth + 1);
  const shortDepr = mulDivHalfUp(fullYearDepr, BigInt(disposedMonths), BigInt(c.activeMonths));
  const disposedBps = c.asset.disposal.disposedPortionBps;
  return mulBps(fullYearDepr, FULL_DISPOSAL_BPS - disposedBps) + mulBps(shortDepr, disposedBps);
}

function computeUopForYear(asset: AssetRecord, year: number, depreciableBase: bigint): bigint {
  const totalUnits = asset.gaap.totalEstimatedUnits ?? 0;
  const yearUnits = asset.gaap.annualUnits?.[String(year)] ?? 0;
  if (totalUnits <= 0 || yearUnits <= 0) return 0n;
  return mulDivHalfUp(depreciableBase, BigInt(yearUnits), BigInt(totalUnits));
}

function computeDdbForYear(c: GaapYearCtx): bigint {
  const placedYear = parseIsoDate(c.asset.placedInServiceDate).year;
  const life = c.asset.gaap.usefulLifeYears;
  const bookValue = clampNonNegative(c.asset.costCents - c.priorAccum);
  const ddbAnnual = mulDivHalfUp(bookValue, 2n, BigInt(life));
  const remainingYears = Math.max(1, life - (c.year - placedYear));
  const slAnnual = mulDivHalfUp(c.remainingDepreciable, 1n, BigInt(remainingYears));
  const chosenAnnual = slAnnual > ddbAnnual ? slAnnual : ddbAnnual;
  return mulDivHalfUp(chosenAnnual, BigInt(c.activeMonths), MONTHS_PER_YEAR_BIG);
}
