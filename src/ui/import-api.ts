/**
 * POST /api/import-csv handler for the local Web UI.
 */
import { fail } from '../core/errors.ts';
import type { SuiteContextState } from '../module/contract.ts';
import { importAssetsFromCsvDetailed, type CsvImportFormat } from '../reports/csv-migration.ts';
import type { FixedAssetsStore } from '../store/asset-store.ts';

const FORMATS = new Set<CsvImportFormat>(['auto', 'sovereign', 'asset-keeper', 'fixed-assets-cs', 'quickbooks-csv']);

/** Import CSV text from a UI JSON body into the workspace store. */
export function importCsvFromUiBody(
  raw: string,
  store: FixedAssetsStore,
  context: SuiteContextState,
): { readonly imported: number; readonly warnings: readonly { readonly message: string }[] } {
  const body = parseImportBody(raw);
  const result = importAssetsFromCsvDetailed(body.csv, body.format);
  const imported = store.importAssets(result.assets, context.activeSeatRole);
  return { imported, warnings: result.warnings };
}

function parseImportBody(raw: string): { readonly csv: string; readonly format: CsvImportFormat } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    fail('INVALID_INPUT', 'CSV import body must be JSON with csv text');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('INVALID_INPUT', 'CSV import body must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  const csv = typeof obj['csv'] === 'string' ? obj['csv'] : '';
  if (csv.trim().length === 0) fail('INVALID_INPUT', 'CSV import requires csv text');
  return { csv, format: parseFormat(obj['format']) };
}

function parseFormat(raw: unknown): CsvImportFormat {
  if (raw === undefined || raw === null || raw === '') return 'auto';
  if (typeof raw === 'string' && FORMATS.has(raw as CsvImportFormat)) return raw as CsvImportFormat;
  fail('INVALID_INPUT', 'Unsupported CSV import format');
}
