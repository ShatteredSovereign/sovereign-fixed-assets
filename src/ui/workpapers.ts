/**
 * Printable HTML workpapers for Form 4562, Form 4797, and the general-ledger export.
 * JSON APIs stay at /api/form-4562, /api/form-4797, and /api/gl-sync.
 */
import { formatCents } from '../core/money.ts';
import type { Form4562Workpaper } from '../reports/form-4562.ts';
import type { Form4797Workpaper } from '../reports/form-4797.ts';
import type { GlSyncBatch } from '../reports/gl-sync.ts';
import { escapeHtml } from './brand.ts';
import { conventionLabel, methodLabel } from './labels.ts';
import { renderStylesheet } from './styles.ts';

/** Render a complete HTML document around a workpaper body. */
export function renderWorkpaperPage(title: string, body: string): string {
  return [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + escapeHtml(title) + '</title>',
    '<style>' + renderStylesheet() + '</style></head><body><main>',
    '<p class="hint"><a href="/">Back to Fixed Assets</a></p>',
    body,
    '</main></body></html>',
  ].join('');
}

/** Form 4562 workpaper with line numbers and dollar amounts. */
export function renderForm4562Html(wp: Form4562Workpaper): string {
  const mq = wp.midQuarterTest;
  return [
    '<section class="panel"><h2>IRS Form 4562 workpaper · ' + String(wp.taxYear) + '</h2>',
    '<p class="hint">Workpaper only. A qualified preparer must review these figures before filing. '
      + '<a href="/api/form-4562">Download JSON</a></p>',
    '<p>Mid-quarter test: ' + (mq.midQuarterTriggered ? 'Mid-quarter convention applies' : 'Half-year convention applies')
      + '. Fourth-quarter basis ' + formatCents(mq.q4PersonalPropertyBasisCents)
      + ' of ' + formatCents(mq.totalPersonalPropertyBasisCents)
      + ' personal-property basis. Items excluded: ' + String(mq.excludedItemsCount) + '.</p>',
    partITable(wp),
    lineRow('Part II line 14 special depreciation allowance (bonus)', wp.partII.line14SpecialAllowanceBonusCents),
    '<p class="hint">Line 14 excludes listed-property bonus. That amount is included in Part V listed property.</p>',
    partIIITable(wp),
    lineRow('Part IV line 21 listed property', wp.partIV.line21ListedPropertyCents),
    lineRow('Part IV line 22 total deduction', wp.partIV.line22TotalDeductionCents),
    partVTable(wp),
    '</section>',
  ].join('');
}

/** Form 4797 workpaper with each disposal and recapture totals. */
export function renderForm4797Html(wp: Form4797Workpaper): string {
  return [
    '<section class="panel"><h2>IRS Form 4797 workpaper · ' + String(wp.taxYear) + '</h2>',
    '<p class="hint">Section 1031 exchanges are omitted from Form 4797 because gain is deferred. '
      + '<a href="/api/form-4797">Download JSON</a></p>',
    disposalTable(wp),
    lineRow('Part I line 7 Section 1231 gain or loss', wp.partI.line7TotalSec1231GainLossCents),
    lineRow('Part II line 17 ordinary gain or loss', wp.partII.line17TotalOrdinaryGainLossCents),
    lineRow('Part III line 25b Section 1245 recapture', wp.partIII.line25bSec1245RecaptureCents),
    lineRow('Part III line 26g unrecaptured Section 1250 gain', wp.partIII.line26gSec1250UnrecapturedCents),
    '</section>',
  ].join('');
}

/** General-ledger journal workpaper. */
export function renderGlHtml(batch: GlSyncBatch): string {
  const entries = batch.entries.length === 0
    ? '<p class="muted">No journal entries for this year.</p>'
    : batch.entries.map(renderGlEntry).join('');
  return [
    '<section class="panel"><h2>General ledger export · ' + String(batch.taxYear) + ' · ' + escapeHtml(batch.book) + '</h2>',
    '<p class="hint">Debits and credits must tie. <a href="/api/gl-sync">Download JSON</a></p>',
    entries,
    '<p>Total debits ' + formatCents(batch.totalDebitsCents) + ' · total credits ' + formatCents(batch.totalCreditsCents)
      + ' · ' + (batch.balanced ? 'Balanced' : 'Out of balance') + '</p>',
    '</section>',
  ].join('');
}

function partITable(wp: Form4562Workpaper): string {
  const p = wp.partI;
  return '<h3>Part I Section 179</h3><div class="table-wrap"><table class="data-table"><tbody>'
    + lineTr('Line 1 maximum amount', p.line1MaxAmountCents)
    + lineTr('Line 2 total cost of Section 179 property', p.line2TotalCostSec179Cents)
    + lineTr('Line 3 threshold cost', p.line3ThresholdCostCents)
    + lineTr('Line 4 reduction in limitation', p.line4ReductionCents)
    + lineTr('Line 5 dollar limitation', p.line5DollarLimitationCents)
    + lineTr('Line 8 total elected cost', p.line8TotalElectedCents)
    + lineTr('Line 9 tentative deduction', p.line9TentativeDeductionCents)
    + lineTr('Line 10 carryover from prior year', p.line10CarryoverFromPriorYearCents)
    + lineTr('Line 11 business income limitation', p.line11BusinessIncomeLimitationCents)
    + lineTr('Line 12 Section 179 expense deduction', p.line12Sec179ExpenseDeductionCents)
    + lineTr('Line 13 carryover to next year', p.line13CarryoverToNextYearCents)
    + '</tbody></table></div>';
}

