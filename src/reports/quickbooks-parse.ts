/**
 * Header, date, and money parsing for QuickBooks Fixed Asset List CSV exports.
 */
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents, BPS_ONE_HUNDRED, parseMoneyToCents } from '../core/money.ts';

/** Resolved QuickBooks CSV column indexes (-1 when absent). */
export interface QbColumns {
  readonly name: number;
  readonly description: number;
  readonly date: number;
  readonly cost: number;
  readonly accum: number;
  readonly disposalDate: number;
  readonly salePrice: number;
  readonly category: number;
  readonly life: number;
  readonly method: number;
  readonly id: number;
  readonly businessUse: number;
}

const NAME_ALIASES = ['assetname', 'item', 'name', 'asset'];
const DATE_ALIASES = ['purchasedate', 'dateacquired', 'acquisitiondate', 'date'];
const COST_ALIASES = ['purchasecost', 'cost', 'costbasis', 'originalcost'];
const MAX_QB_SLUG_CHARS = 32;
const QB_HINTS = [
  'purchasecost', 'purchasedescription', 'accumulateddepreciation', 'priordepreciation',
  'assetaccount', 'dateacquired', 'purchasedate', 'assettype', 'usefullife', 'recoveryperiod',
  'disposaldate', 'saledate', 'saleprice',
];

/** True when headers look like a QuickBooks Fixed Asset List export. */
export function isQuickBooksFixedAssetCsv(headers: readonly string[]): boolean {
  const name = findHeader(headers, NAME_ALIASES) >= 0;
  const cost = findHeader(headers, COST_ALIASES) >= 0;
  if (!name || !cost) return false;
  if (findHeader(headers, QB_HINTS) >= 0) return true;
  const date = findHeader(headers, DATE_ALIASES) >= 0;
  const extra = findHeader(headers, ['category', 'type', 'method', 'life']) >= 0;
  return date && extra;
}

/** Locate the header row, skipping QuickBooks title lines. */
export function findHeaderRow(rows: readonly (readonly string[])[]): number {
  for (let i = 0; i < rows.length; i += 1) {
    const headers = (rows[i] ?? []).map(normalizeHeader);
    if (findHeader(headers, NAME_ALIASES) >= 0 && findHeader(headers, COST_ALIASES) >= 0) return i;
  }
  return -1;
}

/** Map normalized headers onto QuickBooks column indexes. */
export function resolveQbColumns(headers: readonly string[]): QbColumns {
  const name = findHeader(headers, NAME_ALIASES);
  const date = findHeader(headers, DATE_ALIASES);
  const cost = findHeader(headers, COST_ALIASES);
  if (name < 0 || date < 0 || cost < 0) {
    fail('UNSUPPORTED_CSV', 'QuickBooks CSV missing required columns (Asset Name/Item, Purchase Date/Date Acquired, Purchase Cost/Cost)');
  }
  return {
    name,
    description: findHeader(headers, ['purchasedescription', 'description', 'memo']),
    date,
    cost,
    accum: findHeader(headers, ['accumulateddepreciation', 'priordepreciation', 'accumdepr', 'deprtodate']),
    disposalDate: findHeader(headers, ['disposaldate', 'saledate', 'datedisposed', 'datesold']),
    salePrice: findHeader(headers, ['saleprice', 'salesprice', 'proceeds', 'sellingprice']),
    category: findHeader(headers, ['assettype', 'category', 'type', 'account']),
    life: findHeader(headers, ['usefullife', 'recoveryperiod', 'life', 'macrslife']),
    method: findHeader(headers, ['method', 'depreciationmethod', 'deprmethod']),
    id: findHeader(headers, ['assetid', 'assetnumber', 'itemid', 'id']),
    businessUse: findHeader(headers, ['businessuse', 'businessusepct', 'businessusepercent', 'business', 'bususe', 'bususepct']),
  };
}

/** Normalize a CSV header for alias matching. */
export function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Read a trimmed cell, returning fallback when missing or blank. */
export function cellAt(row: readonly string[], idx: number, fallback = ''): string {
  if (idx < 0) return fallback;
  const val = (row[idx] ?? '').trim();
  return val.length > 0 ? val : fallback;
}

/** True for QuickBooks total/summary rows that should be skipped. */
export function isSummaryName(name: string): boolean {
  const cleaned = name.trim().toLowerCase();
  return cleaned === 'total' || cleaned.startsWith('total ');
}

/** Parse a QuickBooks date cell or fail closed. */
export function parseQbDate(raw: string, rowIndex: number, label: string): string {
  if (raw.trim().length === 0) fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: ${label} is required`);
  try {
    return normalizeQbDate(raw);
  } catch {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: malformed ${label} "${raw}"`);
  }
}

