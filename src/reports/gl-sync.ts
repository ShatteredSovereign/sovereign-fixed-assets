/**
 * Balanced General Ledger Journal-Entry Export (sovereign.gl-batch.v1)
 * for seamless sync into sovereign-accounting.
 * Enforces exact double-entry tie-out (debits === credits, FM-018) and
 * deterministic content-based idempotency keys (FM-024).
 */
import { parseIsoDate } from '../core/dates.ts';
import { sha256Hex } from '../core/fs-atomic.ts';
import { calculateDisposal } from '../engine/disposals.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetCategory, AssetRecord, BookType } from '../engine/types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { glAssetAccountPair } from './gl-category-accounts.ts';

/** Single debit or credit line inside a GL journal entry. */
export interface GlJournalLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly debitCents: bigint;
  readonly creditCents: bigint;
  readonly memo: string;
}

/** Balanced double-entry journal entry with deterministic idempotency key. */
export interface GlJournalEntry {
  readonly idempotencyKey: string;
  readonly date: string;
  readonly reference: string;
  readonly memo: string;
  readonly lines: readonly GlJournalLine[];
  readonly totalDebitsCents: bigint;
  readonly totalCreditsCents: bigint;
}

/** Export payload consumable by sovereign-accounting or any external GL. */
export interface GlSyncBatch {
  readonly contract: 'sovereign.gl-batch.v1';
  readonly sourceModule: 'sovereign.fixed-assets.v1';
  readonly taxYear: number;
  readonly book: BookType;
  readonly entries: readonly GlJournalEntry[];
  readonly totalDebitsCents: bigint;
  readonly totalCreditsCents: bigint;
  readonly balanced: boolean;
}

/** Resolved GL account code and display name. */
export interface GlAccountRef {
  readonly accountCode: string;
  readonly accountName: string;
}

/** Optional CPA overrides for depreciation expense and accumulated depreciation. */
export interface GlSyncAccountOverrides {
  readonly depreciationAccount?: string;
  readonly accumDeprAccount?: string;
}

/** Optional book-run settings and GL account overrides for `buildGlSyncBatch`. */
export interface GlSyncBatchOptions extends GlSyncAccountOverrides {
  readonly regime?: TaxRegime;
}

/** Default depreciation-expense account aligned to sovereign-accounting (not 6500 Travel and Meals). */
export const DEFAULT_DEPRECIATION_EXPENSE: GlAccountRef = {
  accountCode: '6800',
  accountName: 'Depreciation Expense',
};

/** Default contra-asset account matching sovereign-accounting `1510 Accumulated Depreciation`. */
export const DEFAULT_ACCUM_DEPRECIATION: GlAccountRef = {
  accountCode: '1510',
  accountName: 'Accumulated Depreciation',
};

const ACCOUNT_CODE_RE = /^\d{3,8}$/;

interface GlDeprRun {
  readonly book: BookType;
  readonly regime: TaxRegime;
  readonly expense: GlAccountRef;
  readonly accum: GlAccountRef;
}

/**
 * Resolve a CLI/UI account override. Numeric values replace the account code;
 * other non-empty values replace the account name and keep the default code.
 */
export function resolveGlAccount(raw: string | undefined, fallback: GlAccountRef): GlAccountRef {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return fallback;
  if (ACCOUNT_CODE_RE.test(trimmed)) return { accountCode: trimmed, accountName: fallback.accountName };
  return { accountCode: fallback.accountCode, accountName: trimmed };
}

function resolveExportAccounts(overrides: GlSyncAccountOverrides | undefined): {
  readonly expense: GlAccountRef;
  readonly accum: GlAccountRef;
} {
  return {
    expense: resolveGlAccount(overrides?.depreciationAccount, DEFAULT_DEPRECIATION_EXPENSE),
    accum: resolveGlAccount(overrides?.accumDeprAccount, DEFAULT_ACCUM_DEPRECIATION),
  };
}

/** Generate balanced GL journal entries for depreciation and disposals in taxYear. */
export function buildGlSyncBatch(
  assets: readonly AssetRecord[],
  taxYear: number,
  book: BookType = 'gaap',
  options: GlSyncBatchOptions = {},
): GlSyncBatch {
  const regime = options.regime ?? 'obbba';
  const resolved = resolveExportAccounts(options);
  const entries: GlJournalEntry[] = [];
  const deprEntry = buildDepreciationEntry(assets, taxYear, { book, regime, ...resolved });
  if (deprEntry !== null) entries.push(deprEntry);
  appendYearDisposals(entries, assets, { taxYear, regime, accum: resolved.accum });

  let totalDr = 0n;
  let totalCr = 0n;
  for (const e of entries) {
    totalDr += e.totalDebitsCents;
    totalCr += e.totalCreditsCents;
  }

  return {
    contract: 'sovereign.gl-batch.v1',
    sourceModule: 'sovereign.fixed-assets.v1',
    taxYear,
    book,
    entries,
    totalDebitsCents: totalDr,
    totalCreditsCents: totalCr,
    balanced: totalDr === totalCr,
  };
}

