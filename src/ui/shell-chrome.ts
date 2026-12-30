/**
 * Flagship shell chrome for Sovereign Fixed Assets: top bar (crown, Quick Jump, Replay Tutorial, theme toggle),
 * Ctrl+K quick-jump palette, and the replayable interactive tutorial markup.
 */
import { escapeHtml, renderSovereignEmblemSvg } from './brand.ts';
import { defaultLicenseView, LICENSE_CLIENT_SCRIPT, renderLicensePanelHtml, type DashboardLicenseView } from './license-panel.ts';

export { defaultLicenseView, LICENSE_CLIENT_SCRIPT, renderLicensePanelHtml, type DashboardLicenseView };

/** localStorage key recording that the fixed-assets tutorial was finished or skipped. */
export const TUTORIAL_STORAGE_KEY = 'sov-fixed-assets-tutorial';

const TOPBAR_EMBLEM_SIZE = 30;

interface JumpTarget {
  readonly id: string;
  readonly label: string;
  readonly keywords: string;
}

const JUMP_TARGETS: readonly JumpTarget[] = [
  { id: 'overview', label: 'Overview KPIs', keywords: 'assets depreciation section 179 bonus mid-quarter' },
  { id: 'books', label: 'Book Selector', keywords: 'federal tax gaap amt state book' },
  { id: 'schedule', label: 'Depreciation Schedule', keywords: 'macrs convention basis ending' },
  { id: 'projection', label: 'MACRS / Section 179 / Bonus Schedules', keywords: 'projection multi-year recovery 179 bonus' },
  { id: 'book-vs-tax', label: 'Book vs Tax Depreciation', keywords: 'gaap book tax difference comparison' },
  { id: 'forms', label: 'Form 4562 / 4797 Summary', keywords: '4562 4797 recapture 1231' },
  { id: 'asset-register', label: 'Asset Register', keywords: 'add edit remove view asset register bonus listed vehicle' },
  { id: 'dispose-asset', label: 'Dispose of an asset', keywords: 'dispose sale retirement partial disposition' },
  { id: 'exchange-1031', label: 'Section 1031 exchange', keywords: '1031 like-kind exchange real property' },
  { id: 'csv-import', label: 'Import spreadsheet', keywords: 'quickbooks csv import upload drop' },
  { id: 'gl-export', label: 'General ledger export', keywords: 'gl export journal depreciation 6800 1510' },
  { id: 'license-updates', label: 'License & Updates', keywords: 'license sov1 activate seats updates' },
];

interface TutorialStep {
  readonly target: string;
  readonly title: string;
  readonly body: string;
  readonly check?: string;
  readonly checkLabel?: string;
}

const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { target: 'overview', title: 'Welcome to Sovereign Fixed Assets', body: 'Everything here stays on this machine: the dashboard is served only on 127.0.0.1 with zero telemetry. The cards summarize active assets, current depreciation, Section 179 plus bonus, and the IRS 40% mid-quarter test.' },
  { target: 'books', title: 'Parallel Depreciation Books', body: 'Switch between Federal Tax (MACRS), GAAP Book, AMT, and State books. Each book keeps its own schedule while the asset register stays shared.', check: '.nav a', checkLabel: 'Open another depreciation book' },
  { target: 'projection', title: 'MACRS, Section 179 & Bonus Schedules', body: 'See each future year of the recovery period: Section 179, bonus depreciation, regular MACRS, and the total deduction, with the Section 179 carryforward rolling forward.' },
  { target: 'book-vs-tax', title: 'Book vs Tax Depreciation', body: 'Compare GAAP book depreciation with federal tax depreciation asset by asset. The difference is the starting point for deferred tax tracking.' },
  { target: 'forms', title: 'Form 4562 Summary', body: 'Preview Form 4562 Part I Section 179, Part II bonus, and the Part IV total deduction, plus the Form 4797 disposal and recapture summary.' },
  { target: 'overview', title: 'Make It Yours: Theme & Quick Jump', body: 'Switch between Dark Obsidian and Crisp Paper-Light; your choice is remembered on this browser. Press Ctrl+K (or Cmd+K) to jump to any panel.', check: '#theme-toggle', checkLabel: 'Click the theme toggle in the header' },
  { target: 'overview', title: 'Replay Anytime', body: 'Use the Replay Tutorial button in the header whenever you want to walk through this tour again. Use Next / Back, arrow keys, or Esc to skip.', check: '#cmd-open', checkLabel: 'Open Quick Jump with the header button or Ctrl+K' },
];

/** Render the sticky Flagship top bar. */
export function renderTopbar(companyBadge: string): string {
  return [
    '<header class="topbar"><div class="brand">',
    renderSovereignEmblemSvg(TOPBAR_EMBLEM_SIZE),
    '<div><div>Sovereign Fixed Assets</div><div class="brand-sub">Works privately offline</div></div></div>',
    '<div class="actions">',
    '<span class="badge">' + escapeHtml(companyBadge) + '</span>',
    '<button id="cmd-open" type="button" aria-haspopup="dialog">Quick Jump <span class="kbd">Ctrl+K</span></button>',
    '<button id="replay-tutorial" type="button">Replay Tutorial</button>',
    '<button id="theme-toggle" type="button" aria-pressed="false">Paper-Light</button>',
    '</div></header>',
  ].join('');
}

function renderPalette(): string {
  const items = JUMP_TARGETS.map((t) => '<button type="button" class="cmd-item" data-target="' + t.id + '" data-keywords="' + escapeHtml(t.keywords) + '"><span>' + escapeHtml(t.label) + '</span><span class="muted mono">#' + t.id + '</span></button>').join('');
  return '<div id="cmd-palette" class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick Jump"><div class="modal"><input id="cmd-input" type="search" placeholder="Jump to a panel… (↑↓ to move, Enter to jump, Esc to close)" aria-label="Filter panels" autocomplete="off" /><div id="cmd-list">' + items + '</div></div></div>';
}

function renderTutorial(): string {
  const steps = TUTORIAL_STEPS.map((s) => {
    const check = s.check !== undefined ? ' data-check="' + escapeHtml(s.check) + '" data-check-label="' + escapeHtml(s.checkLabel ?? 'Try it now') + '"' : '';
    return '<li data-target="' + s.target + '" data-title="' + escapeHtml(s.title) + '"' + check + '>' + escapeHtml(s.body) + '</li>';
  }).join('');
  return [
    '<ol id="tour-steps" hidden>' + steps + '</ol>',
    '<div id="tour-card" class="tour-card" role="dialog" aria-live="polite" aria-label="Onboarding tutorial" hidden>',
    '<div class="tour-progress"><span id="tour-bar"></span></div>',
    '<div class="muted mono" id="tour-step-count"></div>',
    '<h2 id="tour-title"></h2><p id="tour-body"></p>',
    '<div class="tour-check" id="tour-check" hidden><span aria-hidden="true">▸</span><span id="tour-check-label"></span></div>',
    '<div class="tour-actions"><button id="tour-skip" type="button">Skip</button><span class="spacer"></span>',
    '<button id="tour-back" type="button">Back</button><button id="tour-next" type="button" class="btn-accent">Next</button></div>',
    '</div>',
  ].join('');
}

/** Render the quick-jump palette and tutorial markup placed at the end of <body>. */
export function renderOverlays(): string {
  return renderPalette() + renderTutorial();
}

export { injectBillingPanel, withSupportInfoPanel } from './support-info-panel.ts';
