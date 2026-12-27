/**
 * Exact integer-cent money arithmetic (bigint cents, FM-023).
 * Zero floating-point math anywhere in depreciation, basis, recapture, or GL tie-outs.
 */
import { fail } from './errors.ts';

/** Basis-point denominator: 100.00% = 10_000 bps. */
export const BPS_ONE_HUNDRED = 10_000n;

/** Parts-per-million rate denominator: 100.000% = 1_000_000 ppm. */
export const PPM_ONE_HUNDRED = 1_000_000n;

const MONEY_PATTERN = /^(-?)(?:\$)?(\d+(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/;

/** Parse a dollar string (e.g. "$12,345.67", "-500", "0.5", "($1,234.56)") into exact bigint cents. */
export function parseMoneyToCents(raw: string): bigint {
  const parsed = splitAccountingAmount(raw.trim());
  const match = MONEY_PATTERN.exec(parsed.body);
  if (match === null) {
    fail('INVALID_MONEY', `Invalid dollar amount: "${raw}"`);
  }
  if (parsed.parenNegative && match[1] === '-') {
    fail('INVALID_MONEY', `Invalid dollar amount: "${raw}"`);
  }
  const cents = unsignedCentsFromMatch(match);
  const negative = parsed.parenNegative || match[1] === '-';
  if (!negative || cents === 0n) return cents;
  return -cents;
}

function splitAccountingAmount(trimmed: string): { readonly body: string; readonly parenNegative: boolean } {
  if (!isParenWrapped(trimmed)) return { body: trimmed, parenNegative: false };
  const inner = trimmed.slice(1, -1).trim();
  if (inner.length === 0) fail('INVALID_MONEY', `Invalid dollar amount: "${trimmed}"`);
  return { body: inner, parenNegative: true };
}

function isParenWrapped(trimmed: string): boolean {
  return trimmed.length >= 2 && trimmed.startsWith('(') && trimmed.endsWith(')');
}

function unsignedCentsFromMatch(match: RegExpExecArray): bigint {
  const whole = BigInt((match[2] ?? '0').replaceAll(',', ''));
  const frac = BigInt((match[3] ?? '').padEnd(2, '0'));
  return whole * 100n + frac;
}

/** Format bigint cents into a deterministic fixed-point dollar string (e.g. "$1,234.56"). */
export function formatCents(cents: bigint, withSymbol = true): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, '0');
  const grouped = insertThousands(whole);
  const prefix = negative ? '-' : '';
  const sym = withSymbol ? '$' : '';
  return `${prefix}${sym}${grouped}.${frac}`;
}

function insertThousands(digits: string): string {
  const parts: string[] = [];
  for (let i = digits.length; i > 0; i -= 3) {
    parts.push(digits.slice(Math.max(0, i - 3), i));
  }
  return parts.reverse().join(',');
}

/** Format bigint cents as a plain decimal string without commas or currency symbol. */
export function centsToDecimalString(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

/** Multiply cents by a rational (num / den) with half-up rounding away from zero. */
export function mulDivHalfUp(cents: bigint, num: bigint, den: bigint): bigint {
  if (den <= 0n) fail('INVALID_RATE', 'Denominator must be positive');
  const negative = (cents < 0n) !== (num < 0n);
  const absProduct = (cents < 0n ? -cents : cents) * (num < 0n ? -num : num);
  const quotient = (absProduct + den / 2n) / den;
  return negative ? -quotient : quotient;
}

/** Multiply cents by a rate in parts-per-million (1_000_000n = 100%). */
export function mulPpm(cents: bigint, ppm: bigint): bigint {
  return mulDivHalfUp(cents, ppm, PPM_ONE_HUNDRED);
}

/** Multiply cents by basis points (10_000n = 100%). */
export function mulBps(cents: bigint, bps: bigint): bigint {
  return mulDivHalfUp(cents, bps, BPS_ONE_HUNDRED);
}

/** Minimum of two bigint values. */
export function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

/** Maximum of two bigint values. */
export function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

/** Clamp a bigint amount to [0n, max]. */
export function clampNonNegative(value: bigint, upperBound?: bigint): bigint {
  const floor = value < 0n ? 0n : value;
  return upperBound !== undefined && floor > upperBound ? upperBound : floor;
}

/** Assert a bigint dollar-cent amount is non-negative. */
export function assertNonNegativeCents(cents: bigint, label: string): bigint {
  if (cents < 0n) fail('INVALID_MONEY', `${label} cannot be negative`);
  return cents;
}
