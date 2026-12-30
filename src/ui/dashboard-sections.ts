/**
 * Dashboard sections for KPIs, the depreciation schedule, form summaries, and GL export.
 */
import { formatCents } from '../core/money.ts';
import type { BookType, PortfolioDepreciationResult } from '../engine/types.ts';
import type { Form4562Workpaper } from '../reports/form-4562.ts';
import type { Form4797Workpaper } from '../reports/form-4797.ts';
import { getAnnualTaxLimits } from '../tax-tables/statutory-limits.ts';
import { escapeHtml } from './brand.ts';
import { csrfField, labeledInput } from './form-fields.ts';
import { classConventionLabel, methodLabel } from './labels.ts';
import { renderLifecyclePanel } from './lifecycle-panel.ts';
import { renderRegisterPanel } from './register-panel.ts';
import type { AssetRecord } from '../engine/types.ts';

/** Register, disposal, and exchange panels for the dashboard. */
export function renderAssetWorkspace(opts: {
  readonly assets: readonly AssetRecord[];
  readonly readOnly: boolean;
  readonly csrf: string;
  readonly viewId: string;
  readonly editId: string;
  readonly disposeId: string;
}): string {
  return renderRegisterPanel(opts) + renderLifecyclePanel(opts);
}

function kpi(label: string, valueHtml: string): string {
  return '<div class="card kpi-gold"><div class="kpi-label">' + label + '</div><div class="kpi-val">' + valueHtml + '</div></div>';
}

/** Overview cards: asset count, depreciation, Section 179 limits, and the mid-quarter test. */
export function renderKpiGrid(count: number, s: PortfolioDepreciationResult, taxYear: number): string {
  const mqBadge = s.midQuarterTest.midQuarterTriggered
    ? '<span class="pill pill-warn">Mid-quarter convention</span>'
    : '<span class="pill pill-ok">Half-year convention</span>';
  const limits = getAnnualTaxLimits(taxYear, 'obbba');
  return '<section class="grid" id="overview">'
    + kpi('Active Assets', String(count))
    + kpi('Total Current Depreciation', formatCents(s.totalDepreciationCents))
    + kpi('Section 179 + Bonus', formatCents(s.sec179TotalAllowedCents + s.totalBonusCents))
    + '<div class="card"><div class="kpi-label">IRS 40% Mid-Quarter Test</div><div style="margin-top:8px">' + mqBadge + '</div>'
    + '<div class="hint">Fourth-quarter basis ' + formatCents(s.midQuarterTest.q4PersonalPropertyBasisCents)
    + ' of ' + formatCents(s.midQuarterTest.totalPersonalPropertyBasisCents)
    + ' · excluded items ' + String(s.midQuarterTest.excludedItemsCount) + '</div></div>'
    + '<div class="card"><div class="kpi-label">Section 179 limits for ' + String(taxYear) + '</div>'
    + '<div class="hint">Dollar limit ' + formatCents(limits.sec179MaxCents)
    + ' · phase-out starts at ' + formatCents(limits.sec179PhaseoutStartCents)
    + ' · heavy SUV cap ' + formatCents(limits.sec179SuvCapCents) + '</div>'
    + '<div class="hint">Allowed this year ' + formatCents(s.sec179TotalAllowedCents)
    + ' · carryforward ' + formatCents(s.sec179CarryforwardOutCents) + '</div></div>'
    + '</section>';
}

/** Current-year depreciation schedule with readable method labels and nowrap amounts. */
export function renderScheduleTable(s: PortfolioDepreciationResult): string {
  const rowsHtml = s.rows.length === 0
    ? '<tr><td colspan="9" class="muted">No assets placed in service for this tax year yet.</td></tr>'
    : s.rows.map((r) => '<tr>'
        + '<td class="id-cell">' + escapeHtml(r.assetId) + '</td>'
        + '<td>' + escapeHtml(r.assetName) + '</td>'
        + '<td class="nowrap">' + escapeHtml(classConventionLabel(r.propertyClass, r.convention, s.book)) + '</td>'
        + '<td class="nowrap">' + escapeHtml(methodLabel(r.method)) + '</td>'
        + '<td class="num" data-cpa-numeric>' + formatCents(r.businessBasisCents) + '</td>'
        + '<td class="num" data-cpa-numeric>' + formatCents(r.sec179AllowedCents) + '</td>'
        + '<td class="num" data-cpa-numeric>' + formatCents(r.bonusDepreciationCents) + '</td>'
        + '<td class="num" data-cpa-numeric>' + formatCents(r.totalCurrentDepreciationCents) + '</td>'
        + '<td class="num" data-cpa-numeric>' + formatCents(r.endingAdjustedBasisCents) + '</td>'
      + '</tr>').join('');

  return '<section class="panel" id="schedule"><h2>Depreciation Schedule (' + escapeHtml(bookTitle(s.book)) + ' · ' + String(s.taxYear) + ')</h2>'
    + '<div class="table-wrap"><table class="data-table"><thead><tr>'
    + '<th class="id-cell">ID</th><th>Asset</th><th>Class / convention</th><th>Method</th>'
    + '<th class="num">Basis</th><th class="num">Sec. 179</th><th class="num">Bonus</th>'
    + '<th class="num">Current depreciation</th><th class="num">Ending basis</th>'
    + '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
    + (s.complianceNotes.length === 0 ? '' : '<p class="hint">' + escapeHtml(s.complianceNotes[0] ?? '') + '</p>')
    + warningNotes(s)
    + '</section>';
}

