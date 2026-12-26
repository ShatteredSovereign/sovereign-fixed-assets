/**
 * CSV/JSON Migration Importer & Exporter.
 * Supports Sovereign CSV, Asset Keeper Pro CSV, and Fixed Assets CS CSV exports.
 * Fails closed on invalid rows (FM-001) and prevents formula injection on export (FM-016).
 */
import { parseCsv, serializeCsv } from '../core/csv.ts';
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { BPS_ONE_HUNDRED, centsToDecimalString, parseMoneyToCents } from '../core/money.ts';
import { SUPPORTED_MACRS_CLASSES } from '../engine/asset-validation.ts';
import type { AssetCategory, AssetRecord, PropertyClass } from '../engine/types.ts';
import {
  importQuickBooksFixedAssetCsv,
  type QuickBooksImportWarning,
} from './quickbooks-csv.ts';
import { isQuickBooksFixedAssetCsv } from './quickbooks-parse.ts';

/** Supported CSV import dialects. */
export type CsvImportFormat = 'auto' | 'sovereign' | 'asset-keeper' | 'fixed-assets-cs' | 'quickbooks-csv';

/** CSV import payload including review warnings (QuickBooks ambiguous rows). */
export interface CsvImportDetailedResult {
  readonly assets: readonly AssetRecord[];
  readonly warnings: readonly QuickBooksImportWarning[];
}

const VALID_CLASSES = new Set<number>(SUPPORTED_MACRS_CLASSES);

const VALID_CATEGORIES = new Set<AssetCategory>([
  'computers',
  'machinery-equipment',
  'furniture-fixtures',
  'vehicles',
  'land-improvements',
  'residential-building',
  'commercial-building',
  'leasehold-improvements',
  'other',
]);

interface ColumnMap {
  readonly id: number;
  readonly name: number;
  readonly category: number;
  readonly date: number;
  readonly cost: number;
  readonly propertyClass: number;
  readonly sec179: number;
  readonly salvage: number;
  readonly gaapLife: number;
  readonly bizUse: number;
}

/** Import fixed assets from CSV text (auto-detecting Sovereign, Asset Keeper Pro, Fixed Assets CS, or QuickBooks). */
export function importAssetsFromCsv(
  csvText: string,
  format: CsvImportFormat = 'auto',
): readonly AssetRecord[] {
  return importAssetsFromCsvDetailed(csvText, format).assets;
}

/** Import CSV assets and return review warnings for low-confidence QuickBooks rows. */
export function importAssetsFromCsvDetailed(
  csvText: string,
  format: CsvImportFormat = 'auto',
): CsvImportDetailedResult {
  if (useQuickBooksImporter(csvText, format)) return importQuickBooksFixedAssetCsv(csvText);
  return { assets: importLegacyCsv(csvText, format), warnings: [] };
}

function useQuickBooksImporter(csvText: string, format: CsvImportFormat): boolean {
  return format === 'quickbooks-csv' || (format === 'auto' && looksLikeQuickBooks(csvText));
}

function importLegacyCsv(csvText: string, format: CsvImportFormat): readonly AssetRecord[] {
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    fail('UNSUPPORTED_CSV', 'CSV must include a header row and at least one asset row');
  }
  const headerRow = rows[0] ?? [];
  const headers = headerRow.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const cols = resolveColumnMap(headers, format);
  const imported: AssetRecord[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    imported.push(parseAssetRow(rows[i] ?? [], cols, i));
  }
  return imported;
}

function looksLikeQuickBooks(csvText: string): boolean {
  const rows = parseCsv(csvText);
  for (const row of rows) {
    const headers = row.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (isQuickBooksFixedAssetCsv(headers)) return true;
  }
  return false;
}

/** Export fixed assets to formula-safe Sovereign CSV format. */
export function exportAssetsToCsv(assets: readonly AssetRecord[]): string {
  const headers = [
    'asset_id', 'name', 'category', 'placed_in_service', 'cost',
    'property_class', 'tax_method', 'sec_179', 'bonus_opt_out',
    'listed_property', 'business_use_pct', 'gaap_method', 'gaap_life', 'salvage_value',
  ];
  const rows = assets.map((a) => [
    a.id,
    a.name,
    a.category,
    a.placedInServiceDate,
    centsToDecimalString(a.costCents),
    String(a.propertyClass),
    a.taxMethod,
    centsToDecimalString(a.sec179RequestedCents),
    a.bonusOptOut ? 'true' : 'false',
    a.listedProperty,
    centsToDecimalString(a.businessUseBps),
    a.gaap.method,
    String(a.gaap.usefulLifeYears),
    centsToDecimalString(a.gaap.salvageValueCents),
  ]);
  return serializeCsv(headers, rows);
}

