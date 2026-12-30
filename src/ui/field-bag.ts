/**
 * Shared UI field-bag readers and percent/cents formatters. No floating-point math.
 */
import { fail } from '../core/errors.ts';
import { BPS_ONE_HUNDRED } from '../core/money.ts';

const PERCENT_PATTERN = /^(\d{1,3})(?:\.(\d{1,2}))?%?$/;

/** Loose field bag from JSON or urlencoded form bodies. */
export type UiFieldBag = Readonly<Record<string, unknown>>;

/** Read a trimmed string field, stringifying numbers and booleans. */
export function fieldOf(fields: UiFieldBag, key: string, fallback = ''): string {
  const raw = fields[key];
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'bigint') return String(raw).trim();
  return fallback;
}

/** True when a checkbox, JSON boolean, or "true"/"on"/"1" flag is set. */
export function flagOf(fields: UiFieldBag, key: string): boolean {
  const raw = fields[key];
  if (raw === true) return true;
  if (typeof raw !== 'string') return false;
  const value = raw.trim().toLowerCase();
  return value === 'true' || value === 'on' || value === '1' || value === 'yes';
}

/** Parse a 0–100 percent string into basis points without floating-point math. */
export function parsePercentToBps(raw: string, label: string): bigint {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return BPS_ONE_HUNDRED;
  const match = PERCENT_PATTERN.exec(trimmed);
  if (match === null) fail('INVALID_RATE', `${label} must be a percent from 0 to 100`);
  const whole = BigInt(match[1] ?? '0');
  const frac = BigInt((match[2] ?? '').padEnd(2, '0'));
  const bps = whole * 100n + frac;
  if (bps > BPS_ONE_HUNDRED) fail('INVALID_RATE', `${label} must be a percent from 0 to 100`);
  return bps;
}

/** Format bigint cents as a plain decimal string for form inputs. */
export function centsField(cents: bigint): string {
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  return whole.toString() + '.' + frac;
}

/** Format basis points as a percent string with two decimals. */
export function bpsToPercent(bps: bigint): string {
  const whole = bps / 100n;
  const frac = (bps % 100n).toString().padStart(2, '0');
  return whole.toString() + '.' + frac;
}
