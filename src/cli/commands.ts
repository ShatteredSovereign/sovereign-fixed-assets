/**
 * CLI command implementations for sovereign-fixed-assets (sfa).
 */
import { resolve } from 'node:path';
import {
  buildGlSyncBatch,
  createStandaloneContext,
  exportAssetsToCsv,
  FixedAssetsStore,
  formatCents,
  generateForm4562,
  generateForm4797,
  importAssetsFromCsv,
  parseMoneyToCents,
  projectPortfolioDepreciation,
  readRegularFileSafe,
  runPortfolioDepreciation,
  startFixedAssetsUiServer,
  writeFileAtomic,
  type AssetCategory,
  type AssetRecord,
  type BookType,
  type CsvImportFormat,
  type ListedPropertyType,
  type TaxRegime,
} from '../index.ts';
import { assertDisposalOnOrAfterPlacedInService, parseMacrsClassInput } from '../engine/asset-validation.ts';

/** Parsed CLI flags map. */
export type FlagMap = ReadonlyMap<string, string>;

/** Serialize any object containing bigints cleanly to JSON. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);
}

/** Parse --key value and --flag arguments into a Map (safe against prototype keys, FM-026). */
export function parseFlags(args: readonly string[]): FlagMap {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    i = consumeFlagToken(args, i, flags);
  }
  return flags;
}

function consumeFlagToken(args: readonly string[], idx: number, flags: Map<string, string>): number {
  const token = args[idx] ?? '';
  if (!token.startsWith('--')) return idx;
  const eq = token.indexOf('=');
  if (eq > 0) {
    flags.set(token.slice(2, eq), token.slice(eq + 1));
    return idx;
  }
  const next = args[idx + 1];
  if (next !== undefined && !next.startsWith('--')) {
    flags.set(token.slice(2), next);
    return idx + 1;
  }
  flags.set(token.slice(2), 'true');
  return idx;
}

function flagStr(flags: FlagMap, key: string, fallback = ''): string {
  return flags.get(key) ?? fallback;
}

function openStore(flags: FlagMap): FixedAssetsStore {
  return new FixedAssetsStore(resolve(flagStr(flags, 'dir', process.cwd())));
}

/** Initialize an empty fixed-assets ledger in the chosen directory. */
export function cmdInit(flags: FlagMap): string {
  const store = openStore(flags);
  store.init();
  const payload = { initialized: true, moduleDir: store.moduleDir };
  return flags.has('json') ? toJson(payload) : `Initialized fixed-assets ledger at ${store.moduleDir}`;
}

/** Add a fixed asset to the register. */
export function cmdAdd(flags: FlagMap): string {
  const store = openStore(flags);
  const cls = parseMacrsClassInput(flagStr(flags, 'class', '5'));
  const asset: AssetRecord = {
    id: flagStr(flags, 'id'),
    name: flagStr(flags, 'name'),
    category: flagStr(flags, 'category', 'machinery-equipment') as AssetCategory,
    placedInServiceDate: flagStr(flags, 'date'),
    ...(flags.has('acquisition-date') ? { acquisitionDate: flagStr(flags, 'acquisition-date') } : {}),
    costCents: parseMoneyToCents(flagStr(flags, 'cost', '0')),
    propertyClass: cls,
    taxMethod: flagStr(flags, 'method') === 'macrs-ads' ? 'macrs-ads' : 'macrs-gds',
    sec179RequestedCents: parseMoneyToCents(flagStr(flags, 'sec179', '0')),
    bonusOptOut: flagStr(flags, 'bonus-opt-out') === 'true',
    listedProperty: flagStr(flags, 'listed', 'none') as ListedPropertyType,
    businessUseBps: parseMoneyToCents(flagStr(flags, 'biz-use', '100')),
    gaap: {
      method: flagStr(flags, 'gaap-method', 'sl') as 'sl' | 'ddb' | 'uop',
      usefulLifeYears: Number(flagStr(flags, 'gaap-life', String(Math.ceil(cls)))),
      salvageValueCents: parseMoneyToCents(flagStr(flags, 'salvage', '0')),
    },
  };
  store.addAsset(asset);
  return flags.has('json') ? toJson(asset) : `Added asset ${asset.id} (${asset.name}) — ${formatCents(asset.costCents)}`;
}

/** List all assets in the register. */
export function cmdList(flags: FlagMap): string {
  const store = openStore(flags);
  const assets = store.listAssets();
  if (flags.has('json')) return toJson({ assets });
  if (assets.length === 0) return 'No fixed assets registered.';
  return assets.map((a) => `${a.id} | ${a.name} | ${a.placedInServiceDate} | ${formatCents(a.costCents)} | ${a.propertyClass}-yr`).join('\n');
}

/** Run portfolio depreciation for a tax year and book. */
export function cmdDepreciate(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const book = flagStr(flags, 'book', 'federal-tax') as BookType;
  const regime = flagStr(flags, 'regime', 'obbba') as TaxRegime;
  const incRaw = flags.get('taxable-income');
  const result = runPortfolioDepreciation(store.listAssets(), {
    taxYear: year,
    book,
    regime,
    ...(incRaw !== undefined ? { taxableIncomeLimitCents: parseMoneyToCents(incRaw) } : {}),
  });
  if (flags.has('json')) return toJson(result);
  const lines = [
    `Depreciation (${book}, FY${year}) — Total: ${formatCents(result.totalDepreciationCents)}`,
    `Mid-Quarter Test: ${result.midQuarterTest.midQuarterTriggered ? 'MQ Triggered (>40% Q4)' : 'HY Convention'}`,
    ...result.rows.map((r) => `  ${r.assetId} ${r.assetName}: ${formatCents(r.totalCurrentDepreciationCents)} (End Basis: ${formatCents(r.endingAdjustedBasisCents)})`),
  ];
  return lines.join('\n');
}

