/**
 * IRS Publication 946 Real Property Mid-Month (MM) Tables:
 * - Table A-6: 27.5-year Residential Rental Property
 * - Table A-7a: 39-year Nonresidential Real Property
 * Rates stored in exact parts-per-million (FULL_RECOVERY_PPM = 100.000%).
 */
import { fail } from '../core/errors.ts';

const RESIDENTIAL_FULL_YEARS = 27;
const NONRESIDENTIAL_FULL_YEARS = 39;
const RESIDENTIAL_EVEN_PPM = 36_360n;
const RESIDENTIAL_ODD_PPM = 36_370n;
const NONRESIDENTIAL_FULL_PPM = 25_640n;
const FULL_RECOVERY_PPM = 1_000_000n;

/** Year-1 Mid-Month ppm rates for 27.5-year residential rental property (months 1..12). */
const RESIDENTIAL_27_5_Y1: readonly bigint[] = [
  34_850n, 31_820n, 28_790n, 25_760n, 22_730n, 19_700n,
  16_670n, 13_640n, 10_610n, 7_580n, 4_550n, 1_520n,
];

/** Year-1 Mid-Month ppm rates for 39-year nonresidential real property (months 1..12). */
const NONRESIDENTIAL_39_Y1: readonly bigint[] = [
  24_610n, 22_470n, 20_330n, 18_190n, 16_050n, 13_910n,
  11_770n, 9_630n, 7_490n, 5_350n, 3_210n, 1_070n,
];

/** Return the full year-by-year ppm rate schedule for 27.5-year residential real property. */
export function getMacrsResidential275Rates(placedMonth: number): readonly bigint[] {
  const y1 = RESIDENTIAL_27_5_Y1[placedMonth - 1];
  if (y1 === undefined) {
    fail('INVALID_DATE', `Invalid placed-in-service month: ${placedMonth}`);
  }
  const rates: bigint[] = [y1];
  let sum = y1;
  for (let yr = 2; yr <= RESIDENTIAL_FULL_YEARS; yr += 1) {
    const rate = yr % 2 === 0 ? RESIDENTIAL_EVEN_PPM : RESIDENTIAL_ODD_PPM;
    rates.push(rate);
    sum += rate;
  }
  const remaining = FULL_RECOVERY_PPM - sum;
  if (remaining <= RESIDENTIAL_EVEN_PPM) {
    rates.push(remaining);
  } else {
    rates.push(RESIDENTIAL_EVEN_PPM);
    rates.push(remaining - RESIDENTIAL_EVEN_PPM);
  }
  return rates;
}

/** Return the full year-by-year ppm rate schedule for 39-year nonresidential real property. */
export function getMacrsNonresidential39Rates(placedMonth: number): readonly bigint[] {
  const y1 = NONRESIDENTIAL_39_Y1[placedMonth - 1];
  if (y1 === undefined) {
    fail('INVALID_DATE', `Invalid placed-in-service month: ${placedMonth}`);
  }
  const rates: bigint[] = [y1];
  let sum = y1;
  for (let yr = 2; yr <= NONRESIDENTIAL_FULL_YEARS; yr += 1) {
    rates.push(NONRESIDENTIAL_FULL_PPM);
    sum += NONRESIDENTIAL_FULL_PPM;
  }
  const remaining = FULL_RECOVERY_PPM - sum;
  if (remaining > 0n) {
    rates.push(remaining);
  }
  return rates;
}