function partIIITable(wp: Form4562Workpaper): string {
  const rows = wp.partIII.sectionB.map((line) => '<tr><td>' + escapeHtml(line.line) + '</td><td>'
    + escapeHtml(String(line.propertyClass)) + '-year</td><td>' + escapeHtml(conventionLabel(line.convention))
    + '</td><td class="num" data-cpa-numeric>' + formatCents(line.basisCents)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(line.depreciationCents) + '</td></tr>').join('');
  return '<h3>Part III MACRS</h3>'
    + lineRow('Line 17 MACRS deductions for assets placed in service in earlier years', wp.partIII.line17PriorYearMacrsCents)
    + '<div class="table-wrap"><table class="data-table"><thead><tr><th>Line</th><th>Class</th><th>Convention</th>'
    + '<th class="num">Basis</th><th class="num">Deduction</th></tr></thead><tbody>'
    + (rows.length === 0 ? '<tr><td colspan="5" class="muted">No current-year MACRS property.</td></tr>' : rows)
    + '</tbody></table></div>'
    + lineRow('Section C ADS total', wp.partIII.sectionCAdsTotalCents);
}

function partVTable(wp: Form4562Workpaper): string {
  const rows = wp.partV.listedAssets.map((row) => '<tr><td class="id-cell">' + escapeHtml(row.assetId)
    + '</td><td>' + escapeHtml(row.assetName) + '</td><td class="nowrap">' + escapeHtml(row.placedInServiceDate)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(row.costCents)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(row.depreciationCents)
    + '</td><td>' + escapeHtml(methodLabel(row.method)) + '</td></tr>').join('');
  return '<h3>Part V listed property</h3>'
    + '<div class="table-wrap"><table class="data-table"><thead><tr><th class="id-cell">ID</th><th>Asset</th>'
    + '<th>Placed in service</th><th class="num">Cost</th><th class="num">Depreciation</th><th>Method</th>'
    + '</tr></thead><tbody>'
    + (rows.length === 0 ? '<tr><td colspan="6" class="muted">No listed property this year.</td></tr>' : rows)
    + '</tbody></table></div>'
    + lineRow('Line 28 total listed-property depreciation', wp.partV.line28TotalListedDepreciationCents);
}

function disposalTable(wp: Form4797Workpaper): string {
  const rows = wp.disposals.map((d) => '<tr><td class="id-cell">' + escapeHtml(d.assetId)
    + '</td><td>' + escapeHtml(d.assetName) + '</td><td class="nowrap">' + escapeHtml(d.disposedDate)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(d.netProceedsCents)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(d.adjustedBasisCents)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(d.realizedGainLossCents)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(d.gaapRealizedGainLossCents)
    + '</td></tr>').join('');
  return '<div class="table-wrap"><table class="data-table"><thead><tr><th class="id-cell">ID</th><th>Asset</th>'
    + '<th>Disposed</th><th class="num">Net proceeds</th><th class="num">Adjusted basis</th>'
    + '<th class="num">Tax gain or loss</th><th class="num">GAAP gain or loss</th></tr></thead><tbody>'
    + (rows.length === 0 ? '<tr><td colspan="7" class="muted">No dispositions this year.</td></tr>' : rows)
    + '</tbody></table></div>';
}

function renderGlEntry(entry: GlSyncBatch['entries'][number]): string {
  const lines = entry.lines.map((line) => '<tr><td class="nowrap">' + escapeHtml(line.accountCode)
    + '</td><td>' + escapeHtml(line.accountName) + '</td><td>' + escapeHtml(line.memo)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(line.debitCents)
    + '</td><td class="num" data-cpa-numeric>' + formatCents(line.creditCents) + '</td></tr>').join('');
  return '<h3>' + escapeHtml(entry.date) + ' · ' + escapeHtml(entry.reference) + '</h3>'
    + '<p class="hint">' + escapeHtml(entry.memo) + '</p>'
    + '<div class="table-wrap"><table class="data-table"><thead><tr><th>Account</th><th>Name</th><th>Memo</th>'
    + '<th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>' + lines + '</tbody></table></div>';
}

function lineRow(label: string, cents: bigint): string {
  return '<p>' + escapeHtml(label) + ': <strong class="num" data-cpa-numeric>' + formatCents(cents) + '</strong></p>';
}

function lineTr(label: string, cents: bigint): string {
  return '<tr><td>' + escapeHtml(label) + '</td><td class="num" data-cpa-numeric>' + formatCents(cents) + '</td></tr>';
}
