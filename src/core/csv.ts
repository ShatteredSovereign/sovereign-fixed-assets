/**
 * Deterministic RFC-4180 CSV parser, invisible-Unicode sanitizer (FM-012),
 * and spreadsheet-formula-injection-safe CSV writer (FM-016).
 */

const INVISIBLE_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const FORMULA_PREFIX_RE = /^[\s]*[=+\-@\t\r]/;

/** Strip invisible Unicode and bidirectional override characters (FM-012). */
export function sanitizeCellText(value: string): string {
  return value.replace(INVISIBLE_UNICODE_RE, '').trim();
}

/** Neutralize spreadsheet formula injection in exported CSV cells (FM-016). */
export function escapeCsvCell(raw: string): string {
  const cleaned = raw.replace(INVISIBLE_UNICODE_RE, '');
  const safe = FORMULA_PREFIX_RE.test(cleaned) ? `'${cleaned}` : cleaned;
  const needsQuotes = safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r');
  if (!needsQuotes) return safe;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Serialize rows into formula-safe RFC-4180 CSV with LF line endings. */
export function serializeCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\n') + '\n';
}

interface ParseState {
  rows: string[][];
  row: string[];
  cell: string;
  inQuotes: boolean;
}

/** Parse RFC-4180 CSV text into rows of sanitized strings. */
export function parseCsv(text: string): string[][] {
  const normalized = text.replace(/^\uFEFF/, '');
  const state: ParseState = { rows: [], row: [], cell: '', inQuotes: false };
  for (let i = 0; i < normalized.length; i += 1) {
    i = stepCsvChar(normalized, i, state);
  }
  flushFinalCell(state);
  return state.rows.filter((r) => r.some((c) => c.length > 0));
}

function stepCsvChar(text: string, idx: number, state: ParseState): number {
  const ch = text[idx] ?? '';
  if (state.inQuotes) {
    return stepQuotedChar(text, idx, ch, state);
  }
  return stepUnquotedChar(text, idx, ch, state);
}

function stepQuotedChar(text: string, idx: number, ch: string, state: ParseState): number {
  if (ch !== '"') {
    state.cell += ch;
    return idx;
  }
  if (text[idx + 1] === '"') {
    state.cell += '"';
    return idx + 1;
  }
  state.inQuotes = false;
  return idx;
}

function stepUnquotedChar(text: string, idx: number, ch: string, state: ParseState): number {
  if (ch === '"' && state.cell.length === 0) {
    state.inQuotes = true;
    return idx;
  }
  if (ch === ',') {
    state.row.push(sanitizeCellText(state.cell));
    state.cell = '';
    return idx;
  }
  if (ch === '\r' || ch === '\n') {
    state.row.push(sanitizeCellText(state.cell));
    state.rows.push(state.row);
    state.row = [];
    state.cell = '';
    return ch === '\r' && text[idx + 1] === '\n' ? idx + 1 : idx;
  }
  state.cell += ch;
  return idx;
}

function flushFinalCell(state: ParseState): void {
  if (state.cell.length > 0 || state.row.length > 0) {
    state.row.push(sanitizeCellText(state.cell));
    state.rows.push(state.row);
  }
}
