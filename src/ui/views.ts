/**
 * Server-rendered HTML views for the standalone / bolted-in Sovereign Fixed Assets Web UI.
 * Palette: Obsidian (#0B0A10), Deep Purple (#1E1338 / #7C3AED), Gold (#D4AF37), Emerald (#10B981).
 * Features the 4-pointed Sovereign Crown emblem at /assets/crown.png.
 */
import { formatCents } from '../core/money.ts';
import type { AssetRecord, BookType, PortfolioDepreciationResult } from '../engine/types.ts';
import type { SuiteContextState } from '../module/contract.ts';
import type { Form4562Workpaper } from '../reports/form-4562.ts';
import type { Form4797Workpaper } from '../reports/form-4797.ts';

/** Escape untrusted text for safe HTML interpolation. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const CSS = `
:root {
  --bg: #0b0a10; --surface: #141122; --surface-2: #1e1338; --border: #2f2354;
  --purple: #7c3aed; --gold: #d4af37; --emerald: #10b981; --text: #f3f0ff; --muted: #a79bc8;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
header { display: flex; align-items: center; justify-content: space-between; padding: 14px 24px; background: linear-gradient(90deg, var(--surface-2), var(--surface)); border-bottom: 1px solid var(--border); }
.brand { display: flex; align-items: center; gap: 12px; }
.brand img { width: 32px; height: 32px; border-radius: 6px; border: 1px solid var(--gold); }
.brand h1 { margin: 0; font-size: 18px; color: var(--gold); letter-spacing: 0.4px; }
.ctx { font-size: 12px; color: var(--muted); text-align: right; }
.ctx strong { color: var(--emerald); }
main { max-width: 1200px; margin: 20px auto; padding: 0 20px 40px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 20px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 18px; }
.card h2 { margin: 0 0 12px; font-size: 15px; color: var(--gold); }
.kpi-label { font-size: 12px; color: var(--muted); }
.kpi-val { font-size: 22px; font-weight: 700; margin-top: 4px; color: var(--text); }
.badge { display: inline-block; padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: var(--surface-2); border: 1px solid var(--purple); color: var(--gold); }
.badge-ok { border-color: var(--emerald); color: var(--emerald); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
th { color: var(--muted); font-weight: 600; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
.nav { display: flex; gap: 10px; margin-bottom: 18px; flex-wrap: wrap; }
.nav a { color: var(--text); text-decoration: none; padding: 7px 14px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); font-size: 13px; }
.nav a.active { background: var(--purple); border-color: var(--gold); }
form.inline { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
input, select, button { background: #0f0c1a; color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font-size: 13px; }
button { background: var(--purple); border-color: var(--gold); cursor: pointer; font-weight: 600; }
button:hover { opacity: 0.9; }
`;

/** Input data required to render the main dashboard HTML page. */
export interface DashboardRenderInput {
  readonly context: SuiteContextState;
  readonly storageDir: string;
  readonly book: BookType;
  readonly assets: readonly AssetRecord[];
  readonly schedule: PortfolioDepreciationResult;
  readonly form4562: Form4562Workpaper;
  readonly form4797: Form4797Workpaper;
}

/** Render the full interactive Sovereign Fixed Assets HTML dashboard. */
export function renderDashboardHtml(data: DashboardRenderInput): string {
  const { context, storageDir, book, assets, schedule, form4562, form4797 } = data;
  const mqBadge = schedule.midQuarterTest.midQuarterTriggered
    ? '<span class="badge">Mid-Quarter (MQ) Triggered (&gt;40% Q4)</span>'
    : '<span class="badge badge-ok">Half-Year (HY) Convention</span>';

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Sovereign Fixed Assets</title>',
    `<style>${CSS}</style></head><body>`,
    renderHeader(context, storageDir),
    '<main>',
    renderBookNav(book),
    renderKpiGrid(assets.length, schedule, mqBadge),
    renderScheduleTable(schedule),
    renderFormsSummary(form4562, form4797),
    renderAddAssetCard(context.activeSeatRole === 'read-only'),
    '</main></body></html>',
  ].join('');
}

function renderHeader(ctx: SuiteContextState, storageDir: string): string {
  return `<header>
    <div class="brand">
      <img src="/assets/crown.png" alt="Sovereign Crown"/>
      <div>
        <h1>Sovereign Fixed Assets</h1>
        <div style="font-size:11px;color:var(--muted)">Contract: sovereign.module.v1 · sovereign.fixed-assets.v1</div>
      </div>
    </div>
    <div class="ctx">
      <div><strong>${escapeHtml(ctx.activeCompanyName)}</strong> · Tax Year ${ctx.taxYear}</div>
      <div>Seat: ${escapeHtml(ctx.activeSeatName)} (${escapeHtml(ctx.activeSeatRole)}) · Data: ${escapeHtml(storageDir)}</div>
    </div>
  </header>`;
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
      return `<a href="/?book=${id}"${cls}>${label}</a>`;
    })
    .join('');
  return `<nav class="nav">${links}<a href="/api/form-4562" target="_blank">Form 4562 JSON</a><a href="/api/form-4797" target="_blank">Form 4797 JSON</a><a href="/api/gl-sync" target="_blank">GL Sync JSON</a></nav>`;
}

