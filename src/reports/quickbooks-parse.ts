/**
 * Header, date, and money parsing for QuickBooks Fixed Asset List CSV exports.
 */
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { assertNonNegativeCents, parseMoneyToCents } from '../core/money.ts';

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
