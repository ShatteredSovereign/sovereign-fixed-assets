/**
 * CLI command implementations for sovereign-fixed-assets (sfa).
 */
import { resolve } from 'node:path';
import {
  buildGlSyncBatch,
  FixedAssetsStore,
  calculateDisposal,
  formatCents,
  generateForm4562,
  generateForm4797,
  parseMoneyToCents,
  projectPortfolioDepreciation,
  runPortfolioDepreciation,
  type BookType,
  type GlSyncAccountOverrides,
  type TaxRegime,
} from '../index.ts';
import { assertAssetCategory, assertDisposalOnOrAfterPlacedInService } from '../engine/asset-validation.ts';
import { readEntityProfile } from '../store/entity-profile.ts';
import { buildAssetFromAddFlags } from './asset-add.ts';
import { depreciationElectionOptions, formatDepreciationSchedule } from './schedule-output.ts';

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

/** Read a CLI flag with an optional fallback. */
export function flagStr(flags: FlagMap, key: string, fallback = ''): string {
  return flags.get(key) ?? fallback;
}

/** Open the fixed-assets store for --dir (default cwd). */
export function openStore(flags: FlagMap): FixedAssetsStore {
  return new FixedAssetsStore(resolve(flagStr(flags, 'dir', process.cwd())));
}

/** Initialize an empty fixed-assets ledger in the chosen directory. */
export function cmdInit(flags: FlagMap): string {
  const dir = resolve(flagStr(flags, 'dir', process.cwd()));
  const store = openStore(flags);
  store.init();
  const profile = readEntityProfile(dir);
  const payload = {
    initialized: true,
    moduleDir: store.moduleDir,
    ...(profile !== null && profile.legalName.length > 0 ? { companyName: profile.legalName } : {}),
  };
  if (flags.has('json')) return toJson(payload);
  const company = profile !== null && profile.legalName.length > 0 ? ` for ${profile.legalName}` : '';
  return `Initialized fixed-assets ledger at ${store.moduleDir}${company}`;
}

/** Add a fixed asset to the register. */
export function cmdAdd(flags: FlagMap): string {
  const store = openStore(flags);
  const asset = buildAssetFromAddFlags(flags);
  const stored = store.addAsset(asset);
  return flags.has('json') ? toJson(stored) : `Added asset ${stored.id} (${stored.name}) — ${formatCents(stored.costCents)}`;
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
    ...depreciationElectionOptions(flags),
  });
  if (flags.has('json')) return toJson(result);
  return formatDepreciationSchedule(book, year, result);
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
  const calc = calculateDisposal(store.listAssets(), id);
  if (flags.has('json')) return toJson({ ...updated, disposalCalculation: calc });
  return [
    `Recorded disposal for ${updated.id} on ${date}`,
    `Tax realized gain/loss: ${formatCents(calc.realizedGainLossCents)}`,
    `GAAP realized gain/loss: ${formatCents(calc.gaapRealizedGainLossCents)}`,
  ].join('\n');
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
    ...(flags.has('replacement-category')
      ? { replacementCategory: assertAssetCategory(flagStr(flags, 'replacement-category')) }
      : {}),
  });
  return flags.has('json') ? toJson(res) : `Completed §1031 exchange into ${res.replacementAsset.id} (Carryover Basis: ${formatCents(res.summary.replacementCarryoverBasisCents)})`;
}

/** Generate IRS Form 4562 workpaper. */
export function cmdForm4562(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const wp = generateForm4562(store.listAssets(), year, depreciationElectionOptions(flags));
  if (flags.has('json')) return toJson(wp);
  const statement = wp.deMinimisElectionStatement !== undefined
    ? `\n${wp.deMinimisElectionStatement.statementText}`
    : '';
  return `IRS Form 4562 (FY${year}) — Line 12 Sec.179: ${formatCents(wp.partI.line12Sec179ExpenseDeductionCents)}, Line 14 Bonus: ${formatCents(wp.partII.line14SpecialAllowanceBonusCents)}, Line 22 Total: ${formatCents(wp.partIV.line22TotalDeductionCents)}${statement}`;
}

/** Generate IRS Form 4797 workpaper. */
export function cmdForm4797(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const wp = generateForm4797(store.listAssets(), year);
  if (flags.has('json')) return toJson(wp);
  const gaapGainLoss = wp.disposals.reduce((sum, d) => sum + d.gaapRealizedGainLossCents, 0n);
  return `IRS Form 4797 (FY${year}) — Disposals: ${wp.disposals.length}, Part I §1231: ${formatCents(wp.partI.line7TotalSec1231GainLossCents)}, Part II Ordinary: ${formatCents(wp.partII.line17TotalOrdinaryGainLossCents)}, GAAP gain/loss: ${formatCents(gaapGainLoss)}`;
}

/** Collect optional GL account overrides from CLI flags. */
export function glAccountOverridesFromFlags(flags: FlagMap): GlSyncAccountOverrides {
  return {
    ...(flags.has('depreciation-account') ? { depreciationAccount: flagStr(flags, 'depreciation-account') } : {}),
    ...(flags.has('accum-depr-account') ? { accumDeprAccount: flagStr(flags, 'accum-depr-account') } : {}),
  };
}

/** Export balanced GL journal-entry batch JSON. */
export function cmdGlExport(flags: FlagMap): string {
  const store = openStore(flags);
  const year = Number(flagStr(flags, 'year', String(new Date().getUTCFullYear())));
  const book = flagStr(flags, 'book', 'gaap') as BookType;
  return toJson(buildGlSyncBatch(store.listAssets(), year, book, glAccountOverridesFromFlags(flags)));
}

