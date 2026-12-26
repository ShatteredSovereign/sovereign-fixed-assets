/**
 * GAAP Book Depreciation Engine: Straight-Line (SL), Double-Declining Balance (DDB
 * with automatic switch to SL), and Units of Production (UOP).
 * Uses exact integer cents and never depreciates below salvage value.
 */
import { monthOfDate, parseIsoDate } from '../core/dates.ts';
import { clampNonNegative, minBig, mulDivHalfUp } from '../core/money.ts';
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

/** Calculate one year's GAAP depreciation row for an asset (and its cumulative balance). */
export function computeGaapYear(asset: AssetRecord, targetYear: number): AssetYearDepreciation | null {
  const placed = parseIsoDate(asset.placedInServiceDate);
  if (targetYear < placed.year) return null;
  const disposedYear = asset.disposal !== undefined ? parseIsoDate(asset.disposal.disposedDate).year : null;
  if (disposedYear !== null && targetYear > disposedYear) return null;

  const depreciableBase = clampNonNegative(asset.costCents - asset.gaap.salvageValueCents);
  let priorAccum = 0n;
  let currentDepr = 0n;

  for (let yr = placed.year; yr <= targetYear; yr += 1) {
    const remaining = clampNonNegative(depreciableBase - priorAccum);
    const activeMonths = activeMonthsInYear(asset, yr);
    const rawDepr = computeRawGaapForYear({ asset, year: yr, priorAccum, remainingDepreciable: remaining, activeMonths });
    const bounded = minBig(rawDepr, remaining);
    if (yr === targetYear) currentDepr = bounded;
    else priorAccum += bounded;
  }

  const endingAccum = priorAccum + currentDepr;
  return {
    assetId: asset.id,
    assetName: asset.name,
    category: asset.category,
    book: 'gaap',
    taxYear: targetYear,
    recoveryYear: targetYear - placed.year + 1,
    propertyClass: asset.propertyClass,
    method: asset.gaap.method,
    convention: 'MM',
    originalCostCents: asset.costCents,
    businessBasisCents: asset.costCents,
    sec179AllowedCents: 0n,
    sec179CarryforwardCents: 0n,
    bonusDepreciationCents: 0n,
    regularDepreciationCents: currentDepr,
    totalCurrentDepreciationCents: currentDepr,
    priorAccumulatedCents: priorAccum,
    endingAccumulatedCents: endingAccum,
    endingAdjustedBasisCents: clampNonNegative(asset.costCents - endingAccum),
    section280FCapApplied: false,
    section280FRecaptureFlag: false,
    sec280fCapCents: 0n,
  };
}

function activeMonthsInYear(asset: AssetRecord, year: number): number {
  const placed = parseIsoDate(asset.placedInServiceDate);
  const startMonth = year === placed.year ? monthOfDate(asset.placedInServiceDate) : 1;
  let endMonth = MONTHS_PER_YEAR;
  if (asset.disposal !== undefined) {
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
    return mulDivHalfUp(annual, BigInt(c.activeMonths), MONTHS_PER_YEAR_BIG);
  }
  return computeDdbForYear(c);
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
