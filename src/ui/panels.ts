/**
 * Fixed-assets Flagship panels: multi-year MACRS / Section 179 / Bonus schedules and
 * the GAAP book vs federal tax depreciation comparison.
 */
import { formatCents } from '../core/money.ts';
import { projectPortfolioDepreciation, runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetRecord, AssetYearDepreciation, PortfolioDepreciationResult } from '../engine/types.ts';
import { escapeHtml } from './brand.ts';

export { CSV_IMPORT_CSS, CSV_IMPORT_SCRIPT, renderImportCard } from './import-card.ts';

const PROJECTION_YEARS = 6;

function sumBig(values: readonly bigint[]): bigint {
  return values.reduce((acc, v) => acc + v, 0n);
}

function projectionRows(results: readonly PortfolioDepreciationResult[]): string {
  if (results.every((r) => r.rows.length === 0)) {
    return '<tr><td colspan="6" class="muted">No assets to project yet.</td></tr>';
  }
  return results
    .map((r) => '<tr><td class="nowrap">FY' + String(r.taxYear) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.sec179TotalAllowedCents) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.totalBonusCents) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.totalRegularDepreciationCents) + '</td><td class="num emerald" data-cpa-numeric>' + formatCents(r.totalDepreciationCents) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.sec179CarryforwardOutCents) + '</td></tr>')
    .join('');
}

function projectionTable(results: readonly PortfolioDepreciationResult[], book: string, hidden: boolean): string {
  return [
    '<div class="proj-detail" data-proj-book="' + book + '"' + (hidden ? ' hidden' : '') + '>',
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Year</th><th class="num">Sec. 179</th><th class="num">Bonus</th><th class="num">Regular MACRS / Book</th><th class="num">Total Deduction</th><th class="num">Sec. 179 Carryforward</th></tr></thead><tbody>',
    projectionRows(results),
    '</tbody></table></div></div>',
  ].join('');
}

/** Multi-year schedules for the federal tax book and the GAAP book, switchable in the browser. */
export function renderProjectionPanel(assets: readonly AssetRecord[], taxYear: number): string {
  const tax = projectPortfolioDepreciation(assets, taxYear, PROJECTION_YEARS, 'federal-tax');
  const gaap = projectPortfolioDepreciation(assets, taxYear, PROJECTION_YEARS, 'gaap');
  return [
    '<section class="panel" id="projection"><h2>MACRS / Section 179 / Bonus Depreciation Schedules (' + String(PROJECTION_YEARS) + '-Year)</h2>',
    '<div class="picker" role="group" aria-label="Select projection book">',
    '<button type="button" class="proj-pick" data-proj-book="federal-tax" aria-pressed="true">Federal Tax (MACRS)</button>',
    '<button type="button" class="proj-pick" data-proj-book="gaap" aria-pressed="false">GAAP Book</button>',
    '</div>',
    projectionTable(tax, 'federal-tax', false),
    projectionTable(gaap, 'gaap', true),
    '<p class="hint">Projection uses the stored register and rolls Section 179 carryforwards forward year by year. It does not model future acquisitions or disposals.</p>',
    '</section>',
  ].join('');
}

interface ComparisonRow {
  readonly assetId: string;
  readonly assetName: string;
  bookCents: bigint;
  taxCents: bigint;
}

function indexRows(rows: readonly AssetYearDepreciation[], pick: (row: ComparisonRow, amount: bigint) => void, acc: Map<string, ComparisonRow>): void {
  for (const row of rows) {
    const prev = acc.get(row.assetId) ?? { assetId: row.assetId, assetName: row.assetName, bookCents: 0n, taxCents: 0n };
    pick(prev, row.totalCurrentDepreciationCents);
    acc.set(row.assetId, prev);
  }
}