function findHeader(headers: readonly string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias);
    if (idx >= 0) return idx;
  }
  return -1;
}

function resolveColumnMap(headers: readonly string[], format: CsvImportFormat): ColumnMap {
  const id = findHeader(headers, ['assetid', 'assetnumber', 'assetno', 'sysno', 'id']);
  const name = findHeader(headers, ['name', 'description', 'assetdescription', 'assetname']);
  const date = findHeader(headers, ['placedinservice', 'dateinservice', 'dateacquired', 'inservicedate', 'pisdate']);
  const cost = findHeader(headers, ['cost', 'costbasis', 'taxcost', 'acquisitioncost', 'originalcost']);
  const propertyClass = findHeader(headers, ['propertyclass', 'taxlife', 'macrslife', 'recoveryperiod', 'life']);

  if (name < 0 || date < 0 || cost < 0) {
    fail('UNSUPPORTED_CSV', `Missing required CSV columns (name/description, placed_in_service, cost) for format "${format}"`);
  }
  return {
    id,
    name,
    category: findHeader(headers, ['category', 'assetclass', 'group', 'type']),
    date,
    cost,
    propertyClass,
    sec179: findHeader(headers, ['sec179', 'section179', 's179', '179expense']),
    salvage: findHeader(headers, ['salvagevalue', 'salvage', 'booksalvage']),
    gaapLife: findHeader(headers, ['gaaplife', 'booklife', 'usefullife']),
    bizUse: findHeader(headers, ['businessusepct', 'bususe', 'businessuse']),
  };
}

function cellAt(row: readonly string[], idx: number, fallback = ''): string {
  if (idx < 0) return fallback;
  const val = (row[idx] ?? '').trim();
  return val.length > 0 ? val : fallback;
}

function parseAssetRow(row: readonly string[], cols: ColumnMap, rowIndex: number): AssetRecord {
  const name = cellAt(row, cols.name);
  if (name.length === 0) fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: asset name is required`);
  const id = cellAt(row, cols.id, `AST-${String(rowIndex).padStart(4, '0')}`);
  const propertyClass = parsePropertyClass(cellAt(row, cols.propertyClass, '5'));
  const category = normalizeCategory(cellAt(row, cols.category));

  return {
    id,
    name,
    category,
    placedInServiceDate: normalizeImportDate(cellAt(row, cols.date)),
    costCents: parseMoneyToCents(cellAt(row, cols.cost, '0')),
    propertyClass,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: parseMoneyToCents(cellAt(row, cols.sec179, '0')),
    bonusOptOut: false,
    listedProperty: category === 'vehicles' ? 'passenger-auto' : 'none',
    businessUseBps: parseBizUseBps(cellAt(row, cols.bizUse)),
    gaap: {
      method: 'sl',
      usefulLifeYears: parsePositiveInt(cellAt(row, cols.gaapLife), Math.ceil(propertyClass)),
      salvageValueCents: parseMoneyToCents(cellAt(row, cols.salvage, '0')),
    },
  };
}

function normalizeImportDate(raw: string): string {
  const trimmed = raw.trim();
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slash !== null) {
    const mm = (slash[1] ?? '').padStart(2, '0');
    const dd = (slash[2] ?? '').padStart(2, '0');
    const yyyy = slash[3] ?? '';
    return parseIsoDate(`${yyyy}-${mm}-${dd}`).iso;
  }
  return parseIsoDate(trimmed).iso;
}

function parsePropertyClass(raw: string): PropertyClass {
  const num = Number(raw.trim());
  if (!VALID_CLASSES.has(num)) {
    fail('UNSUPPORTED_CSV', `Unsupported MACRS property class: "${raw}"`);
  }
  return num as PropertyClass;
}

function normalizeCategory(raw: string): AssetCategory {
  const cleaned = raw.trim().toLowerCase().replace(/[\s_]+/g, '-') as AssetCategory;
  return VALID_CATEGORIES.has(cleaned) ? cleaned : 'other';
}

function parsePositiveInt(raw: string, fallback: number): number {
  if (raw.trim().length === 0) return fallback;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseBizUseBps(raw: string): bigint {
  const trimmed = raw.trim().replace(/%$/, '');
  if (trimmed.length === 0) return BPS_ONE_HUNDRED;
  const cents = parseMoneyToCents(trimmed);
  return cents > BPS_ONE_HUNDRED ? BPS_ONE_HUNDRED : cents < 0n ? 0n : cents;
}