function appendYearDisposals(
  entries: GlJournalEntry[],
  assets: readonly AssetRecord[],
  run: { readonly taxYear: number; readonly regime: TaxRegime; readonly accum: GlAccountRef },
): void {
  for (const asset of assets) {
    if (asset.disposal === undefined) continue;
    if (parseIsoDate(asset.disposal.disposedDate).year !== run.taxYear) continue;
    entries.push(buildDisposalEntry(assets, asset, run.regime, run.accum));
  }
}

function buildDepreciationEntry(
  assets: readonly AssetRecord[],
  taxYear: number,
  run: GlDeprRun,
): GlJournalEntry | null {
  const portfolio = runPortfolioDepreciation(assets, { taxYear, book: run.book, regime: run.regime });
  const byCategory = new Map<AssetCategory, bigint>();
  for (const row of portfolio.rows) {
    if (row.totalCurrentDepreciationCents <= 0n) continue;
    byCategory.set(row.category, (byCategory.get(row.category) ?? 0n) + row.totalCurrentDepreciationCents);
  }
  if (byCategory.size === 0) return null;

  const lines: GlJournalLine[] = [];
  let total = 0n;
  for (const [cat, amount] of byCategory.entries()) {
    total += amount;
    lines.push({
      accountCode: run.accum.accountCode,
      accountName: run.accum.accountName,
      debitCents: 0n,
      creditCents: amount,
      memo: `FY${taxYear} ${run.book} depreciation (${cat})`,
    });
  }
  lines.unshift({
    accountCode: run.expense.accountCode,
    accountName: run.expense.accountName,
    debitCents: total,
    creditCents: 0n,
    memo: `FY${taxYear} ${run.book} depreciation expense`,
  });

  const key = sha256Hex(`depr|${taxYear}|${run.book}|${total.toString()}`);
  return {
    idempotencyKey: `sfa-depr-${key.slice(0, 16)}`,
    date: `${taxYear}-12-31`,
    reference: `SFA-DEPR-${taxYear}`,
    memo: `Annual ${run.book} depreciation for ${taxYear}`,
    lines,
    totalDebitsCents: total,
    totalCreditsCents: total,
  };
}

function buildDisposalEntry(
  assets: readonly AssetRecord[],
  asset: AssetRecord,
  regime: TaxRegime,
  accum: GlAccountRef,
): GlJournalEntry {
  const calc = calculateDisposal(assets, asset.id, regime);
  const pair = glAssetAccountPair(asset.category);
  const lines: GlJournalLine[] = [];

  if (calc.netProceedsCents > 0n) {
    lines.push({
      accountCode: '1010',
      accountName: 'Cash - Operating',
      debitCents: calc.netProceedsCents,
      creditCents: 0n,
      memo: `Proceeds from disposal of ${asset.name}`,
    });
  }
  if (calc.allocatedAccumulatedDeprCents > 0n) {
    lines.push({
      accountCode: accum.accountCode,
      accountName: accum.accountName,
      debitCents: calc.allocatedAccumulatedDeprCents,
      creditCents: 0n,
      memo: `Clear accumulated depreciation for ${asset.name}`,
    });
  }
  lines.push({
    accountCode: pair.assetCode,
    accountName: pair.assetName,
    debitCents: 0n,
    creditCents: calc.allocatedCostCents,
    memo: `Remove cost basis of ${asset.name}`,
  });
  appendGainLossLine(lines, calc.realizedGainLossCents, asset.name);

  const totalDr = lines.reduce((acc, l) => acc + l.debitCents, 0n);
  const totalCr = lines.reduce((acc, l) => acc + l.creditCents, 0n);
  const key = sha256Hex(`disp|${asset.id}|${calc.disposedDate}|${totalDr.toString()}`);
  return {
    idempotencyKey: `sfa-disp-${key.slice(0, 16)}`,
    date: calc.disposedDate,
    reference: `SFA-DISP-${asset.id}`,
    memo: `Disposal of ${asset.name}`,
    lines,
    totalDebitsCents: totalDr,
    totalCreditsCents: totalCr,
  };
}

function appendGainLossLine(lines: GlJournalLine[], gainLoss: bigint, name: string): void {
  if (gainLoss > 0n) {
    lines.push({
      accountCode: '7100',
      accountName: 'Gain on Disposal of Fixed Assets',
      debitCents: 0n,
      creditCents: gainLoss,
      memo: `Gain on disposal of ${name}`,
    });
  } else if (gainLoss < 0n) {
    lines.push({
      accountCode: '7200',
      accountName: 'Loss on Disposal of Fixed Assets',
      debitCents: -gainLoss,
      creditCents: 0n,
      memo: `Loss on disposal of ${name}`,
    });
  }
}
