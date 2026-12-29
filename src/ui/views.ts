/**
 * Server-rendered HTML views for the standalone / bolted-in Sovereign Fixed Assets Web UI,
 * using the Sovereign Flagship Design System (Dark Obsidian default, Crisp Paper-Light toggle).
 * The 4-pointed Sovereign Crown is rendered inline as SVG; /assets/crown.png remains available.
 */
import { formatCents } from '../core/money.ts';
import type { AssetRecord, BookType, PortfolioDepreciationResult } from '../engine/types.ts';
import type { SuiteContextState } from '../module/contract.ts';
import type { Form4562Workpaper } from '../reports/form-4562.ts';
import type { Form4797Workpaper } from '../reports/form-4797.ts';
import { escapeHtml } from './brand.ts';
import { renderClientScript, THEME_BOOT_SCRIPT } from './client-script.ts';
import { CSV_IMPORT_CSS, CSV_IMPORT_SCRIPT, FIXED_ASSETS_EXTRA_CSS, PROJECTION_SCRIPT, renderBookVsTaxPanel, renderImportCard, renderProjectionPanel } from './panels.ts';
import { defaultLicenseView, injectBillingPanel, LICENSE_CLIENT_SCRIPT, renderLicensePanelHtml, renderOverlays, renderTopbar, TUTORIAL_STORAGE_KEY, withSupportInfoPanel, type DashboardLicenseView } from './shell-chrome.ts';
import { renderStylesheet } from './styles.ts';

export { escapeHtml };

/** Input data required to render the main dashboard HTML page. */
export interface DashboardRenderInput {
  readonly context: SuiteContextState;
  readonly storageDir: string;
  readonly book: BookType;
  readonly assets: readonly AssetRecord[];
  readonly schedule: PortfolioDepreciationResult;
  readonly form4562: Form4562Workpaper;
  readonly form4797: Form4797Workpaper;
  readonly license?: DashboardLicenseView;
}

/** Render the full interactive Sovereign Fixed Assets HTML dashboard. */
export function renderDashboardHtml(data: DashboardRenderInput): string {
  const { context, book, assets, schedule, form4562, form4797 } = data;
  const mqBadge = schedule.midQuarterTest.midQuarterTriggered
    ? '<span class="pill pill-warn">Mid-Quarter (MQ) Triggered (&gt;40% Q4)</span>'
    : '<span class="pill pill-ok">Half-Year (HY) Convention</span>';
  const badge = context.activeCompanyName + ' · Tax Year ' + String(context.taxYear) + ' · ' + context.activeSeatRole;

  const html = [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<link rel="icon" href="/assets/crown.png">',
    '<title>Sovereign Fixed Assets</title>',
    '<script>' + THEME_BOOT_SCRIPT + '</script>',
    '<style>' + renderStylesheet() + '\n' + FIXED_ASSETS_EXTRA_CSS + '\n' + CSV_IMPORT_CSS + '</style></head><body>',
    renderTopbar(badge),
    '<main>',
    renderContextLine(data),
    renderBookNav(book),
    renderKpiGrid(assets.length, schedule, mqBadge),
    renderScheduleTable(schedule),
    renderProjectionPanel(assets, context.taxYear),
    renderBookVsTaxPanel(assets, context.taxYear),
    renderFormsSummary(form4562, form4797),
    renderAddAssetCard(context.activeSeatRole === 'read-only', data.license?.csrf ?? ''),
    renderImportCard(context.activeSeatRole === 'read-only'),
    renderGlExportCard(),
    renderLicensePanelHtml(data.license ?? defaultLicenseView()),
    '</main>',
    renderOverlays(),
    '<script>' + renderClientScript(TUTORIAL_STORAGE_KEY) + '</script>',
    '<script>' + PROJECTION_SCRIPT + '</script>',
    '<script>' + CSV_IMPORT_SCRIPT + '</script>',
    '<script>' + LICENSE_CLIENT_SCRIPT + '</script>',
    '</body></html>',
  ].join('');
  return injectBillingPanel(withSupportInfoPanel(html, '2026.1'), 'fixed-assets');
}

function renderContextLine(data: DashboardRenderInput): string {
  const ctx = data.context;
  const role = ctx.activeSeatRole.charAt(0).toUpperCase() + ctx.activeSeatRole.slice(1).replaceAll('_', ' ');
  return '<div class="hint asset-context" id="context-line"><span>Signed in as ' + escapeHtml(ctx.activeSeatName) + (ctx.activeSeatName.toLowerCase().includes(role.toLowerCase()) ? '' : ' (' + escapeHtml(role) + ')') + profileBits(ctx) + '</span><span class="asset-context-path" title="' + escapeHtml(data.storageDir) + '">Saved in: ' + escapeHtml(data.storageDir) + '</span></div>';
}

