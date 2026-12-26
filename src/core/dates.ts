/**
 * Strict ISO-8601 calendar date utilities (YYYY-MM-DD) for tax years, quarters, and months.
 */
import { fail } from './errors.ts';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parsed calendar date components. */
export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly iso: string;
}

/** Parse and validate a strict YYYY-MM-DD calendar date (rejects impossible dates like 2025-02-30). */
export function parseIsoDate(iso: string): CalendarDate {
  const match = ISO_DATE_RE.exec(iso.trim());
  if (match === null) {
    fail('INVALID_DATE', `Expected YYYY-MM-DD date, got "${iso}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const valid =
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day;
  if (!valid) {
    fail('INVALID_DATE', `Impossible calendar date: "${iso}"`);
  }
  return { year, month, day, iso: iso.trim() };
}

/** Return 1-based calendar quarter (1..4) for a valid ISO date. */
export function quarterOfDate(iso: string): 1 | 2 | 3 | 4 {
  const { month } = parseIsoDate(iso);
  if (month <= 3) return 1;
  if (month <= 6) return 2;
  if (month <= 9) return 3;
  return 4;
}

/** Return 1-based calendar month (1..12) for a valid ISO date. */
export function monthOfDate(iso: string): number {
  return parseIsoDate(iso).month;
}

/** Compare two valid ISO dates: -1 if a < b, 0 if equal, 1 if a > b. */
export function compareIsoDates(a: string, b: string): -1 | 0 | 1 {
  const pa = parseIsoDate(a).iso;
  const pb = parseIsoDate(b).iso;
  if (pa < pb) return -1;
  if (pa > pb) return 1;
  return 0;
}

/** True when the holding period between placedInService and disposal exceeds one calendar year (§1231). */
export function isLongTermHolding(acquiredIso: string, disposedIso: string): boolean {
  const start = parseIsoDate(acquiredIso);
  const end = parseIsoDate(disposedIso);
  if (end.year - start.year > 1) return true;
  if (end.year - start.year < 1) return false;
  if (end.month !== start.month) return end.month > start.month;
  return end.day > start.day;
}
