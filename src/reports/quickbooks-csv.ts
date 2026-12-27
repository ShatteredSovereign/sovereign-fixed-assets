/**
 * QuickBooks Desktop/Online Fixed Asset Item List / Asset Register CSV importer.
 * Fails closed on malformed dates and negative costs. Ambiguous category rows
 * import with explicit review warnings rather than silent MACRS guesses.
 */
import { parseCsv } from '../core/csv.ts';
import { compareIsoDates } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetRecord, DisposalEvent } from '../engine/types.ts';
import { mapQuickBooksCategory, mapQuickBooksMethod } from './quickbooks-map.ts';
import {
  cellAt,
  defaultQuickBooksAssetId,
  findHeaderRow,
  isSummaryName,
  normalizeHeader,
  parseBusinessUseBps,
  parseNonNegativeMoney,
  parseOptionalMoney,
  parseQbDate,
  resolveQbColumns,
  type QbColumns,
} from './quickbooks-parse.ts';

/** Review warning emitted for a QuickBooks CSV row that still imported. */
export interface QuickBooksImportWarning {
  readonly row: number;
  readonly assetId: string;
  readonly code: 'LOW_CONFIDENCE_CATEGORY' | 'ACCUM_TIEOUT' | 'DISPOSED_MISSING_PRICE' | 'ZERO_BUSINESS_USE';
  readonly message: string;
}

/** Parsed QuickBooks Fixed Asset CSV plus review warnings. */
export interface QuickBooksImportResult {
  readonly assets: readonly AssetRecord[];
  readonly warnings: readonly QuickBooksImportWarning[];
}

/** Import QuickBooks Fixed Asset List / Asset Register CSV text. */
export function importQuickBooksFixedAssetCsv(csvText: string, asOfYear = new Date().getUTCFullYear()): QuickBooksImportResult {
  const rows = parseCsv(csvText);
  const headerIdx = findHeaderRow(rows);
  if (headerIdx < 0 || headerIdx >= rows.length - 1) {
    fail('UNSUPPORTED_CSV', 'QuickBooks CSV must include a header row and at least one asset row');
  }
  const headers = (rows[headerIdx] ?? []).map(normalizeHeader);
  const cols = resolveQbColumns(headers);
  const acc: { assets: AssetRecord[]; warnings: QuickBooksImportWarning[] } = { assets: [], warnings: [] };
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    ingestRow(rows[i] ?? [], cols, { rowIndex: i, asOfYear, acc });
  }
  if (acc.assets.length === 0) fail('UNSUPPORTED_CSV', 'QuickBooks CSV contained no asset rows');
  return acc;
}

function ingestRow(
  row: readonly string[],
  cols: QbColumns,
  ctx: {
    readonly rowIndex: number;
    readonly asOfYear: number;
    readonly acc: { assets: AssetRecord[]; warnings: QuickBooksImportWarning[] };
  },
): void {
  const name = cellAt(row, cols.name);
  if (name.length === 0 || isSummaryName(name)) return;
  const parsed = parseQbAsset(row, cols, ctx.rowIndex, name);
  ctx.acc.assets.push(parsed.asset);
  ctx.acc.warnings.push(...parsed.warnings);
  const tie = accumTieOutWarning(parsed.asset, ctx.rowIndex, ctx.asOfYear);
  if (tie !== null) ctx.acc.warnings.push(tie);
}

function parseQbAsset(
  row: readonly string[],
  cols: QbColumns,
  rowIndex: number,
  name: string,
): { readonly asset: AssetRecord; readonly warnings: readonly QuickBooksImportWarning[] } {
  const date = parseQbDate(cellAt(row, cols.date), rowIndex, 'purchase/acquired date');
  const id = cellAt(row, cols.id, defaultQuickBooksAssetId(name, date, rowIndex));
  const costCents = parseNonNegativeMoney(cellAt(row, cols.cost, '0'), rowIndex, 'cost');
  const mapping = mapQuickBooksCategory(cellAt(row, cols.category), cellAt(row, cols.life));
  const method = mapQuickBooksMethod(cellAt(row, cols.method));
  const accum = parseOptionalMoney(cellAt(row, cols.accum), rowIndex, 'accumulated depreciation');
  assertAccumNotOverCost(accum, costCents, rowIndex);
  const disposal = parseDisposal(row, cols, rowIndex, date);
  const businessUseBps = parseBusinessUseBps(cellAt(row, cols.businessUse), rowIndex);
  const warnings = collectRowWarnings({ mapping, disposal, rowIndex, id, businessUseBps });
  return { asset: buildAsset(row, cols, { id, name, date, costCents, mapping, method, accum, disposal, businessUseBps }), warnings };
}