function profileBits(ctx: DashboardRenderInput['context']): string {
  const bits: string[] = [];
  if (ctx.entityType !== undefined && ctx.entityType.length > 0) bits.push('Entity: ' + escapeHtml(ctx.entityType));
  if (ctx.fiscalYearStart !== undefined && ctx.fiscalYearStart.length > 0) bits.push('FY start: ' + escapeHtml(ctx.fiscalYearStart));
  if (ctx.stateCode !== undefined && ctx.stateCode.length > 0) bits.push('State: ' + escapeHtml(ctx.stateCode));
  return bits.length === 0 ? '' : ' · ' + bits.join(' · ');
}

function renderBookNav(activeBook: BookType): string {
  const books: readonly [BookType, string][] = [
    ['federal-tax', 'Federal Tax (MACRS)'],
    ['gaap', 'GAAP Book'],
    ['amt', 'AMT Book'],
    ['state', 'State Book'],
  ];
  const links = books
    .map(([id, label]) => {
      const cls = id === activeBook ? ' class="active"' : '';
      return '<a href="/?book=' + id + '"' + cls + '>' + label + '</a>';
    })
    .join('');
  return '<nav class="nav" id="books" aria-label="Depreciation books">' + links + '<a href="/api/form-4562" target="_blank" rel="noopener">Export Form 4562</a><a href="/api/form-4797" target="_blank" rel="noopener">Export Form 4797</a><a href="/api/gl-sync" target="_blank" rel="noopener">Export to General Ledger</a></nav>';
}

function kpi(label: string, valueHtml: string): string {
  return '<div class="card kpi-gold"><div class="kpi-label">' + label + '</div><div class="kpi-val">' + valueHtml + '</div></div>';
}

function renderKpiGrid(count: number, s: PortfolioDepreciationResult, mqBadge: string): string {
  return '<section class="grid" id="overview">'
    + kpi('Active Assets', String(count))
    + kpi('Total Current Depreciation', formatCents(s.totalDepreciationCents))
    + kpi('Section 179 + Bonus', formatCents(s.sec179TotalAllowedCents + s.totalBonusCents))
    + '<div class="card"><div class="kpi-label">IRS 40% Mid-Quarter Test</div><div style="margin-top:8px">' + mqBadge + '</div>'
    + '<div class="hint">Q4 ' + formatCents(s.midQuarterTest.q4PersonalPropertyBasisCents) + ' / ' + formatCents(s.midQuarterTest.totalPersonalPropertyBasisCents)
    + ' · excluded ' + String(s.midQuarterTest.excludedItemsCount) + '</div></div>'
    + '</section>';
}

function renderScheduleTable(s: PortfolioDepreciationResult): string {
  const rowsHtml = s.rows.length === 0
    ? '<tr><td colspan="9" class="muted">No assets placed in service for this tax year yet.</td></tr>'
    : s.rows.map((r) => '<tr>'
        + '<td>' + escapeHtml(r.assetId) + '</td>'
        + '<td>' + escapeHtml(r.assetName) + '</td>'
        + '<td>' + String(r.propertyClass) + '-yr ' + escapeHtml(r.convention) + '</td>'
        + '<td>' + escapeHtml(r.method) + '</td>'
        + '<td class="num">' + formatCents(r.businessBasisCents) + '</td>'
        + '<td class="num">' + formatCents(r.sec179AllowedCents) + '</td>'
        + '<td class="num">' + formatCents(r.bonusDepreciationCents) + '</td>'
        + '<td class="num">' + formatCents(r.totalCurrentDepreciationCents) + '</td>'
        + '<td class="num">' + formatCents(r.endingAdjustedBasisCents) + '</td>'
      + '</tr>').join('');

  return '<section class="panel" id="schedule"><h2>Depreciation Schedule (' + escapeHtml(s.book) + ' · FY' + String(s.taxYear) + ')</h2>'
    + '<div class="table-wrap"><table><thead><tr>'
    + '<th>ID</th><th>Asset</th><th>Class / Conv</th><th>Method</th>'
    + '<th class="num">Basis</th><th class="num">Sec. 179</th><th class="num">Bonus</th>'
    + '<th class="num">Current Depr.</th><th class="num">Ending Basis</th>'
    + '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
    + (s.complianceNotes.length === 0 ? '' : '<p class="hint">' + escapeHtml(s.complianceNotes[0] ?? '') + '</p>')
    + '</section>';
}