function bookTitle(book: BookType): string {
  if (book === 'gaap') return 'GAAP book';
  if (book === 'amt') return 'AMT book';
  if (book === 'state') return 'State book';
  return 'Federal tax';
}

function warningNotes(s: PortfolioDepreciationResult): string {
  if (s.warnings.length === 0) return '';
  return '<p class="hint">' + escapeHtml(s.warnings[0]?.message ?? '') + '</p>';
}

/** Form 4562 and Form 4797 summary cards. */
export function renderFormsSummary(f4562: Form4562Workpaper, f4797: Form4797Workpaper): string {
  return '<section class="grid" id="forms">'
    + '<div class="card"><h2>IRS Form 4562 Summary (' + String(f4562.taxYear) + ')</h2>'
    + '<div>Part I Sec. 179 Allowed (Line 12): <strong class="num" data-cpa-numeric>' + formatCents(f4562.partI.line12Sec179ExpenseDeductionCents) + '</strong></div>'
    + '<div>Part I Carryforward (Line 13): <strong class="num" data-cpa-numeric>' + formatCents(f4562.partI.line13CarryoverToNextYearCents) + '</strong></div>'
    + '<div>Part II Bonus Allowance (Line 14): <strong class="num" data-cpa-numeric>' + formatCents(f4562.partII.line14SpecialAllowanceBonusCents) + '</strong></div>'
    + '<p class="hint">Line 14 excludes listed-property bonus, which Form 4562 reports in Part V.</p>'
    + '<div>Part IV Total Deduction (Line 22): <strong class="emerald num" data-cpa-numeric>' + formatCents(f4562.partIV.line22TotalDeductionCents) + '</strong></div>'
    + '<p class="hint"><a href="/forms/4562">Open the Form 4562 workpaper</a></p>'
    + '</div>'
    + '<div class="card"><h2>IRS Form 4797 Summary (' + String(f4797.taxYear) + ')</h2>'
    + '<div>Disposals This Year: <strong>' + String(f4797.disposals.length) + '</strong></div>'
    + '<div>Part I §1231 Gain/Loss (Line 7): <strong class="num" data-cpa-numeric>' + formatCents(f4797.partI.line7TotalSec1231GainLossCents) + '</strong></div>'
    + '<div>Part II Ordinary Gain/Loss (Line 17): <strong class="num" data-cpa-numeric>' + formatCents(f4797.partII.line17TotalOrdinaryGainLossCents) + '</strong></div>'
    + '<div>Part III §1245 / §1250 Recapture: <strong class="num" data-cpa-numeric>' + formatCents(f4797.partIII.line25bSec1245RecaptureCents) + ' / ' + formatCents(f4797.partIII.line26gSec1250UnrecapturedCents) + '</strong></div>'
    + '<p class="hint"><a href="/forms/4797">Open the Form 4797 workpaper</a></p>'
    + '</div></section>';
}

/** General-ledger export card with labeled account override fields. */
export function renderGlExportCard(csrf: string): string {
  return '<section class="panel" id="gl-export"><h2>General ledger export</h2>'
    + '<p class="hint">Defaults post depreciation to 6800 Depreciation Expense and 1510 Accumulated Depreciation. Override with a custom chart-of-accounts code or name. Open the workpaper for a printable journal.</p>'
    + '<form class="stack-form" method="GET" action="/forms/gl">'
    + labeledInput({ id: 'gl-depr', name: 'depreciationAccount', label: 'Depreciation expense account', hint: '6800 or account name' })
    + labeledInput({ id: 'gl-accum', name: 'accumDeprAccount', label: 'Accumulated depreciation account', hint: '1510 or account name' })
    + '<div class="field field-submit"><button type="submit">Open ledger workpaper</button></div>'
    + '</form>'
    + '<p class="hint"><a href="/api/gl-sync">Download ledger JSON</a></p>'
    + csrfField(csrf)
    + '</section>';
}