/** Parse a non-negative money cell or fail closed. */
export function parseNonNegativeMoney(raw: string, rowIndex: number, label: string): bigint {
  let cents: bigint;
  try {
    cents = parseMoneyToCents(raw);
  } catch {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: malformed ${label} "${raw}"`);
  }
  if (cents < 0n) fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: ${label} cannot be negative`);
  return assertNonNegativeCents(cents, label);
}

/** Parse an optional money cell; blank returns null. */
export function parseOptionalMoney(raw: string, rowIndex: number, label: string): bigint | null {
  if (raw.trim().length === 0) return null;
  return parseNonNegativeMoney(raw, rowIndex, label);
}

const BIZ_USE_PATTERN = /^(\d+)(?:\.(\d+))?%?$/;
const BPS_PER_PERCENT = 100n;
const FRACTION_BPS_DIGITS = 4;
const PERCENT_BPS_DIGITS = 2;

/**
 * Parse QuickBooks business-use percent into basis points.
 * Blank/omitted cells default to 100%. Accepts `75%`, `75`, `0.75`, and `0%`.
 * Fail-closed unless `0 <= pct <= 100`. Zero is a personal/non-business asset.
 */
export function parseBusinessUseBps(raw: string, rowIndex: number): bigint {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return BPS_ONE_HUNDRED;
  const parsed = parseBizUseToken(trimmed, rowIndex);
  const bps = businessUseToBps(parsed, rowIndex);
  if (bps < 0n || bps > BPS_ONE_HUNDRED) {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: business-use percentage must be between 0 and 100`);
  }
  return bps;
}

function parseBizUseToken(
  trimmed: string,
  rowIndex: number,
): { readonly whole: bigint; readonly frac: string; readonly percentMarked: boolean } {
  if (trimmed.startsWith('-')) {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: business-use percentage cannot be negative`);
  }
  const match = BIZ_USE_PATTERN.exec(trimmed);
  if (match === null) {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: malformed business-use percentage "${trimmed}"`);
  }
  return { whole: BigInt(match[1] ?? '0'), frac: match[2] ?? '', percentMarked: trimmed.endsWith('%') };
}

function businessUseToBps(
  parsed: { readonly whole: bigint; readonly frac: string; readonly percentMarked: boolean },
  rowIndex: number,
): bigint {
  if (parsed.percentMarked || !isUnitInterval(parsed.whole, parsed.frac)) {
    return percentDigitsToBps(parsed.whole, parsed.frac, rowIndex);
  }
  return fractionDigitsToBps(parsed.whole, parsed.frac, rowIndex);
}

function isUnitInterval(whole: bigint, frac: string): boolean {
  if (whole === 0n) return true;
  if (whole !== 1n) return false;
  return frac.length === 0 || /^0+$/.test(frac);
}

function percentDigitsToBps(whole: bigint, frac: string, rowIndex: number): bigint {
  assertFracDigits(frac, PERCENT_BPS_DIGITS, rowIndex);
  return whole * BPS_PER_PERCENT + BigInt((frac + '00').slice(0, PERCENT_BPS_DIGITS));
}

function fractionDigitsToBps(whole: bigint, frac: string, rowIndex: number): bigint {
  assertFracDigits(frac, FRACTION_BPS_DIGITS, rowIndex);
  return whole * BPS_ONE_HUNDRED + BigInt((frac + '0000').slice(0, FRACTION_BPS_DIGITS));
}

function assertFracDigits(frac: string, maxDigits: number, rowIndex: number): void {
  if (frac.length > maxDigits) {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: business-use percentage has too many decimal places`);
  }
}

/** Build a stable QuickBooks asset id from name and placed-in-service date. */
export function defaultQuickBooksAssetId(name: string, date: string, rowIndex: number): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, MAX_QB_SLUG_CHARS);
  const stem = slug.length > 0 ? slug : 'asset';
  return `QB-${stem}-${date.replaceAll('-', '')}-${String(rowIndex)}`;
}

function findHeader(headers: readonly string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx >= 0) return idx;
  }
  return -1;
}

function normalizeQbDate(raw: string): string {
  const trimmed = raw.trim();
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slash !== null) {
    const mm = (slash[1] ?? '').padStart(2, '0');
    const dd = (slash[2] ?? '').padStart(2, '0');
    return parseIsoDate(`${slash[3] ?? ''}-${mm}-${dd}`).iso;
  }
  return parseIsoDate(trimmed).iso;
}