function renderFormsSummary(f4562: Form4562Workpaper, f4797: Form4797Workpaper): string {
  return '<section class="grid" id="forms">'
    + '<div class="card"><h2>IRS Form 4562 Summary (FY' + String(f4562.taxYear) + ')</h2>'
    + '<div>Part I Sec. 179 Allowed (Line 12): <strong>' + formatCents(f4562.partI.line12Sec179ExpenseDeductionCents) + '</strong></div>'
    + '<div>Part I Carryforward (Line 13): <strong>' + formatCents(f4562.partI.line13CarryoverToNextYearCents) + '</strong></div>'
    + '<div>Part II Bonus Allowance (Line 14): <strong>' + formatCents(f4562.partII.line14SpecialAllowanceBonusCents) + '</strong></div>'
    + '<div>Part IV Total Deduction (Line 22): <strong class="emerald">' + formatCents(f4562.partIV.line22TotalDeductionCents) + '</strong></div>'
    + '</div>'
    + '<div class="card"><h2>IRS Form 4797 Summary (FY' + String(f4797.taxYear) + ')</h2>'
    + '<div>Disposals This Year: <strong>' + String(f4797.disposals.length) + '</strong></div>'
    + '<div>Part I §1231 Gain/Loss (Line 7): <strong>' + formatCents(f4797.partI.line7TotalSec1231GainLossCents) + '</strong></div>'
    + '<div>Part II Ordinary Gain/Loss (Line 17): <strong>' + formatCents(f4797.partII.line17TotalOrdinaryGainLossCents) + '</strong></div>'
    + '<div>Part III §1245 / §1250 Recapture: <strong>' + formatCents(f4797.partIII.line25bSec1245RecaptureCents) + ' / ' + formatCents(f4797.partIII.line26gSec1250UnrecapturedCents) + '</strong></div>'
    + '</div></section>';
}

function renderGlExportCard(): string {
  return '<section class="panel" id="gl-export"><h2>GL Export</h2>'
    + '<p class="hint">Defaults post depreciation to 6800 Depreciation Expense and 1510 Accumulated Depreciation. Override with a custom chart-of-accounts code or name.</p>'
    + '<form class="inline" method="GET" action="/api/gl-sync" target="_blank">'
    + '<input name="depreciationAccount" placeholder="Depreciation account (6800 or name)"/>'
    + '<input name="accumDeprAccount" placeholder="Accum. depr. account (1510 or name)"/>'
    + '<button type="submit">Export GL JSON</button>'
    + '</form></section>';
}

function renderAddAssetCard(readOnly: boolean, csrf: string): string {
  if (readOnly) {
    return '<section class="panel" id="asset-register"><h2>Asset Register</h2><p class="muted">Read-only seat: asset mutations are disabled.</p></section>';
  }
  return '<section class="panel" id="asset-register"><h2>Quick Add Fixed Asset</h2>'
    + '<form class="inline" method="POST" action="/api/assets">'
    + '<input type="hidden" name="csrf" value="' + escapeHtml(csrf) + '"/>'
    + '<input name="id" placeholder="Asset ID (e.g. FA-001)" required/>'
    + '<input name="name" placeholder="Asset Name" required/>'
    + '<input name="placedInServiceDate" placeholder="YYYY-MM-DD" required/>'
    + '<input name="cost" placeholder="Cost (e.g. 25000.00)" required/>'
    + '<select name="propertyClass">'
    + '<option value="3">3-yr MACRS</option>'
    + '<option value="5" selected>5-yr MACRS</option>'
    + '<option value="7">7-yr MACRS</option>'
    + '<option value="10">10-yr MACRS</option>'
    + '<option value="15">15-yr MACRS</option>'
    + '<option value="20">20-yr MACRS</option>'
    + '<option value="27.5">27.5-yr Residential</option>'
    + '<option value="39">39-yr Nonresidential</option>'
    + '<option value="str-39">STR 39-yr Nonresidential</option>'
    + '</select>'
    + '<input name="sec179" placeholder="Sec. 179 (e.g. 0)" value="0"/>'
    + '<button type="submit">Add Asset</button>'
    + '</form></section>';
}