/** Per-asset GAAP book vs federal tax current-year depreciation with the book-minus-tax difference. */
export function renderBookVsTaxPanel(assets: readonly AssetRecord[], taxYear: number): string {
  const acc = new Map<string, ComparisonRow>();
  indexRows(runPortfolioDepreciation(assets, { taxYear, book: 'gaap' }).rows, (row, amount) => { row.bookCents += amount; }, acc);
  indexRows(runPortfolioDepreciation(assets, { taxYear, book: 'federal-tax' }).rows, (row, amount) => { row.taxCents += amount; }, acc);
  const rows = [...acc.values()].sort((a, b) => a.assetId.localeCompare(b.assetId));
  const body = rows.length === 0
    ? '<tr><td colspan="5" class="muted">No assets to compare yet.</td></tr>'
    : rows
      .map((r) => '<tr><td class="id-cell">' + escapeHtml(r.assetId) + '</td><td>' + escapeHtml(r.assetName) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.bookCents) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.taxCents) + '</td><td class="num" data-cpa-numeric>' + formatCents(r.bookCents - r.taxCents) + '</td></tr>')
      .join('');
  const bookTotal = sumBig(rows.map((r) => r.bookCents));
  const taxTotal = sumBig(rows.map((r) => r.taxCents));
  return [
    '<section class="panel" id="book-vs-tax"><h2>Book vs Tax Depreciation (FY' + String(taxYear) + ')</h2>',
    '<div class="table-wrap"><table class="data-table"><thead><tr><th class="id-cell">ID</th><th>Asset</th><th class="num">GAAP Book</th><th class="num">Federal Tax</th><th class="num">Book − Tax</th></tr></thead><tbody>',
    body,
    '<tr><th>Total</th><th></th><th class="num" data-cpa-numeric>' + formatCents(bookTotal) + '</th><th class="num" data-cpa-numeric>' + formatCents(taxTotal) + '</th><th class="num" data-cpa-numeric>' + formatCents(bookTotal - taxTotal) + '</th></tr>',
    '</tbody></table></div>',
    '<p class="hint">Difference is GAAP book depreciation minus federal tax depreciation for the current year. Positive means book depreciation exceeds tax.</p>',
    '</section>',
  ].join('');
}

/** Browser script that switches the projection book tables. */
export const PROJECTION_SCRIPT = [
  '(function () {',
  "  'use strict';",
  "  var buttons = Array.prototype.slice.call(document.querySelectorAll('.proj-pick'));",
  "  var panels = Array.prototype.slice.call(document.querySelectorAll('.proj-detail'));",
  '  buttons.forEach(function (btn) {',
  "    btn.addEventListener('click', function () {",
  "      var chosen = btn.getAttribute('data-proj-book');",
  "      buttons.forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });",
  "      panels.forEach(function (p) { p.hidden = p.getAttribute('data-proj-book') !== chosen; });",
  '    });',
  '  });',
  '})();',
].join('\n');

export const FIXED_ASSETS_EXTRA_CSS = [
  '.picker{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0;}',
  '.picker button[aria-pressed="true"]{border-color:var(--accent);color:var(--gold);background:var(--bg-subtle);}',
  '[hidden]{display:none!important;}',
  '.nav{display:flex;gap:10px;margin-bottom:18px;flex-wrap:wrap;}',
  '.nav a{color:var(--ink);text-decoration:none;padding:7px 14px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border);font-size:.82rem;}',
  '.nav a.active{border-color:var(--accent);color:var(--gold);background:var(--bg-subtle);}',
  'form.inline,form.stack-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;}',
  '.field{display:flex;flex-direction:column;gap:4px;min-width:0;}',
  '.field label{font-size:.78rem;color:var(--ink-2);font-weight:600;}',
  '.field-check{justify-content:flex-end;}',
  '.field-check label{display:flex;align-items:center;gap:8px;font-weight:500;}',
  '.field-submit{justify-content:flex-end;}',
  'input,select{width:100%;background:var(--bg-canvas);color:var(--ink);border:1px solid var(--border);border-radius:6px;padding:8px 10px;font-size:.82rem;font-family:inherit;}',
  'button[type="submit"]{background:var(--accent);color:var(--bg-canvas);border-color:var(--accent);font-weight:600;}',
  '.btn-danger{background:var(--danger);color:#fff;border-color:var(--danger);}',
  '.detail-card{margin-top:14px;padding:12px;border:1px solid var(--border);border-radius:8px;}',
  '.detail-line{display:grid;grid-template-columns:minmax(140px,32%) minmax(0,1fr);gap:8px;padding:4px 0;border-bottom:1px solid var(--border);}',
  '.detail-label{color:var(--ink-muted);font-weight:600;}',
  '.actions-cell{white-space:nowrap;}',
  '.actions-cell a{color:var(--gold);}',
  '.remove-form{margin-top:12px;}',
  '.hint.err{color:var(--danger);}',
  '#license-activate-form{display:grid;gap:10px;margin-top:12px;}',
  '#license-key{width:100%;}',
].join('\n');