/** Project multi-year depreciation (default 5 years). */
export function cmdProject(flags: FlagMap): string {
  const store = openStore(flags);
  const start = Number(flagStr(flags, 'start', String(new Date().getUTCFullYear())));
  const years = Number(flagStr(flags, 'years', '5'));
  const book = flagStr(flags, 'book', 'federal-tax') as BookType;
  const proj = projectPortfolioDepreciation(store.listAssets(), start, years, book);
  if (flags.has('json')) return toJson({ projections: proj });
  return proj.map((p) => `FY${p.taxYear}: ${formatCents(p.totalDepreciationCents)} (${p.rows.length} assets)`).join('\n');
}

/** Record an asset disposal. */
export function cmdDispose(flags: FlagMap): string {
  const store = openStore(flags);
  const id = flagStr(flags, 'id');
  const date = flagStr(flags, 'date');
  const existing = store.getAsset(id);
  if (existing !== null) {
    assertDisposalOnOrAfterPlacedInService(date, existing.placedInServiceDate, id);
  }
  const updated = store.recordDisposal(id, {
    disposedDate: date,
    proceedsCents: parseMoneyToCents(flagStr(flags, 'proceeds', '0')),
    sellingExpensesCents: parseMoneyToCents(flagStr(flags, 'expenses', '0')),
    disposedPortionBps: parseMoneyToCents(flagStr(flags, 'partial-pct', '100')),
    reason: 'sale',
  });
  return flags.has('json') ? toJson(updated) : `Recorded disposal for ${updated.id} on ${date}`;
}

/** Record an IRC §1031 real-property like-kind exchange. */
export function cmdExchange1031(flags: FlagMap): string {
  const store = openStore(flags);
  const srcId = flagStr(flags, 'id', 'AST');
  const res = store.recordExchange1031({
    relinquishedAssetId: flagStr(flags, 'id'),
    replacementAssetId: flagStr(flags, 'replacement-id', `${srcId}-1031`),
    replacementName: flagStr(flags, 'replacement-name', 'Replacement Property'),
    exchangeDate: flagStr(flags, 'date'),
    fairMarketValueReceivedCents: parseMoneyToCents(flagStr(flags, 'fmv', '0')),
    bootReceivedCents: parseMoneyToCents(flagStr(flags, 'boot-received', '0')),
    bootPaidCents: parseMoneyToCents(flagStr(flags, 'boot-paid', '0')),
  });
  return flags.has('json') ? toJson(res) : `Completed §1031 exchange into ${res.replacementAsset.id} (Carryover Basis: ${formatCents(res.summary.replacementCarryoverBasisCents)})`;
}

/** Generate IRS Form 4562 workpaper. */
export function cmdForm4562(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const wp = generateForm4562(store.listAssets(), year);
  if (flags.has('json')) return toJson(wp);
  return `IRS Form 4562 (FY${year}) — Line 12 Sec.179: ${formatCents(wp.partI.line12Sec179ExpenseDeductionCents)}, Line 14 Bonus: ${formatCents(wp.partII.line14SpecialAllowanceBonusCents)}, Line 22 Total: ${formatCents(wp.partIV.line22TotalDeductionCents)}`;
}

/** Generate IRS Form 4797 workpaper. */
export function cmdForm4797(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const wp = generateForm4797(store.listAssets(), year);
  if (flags.has('json')) return toJson(wp);
  return `IRS Form 4797 (FY${year}) — Disposals: ${wp.disposals.length}, Part I §1231: ${formatCents(wp.partI.line7TotalSec1231GainLossCents)}, Part II Ordinary: ${formatCents(wp.partII.line17TotalOrdinaryGainLossCents)}`;
}

/** Export balanced GL journal-entry batch JSON. */
export function cmdGlExport(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const book = flagStr(flags, 'book', 'gaap') as BookType;
  return toJson(buildGlSyncBatch(store.listAssets(), year, book));
}

/** Import fixed assets from CSV (Sovereign, Asset Keeper Pro, or Fixed Assets CS). */
export function cmdImportCsv(flags: FlagMap): string {
  const store = openStore(flags);
  const file = flagStr(flags, 'file');
  const format = flagStr(flags, 'format', 'auto') as CsvImportFormat;
  const count = store.importAssets(importAssetsFromCsv(readRegularFileSafe(resolve(file)), format));
  return flags.has('json') ? toJson({ imported: count }) : `Imported ${count} fixed assets from ${file}`;
}

/** Export fixed assets to formula-safe Sovereign CSV. */
export function cmdExportCsv(flags: FlagMap): string {
  const store = openStore(flags);
  const csv = exportAssetsToCsv(store.listAssets());
  const out = flags.get('out');
  if (out !== undefined) {
    writeFileAtomic(resolve(out), csv);
    return `Exported CSV to ${out}`;
  }
  return csv;
}

/** Start the local loopback Web UI server. */
export async function cmdUi(flags: FlagMap): Promise<string> {
  const dir = resolve(flagStr(flags, 'dir', process.cwd()));
  const port = Number(flagStr(flags, 'port', '4562'));
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const server = await startFixedAssetsUiServer({ context: createStandaloneContext({ dataDir: dir, taxYear: year }), port });
  return `Sovereign Fixed Assets UI running at ${server.url} (Data: ${dir}/fixed-assets)`;
}
