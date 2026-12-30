/**
 * Server-rendered HTML views for the standalone / bolted-in Sovereign Fixed Assets Web UI,
 * using the Sovereign Flagship Design System (Dark Obsidian default, Crisp Paper-Light toggle).
 * The 4-pointed Sovereign Crown is rendered inline as SVG; /assets/crown.png remains available.
 */
import type { AssetRecord, BookType, PortfolioDepreciationResult } from '../engine/types.ts';
import type { SuiteContextState } from '../module/contract.ts';
import type { Form4562Workpaper } from '../reports/form-4562.ts';
import type { Form4797Workpaper } from '../reports/form-4797.ts';
import { escapeHtml } from './brand.ts';
import { renderClientScript, THEME_BOOT_SCRIPT } from './client-script.ts';
import { renderAssetWorkspace, renderFormsSummary, renderGlExportCard, renderKpiGrid, renderScheduleTable } from './dashboard-sections.ts';
import { CSV_IMPORT_CSS, CSV_IMPORT_SCRIPT, FIXED_ASSETS_EXTRA_CSS, PROJECTION_SCRIPT, renderBookVsTaxPanel, renderImportCard, renderProjectionPanel } from './panels.ts';
import { defaultLicenseView, injectBillingPanel, LICENSE_CLIENT_SCRIPT, renderLicensePanelHtml, renderOverlays, renderTopbar, TUTORIAL_STORAGE_KEY, withSupportInfoPanel, type DashboardLicenseView } from './shell-chrome.ts';
import { renderStylesheet } from './styles.ts';

export { escapeHtml };

/** Query-string view state for the dashboard. */
export interface DashboardViewState {
  readonly viewId?: string;
  readonly editId?: string;
  readonly disposeId?: string;
  readonly error?: string;
}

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
  readonly view?: DashboardViewState;
}

/** Render the full interactive Sovereign Fixed Assets HTML dashboard. */
export function renderDashboardHtml(data: DashboardRenderInput): string {
  const { context, book, assets, schedule, form4562, form4797 } = data;
  const view = data.view ?? {};
  const csrf = data.license?.csrf ?? '';
  const readOnly = context.activeSeatRole === 'read-only';
  const html = [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<link rel="icon" href="/assets/crown.png">',
    '<title>Sovereign Fixed Assets</title>',
    '<script>' + THEME_BOOT_SCRIPT + '</script>',
    '<style>' + renderStylesheet() + '\n' + FIXED_ASSETS_EXTRA_CSS + '\n' + CSV_IMPORT_CSS + '</style></head><body>',
    renderTopbar(context.activeCompanyName + ' · Tax Year ' + String(context.taxYear) + ' · ' + context.activeSeatRole),
    '<main>',
    renderContextLine(data),
    renderErrorBanner(view.error),
    renderBookNav(book),
    renderKpiGrid(assets.length, schedule, context.taxYear),
    renderAssetWorkspace({ assets, readOnly, csrf, viewId: view.viewId ?? '', editId: view.editId ?? '', disposeId: view.disposeId ?? '' }),
    renderScheduleTable(schedule),
    renderProjectionPanel(assets, context.taxYear),
    renderBookVsTaxPanel(assets, context.taxYear),
    renderFormsSummary(form4562, form4797),
    renderImportCard(readOnly),
    renderGlExportCard(csrf),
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

function renderErrorBanner(error: string | undefined): string {
  if (error === undefined || error.length === 0) return '';
  return '<p class="hint err" role="alert">' + escapeHtml(error) + '</p>';
}

function renderContextLine(data: DashboardRenderInput): string {
  const ctx = data.context;
  const role = ctx.activeSeatRole.charAt(0).toUpperCase() + ctx.activeSeatRole.slice(1).replaceAll('_', ' ');
  return '<div class="hint asset-context" id="context-line"><span>Signed in as ' + escapeHtml(ctx.activeSeatName) + (ctx.activeSeatName.toLowerCase().includes(role.toLowerCase()) ? '' : ' (' + escapeHtml(role) + ')') + profileBits(ctx) + '</span><span class="asset-context-path">Saved in your Data Folder</span></div>';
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
  return '<nav class="nav" id="books" aria-label="Depreciation books">' + links
    + '<a href="/forms/4562">Form 4562 workpaper</a>'
    + '<a href="/forms/4797">Form 4797 workpaper</a>'
    + '<a href="/forms/gl">General ledger workpaper</a></nav>';
}