function renderKpiGrid(count: number, s: PortfolioDepreciationResult, mqBadge: string): string {
  return `<div class="grid">
    <div class="card"><div class="kpi-label">Active Assets</div><div class="kpi-val">${count}</div></div>
    <div class="card"><div class="kpi-label">Total Current Depreciation</div><div class="kpi-val">${formatCents(s.totalDepreciationCents)}</div></div>
    <div class="card"><div class="kpi-label">Section 179 + Bonus</div><div class="kpi-val">${formatCents(s.sec179TotalAllowedCents + s.totalBonusCents)}</div></div>
    <div class="card"><div class="kpi-label">IRS 40% Mid-Quarter Test</div><div style="margin-top:8px">${mqBadge}</div></div>
  </div>`;
}

function renderScheduleTable(s: PortfolioDepreciationResult): string {
  const rowsHtml = s.rows.length === 0
    ? '<tr><td colspan="9" style="color:var(--muted)">No assets placed in service for this tax year yet.</td></tr>'
    : s.rows.map((r) => `<tr>
        <td>${escapeHtml(r.assetId)}</td>
        <td>${escapeHtml(r.assetName)}</td>
        <td>${r.propertyClass}-yr ${escapeHtml(r.convention)}</td>
        <td>${escapeHtml(r.method)}</td>
        <td class="num">${formatCents(r.businessBasisCents)}</td>
        <td class="num">${formatCents(r.sec179AllowedCents)}</td>
        <td class="num">${formatCents(r.bonusDepreciationCents)}</td>
        <td class="num">${formatCents(r.totalCurrentDepreciationCents)}</td>
        <td class="num">${formatCents(r.endingAdjustedBasisCents)}</td>
      </tr>`).join('');

  return `<div class="card"><h2>Depreciation Schedule (${escapeHtml(s.book)} · FY${s.taxYear})</h2>
    <table><thead><tr>
      <th>ID</th><th>Asset</th><th>Class / Conv</th><th>Method</th>
      <th class="num">Basis</th><th class="num">Sec. 179</th><th class="num">Bonus</th>
      <th class="num">Current Depr.</th><th class="num">Ending Basis</th>
    </tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}

function renderFormsSummary(f4562: Form4562Workpaper, f4797: Form4797Workpaper): string {
  return `<div class="grid">
    <div class="card">
      <h2>IRS Form 4562 Summary (FY${f4562.taxYear})</h2>
      <div>Part I Sec. 179 Allowed (Line 12): <strong>${formatCents(f4562.partI.line12Sec179ExpenseDeductionCents)}</strong></div>
      <div>Part I Carryforward (Line 13): <strong>${formatCents(f4562.partI.line13CarryoverToNextYearCents)}</strong></div>
      <div>Part II Bonus Allowance (Line 14): <strong>${formatCents(f4562.partII.line14SpecialAllowanceBonusCents)}</strong></div>
      <div>Part IV Total Deduction (Line 22): <strong style="color:var(--emerald)">${formatCents(f4562.partIV.line22TotalDeductionCents)}</strong></div>
    </div>
    <div class="card">
      <h2>IRS Form 4797 Summary (FY${f4797.taxYear})</h2>
      <div>Disposals This Year: <strong>${f4797.disposals.length}</strong></div>
      <div>Part I §1231 Gain/Loss (Line 7): <strong>${formatCents(f4797.partI.line7TotalSec1231GainLossCents)}</strong></div>
      <div>Part II Ordinary Gain/Loss (Line 17): <strong>${formatCents(f4797.partII.line17TotalOrdinaryGainLossCents)}</strong></div>
      <div>Part III §1245 / §1250 Recapture: <strong>${formatCents(f4797.partIII.line25bSec1245RecaptureCents)} / ${formatCents(f4797.partIII.line26gSec1250UnrecapturedCents)}</strong></div>
    </div>
  </div>`;
}

function renderAddAssetCard(readOnly: boolean): string {
  if (readOnly) {
    return '<div class="card"><h2>Asset Register</h2><p style="color:var(--muted)">Read-only seat: asset mutations are disabled.</p></div>';
  }
  return `<div class="card"><h2>Quick Add Fixed Asset</h2>
    <form class="inline" method="POST" action="/api/assets">
      <input name="id" placeholder="Asset ID (e.g. FA-001)" required/>
      <input name="name" placeholder="Asset Name" required/>
      <input name="placedInServiceDate" placeholder="YYYY-MM-DD" required/>
      <input name="cost" placeholder="Cost (e.g. 25000.00)" required/>
      <select name="propertyClass">
        <option value="3">3-yr MACRS</option>
        <option value="5" selected>5-yr MACRS</option>
        <option value="7">7-yr MACRS</option>
        <option value="10">10-yr MACRS</option>
        <option value="15">15-yr MACRS</option>
        <option value="20">20-yr MACRS</option>
        <option value="27.5">27.5-yr Residential</option>
        <option value="39">39-yr Nonresidential</option>
      </select>
      <input name="sec179" placeholder="Sec. 179 (e.g. 0)" value="0"/>
      <button type="submit">Add Asset</button>
    </form></div>`;
}