function buildAsset(
  row: readonly string[],
  cols: QbColumns,
  fields: {
    readonly id: string;
    readonly name: string;
    readonly date: string;
    readonly costCents: bigint;
    readonly mapping: ReturnType<typeof mapQuickBooksCategory>;
    readonly method: ReturnType<typeof mapQuickBooksMethod>;
    readonly accum: bigint | null;
    readonly disposal: DisposalEvent | undefined;
    readonly businessUseBps: bigint;
  },
): AssetRecord {
  const description = cellAt(row, cols.description);
  return {
    id: fields.id,
    name: fields.name,
    ...(description.length > 0 ? { description } : {}),
    category: fields.mapping.category,
    placedInServiceDate: fields.date,
    acquisitionDate: fields.date,
    costCents: fields.costCents,
    propertyClass: fields.mapping.propertyClass,
    taxMethod: fields.method.taxMethod,
    ...(fields.mapping.convention === 'MM' ? { conventionOverride: fields.mapping.convention } : {}),
    sec179RequestedCents: 0n,
    bonusOptOut: false,
    listedProperty: fields.mapping.category === 'vehicles' ? 'passenger-auto' : 'none',
    businessUseBps: fields.businessUseBps,
    gaap: { method: 'sl', usefulLifeYears: Math.ceil(fields.mapping.propertyClass), salvageValueCents: 0n },
    ...(fields.accum !== null ? { priorAccumulatedCents: fields.accum } : {}),
    ...(fields.disposal !== undefined ? { disposal: fields.disposal } : {}),
  };
}

function collectRowWarnings(input: {
  readonly mapping: ReturnType<typeof mapQuickBooksCategory>;
  readonly disposal: DisposalEvent | undefined;
  readonly rowIndex: number;
  readonly id: string;
  readonly businessUseBps: bigint;
}): QuickBooksImportWarning[] {
  const warnings: QuickBooksImportWarning[] = [];
  if (input.mapping.confidence === 'low') {
    warnings.push({
      row: input.rowIndex + 1,
      assetId: input.id,
      code: 'LOW_CONFIDENCE_CATEGORY',
      message: input.mapping.reason,
    });
  }
  if (input.disposal !== undefined && input.disposal.proceedsCents === 0n) {
    warnings.push({
      row: input.rowIndex + 1,
      assetId: input.id,
      code: 'DISPOSED_MISSING_PRICE',
      message: 'Disposal date present without a sale price; proceeds defaulted to $0.00 for review',
    });
  }
  if (input.businessUseBps === 0n) {
    warnings.push({
      row: input.rowIndex + 1,
      assetId: input.id,
      code: 'ZERO_BUSINESS_USE',
      message: '0% business use; imported as a non-business personal asset with $0.00 depreciable basis',
    });
  }
  return warnings;
}

function parseDisposal(
  row: readonly string[],
  cols: QbColumns,
  rowIndex: number,
  placed: string,
): DisposalEvent | undefined {
  const rawDate = cellAt(row, cols.disposalDate);
  if (rawDate.length === 0) return undefined;
  const disposedDate = parseQbDate(rawDate, rowIndex, 'disposal/sale date');
  if (compareIsoDates(disposedDate, placed) < 0) {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: disposal date ${disposedDate} precedes placed-in-service ${placed}`);
  }
  const priceRaw = cellAt(row, cols.salePrice);
  const proceedsCents = priceRaw.length === 0 ? 0n : parseNonNegativeMoney(priceRaw, rowIndex, 'sale price');
  return {
    disposedDate,
    proceedsCents,
    sellingExpensesCents: 0n,
    disposedPortionBps: 10_000n,
    reason: 'sale',
  };
}

function accumTieOutWarning(asset: AssetRecord, rowIndex: number, asOfYear: number): QuickBooksImportWarning | null {
  if (asset.priorAccumulatedCents === undefined) return null;
  const computed = computedPriorAccum(asset, asOfYear);
  if (computed === asset.priorAccumulatedCents) return null;
  return {
    row: rowIndex + 1,
    assetId: asset.id,
    code: 'ACCUM_TIEOUT',
    message: `Imported accumulated depreciation ${asset.priorAccumulatedCents.toString()} cents does not tie to MACRS prior ${computed.toString()} cents`,
  };
}

function computedPriorAccum(asset: AssetRecord, asOfYear: number): bigint {
  const result = runPortfolioDepreciation([asset], { taxYear: asOfYear, book: 'federal-tax' });
  return result.rows[0]?.priorAccumulatedCents ?? 0n;
}

function assertAccumNotOverCost(accum: bigint | null, costCents: bigint, rowIndex: number): void {
  if (accum !== null && accum > costCents) {
    fail('UNSUPPORTED_CSV', `Row ${rowIndex + 1}: accumulated depreciation exceeds cost`);
  }
}
