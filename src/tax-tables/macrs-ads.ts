/**
 * IRS Publication 946 Alternative Depreciation System (ADS) Straight-Line
 * and AMT 150% Declining Balance (switching to Straight-Line) deterministic rate generators.
 */
import { fail } from '../core/errors.ts';
import { mulDivHalfUp, PPM_ONE_HUNDRED } from '../core/money.ts';

const MAX_ADS_YEARS = 50;
const HALF_MONTHS_DEN = 24n;
const HALF_MONTHS_TOP = 25;

/** Compute Year-1 convention factor (num/den) for ADS or AMT. */
function yearOneFactor(
  convention: 'HY' | 'MQ' | 'MM',
  quarterOrMonth: number,
): readonly [bigint, bigint] {
  if (convention === 'HY') return [1n, 2n];
  if (convention === 'MQ') {
    const q = Math.min(4, Math.max(1, quarterOrMonth));
    return [BigInt(9 - 2 * q), 8n];
  }
  const m = Math.min(12, Math.max(1, quarterOrMonth));
  return [BigInt(HALF_MONTHS_TOP - 2 * m), HALF_MONTHS_DEN];
}

/**
 * Generate exact year-by-year ADS Straight-Line rates in ppm summing to 1_000_000n.
 * Supports integer recovery periods (e.g. 5, 7, 10, 12, 15, 20, 30, 40 years).
 */
export function getMacrsAdsRates(
  recoveryYears: number,
  convention: 'HY' | 'MQ' | 'MM',
  quarterOrMonth: number,
): readonly bigint[] {
  if (!Number.isInteger(recoveryYears) || recoveryYears < 1 || recoveryYears > MAX_ADS_YEARS) {
    fail('INVALID_RATE', `ADS recovery years must be an integer 1..50, got ${recoveryYears}`);
  }
  const [fNum, fDen] = yearOneFactor(convention, quarterOrMonth);
  const fullYearPpm = mulDivHalfUp(PPM_ONE_HUNDRED, 1n, BigInt(recoveryYears));
  const y1 = mulDivHalfUp(fullYearPpm, fNum, fDen);
  const rates: bigint[] = [y1];
  let sum = y1;
  for (let yr = 2; yr <= recoveryYears; yr += 1) {
    const r = sum + fullYearPpm > PPM_ONE_HUNDRED ? PPM_ONE_HUNDRED - sum : fullYearPpm;
    rates.push(r);
    sum += r;
  }
  if (sum < PPM_ONE_HUNDRED) {
    rates.push(PPM_ONE_HUNDRED - sum);
  }
  return rates;
}

/**
 * Generate 150% Declining Balance switching to Straight-Line rates in ppm for AMT books.
 * Uses exact integer arithmetic and closes any rounding residual in the final year.
 */
export function getAmt150DbRates(
  recoveryYears: number,
  convention: 'HY' | 'MQ' | 'MM',
  quarterOrMonth: number,
): readonly bigint[] {
  if (!Number.isInteger(recoveryYears) || recoveryYears < 1 || recoveryYears > MAX_ADS_YEARS) {
    fail('INVALID_RATE', `AMT recovery years must be an integer 1..50, got ${recoveryYears}`);
  }
  const [fNum, fDen] = yearOneFactor(convention, quarterOrMonth);
  const rates: bigint[] = [];
  let remaining = PPM_ONE_HUNDRED;
  const totalSlots = recoveryYears + 1;

  for (let yr = 1; yr <= totalSlots && remaining > 0n; yr += 1) {
    const r = computeAmtYearRate({ yr, recoveryYears, remaining, fNum, fDen });
    rates.push(r);
    remaining -= r;
  }
  return rates;
}

interface AmtYearCtx {
  readonly yr: number;
  readonly recoveryYears: number;
  readonly remaining: bigint;
  readonly fNum: bigint;
  readonly fDen: bigint;
}

function computeAmtYearRate(c: AmtYearCtx): bigint {
  const { yr, recoveryYears, remaining, fNum, fDen } = c;
  if (yr > recoveryYears) return remaining;
  const life = BigInt(recoveryYears);
  if (yr === 1) {
    const dbFull = mulDivHalfUp(remaining, 3n, 2n * life);
    return mulDivHalfUp(dbFull, fNum, fDen);
  }
  const dbRate = mulDivHalfUp(remaining, 3n, 2n * life);
  const remLifeNum = life * fDen - fNum - BigInt(yr - 2) * fDen;
  const slRate = remLifeNum <= fDen ? remaining : mulDivHalfUp(remaining, fDen, remLifeNum);
  const chosen = slRate > dbRate ? slRate : dbRate;
  return chosen > remaining ? remaining : chosen;
}
