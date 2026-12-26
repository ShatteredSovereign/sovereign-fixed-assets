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

interface AccountPair {
  readonly assetCode: string;
  readonly assetName: string;
  readonly accumCode: string;
  readonly accumName: string;
}

const CATEGORY_ACCOUNTS: ReadonlyMap<AssetCategory, AccountPair> = new Map([
  ['computers', { assetCode: '1510', assetName: 'Computer Equipment', accumCode: '1519', accumName: 'Accum. Depr. - Computer Equipment' }],
  ['machinery-equipment', { assetCode: '1520', assetName: 'Machinery & Equipment', accumCode: '1529', accumName: 'Accum. Depr. - Machinery & Equipment' }],
  ['furniture-fixtures', { assetCode: '1530', assetName: 'Furniture & Fixtures', accumCode: '1539', accumName: 'Accum. Depr. - Furniture & Fixtures' }],
  ['vehicles', { assetCode: '1540', assetName: 'Vehicles', accumCode: '1549', accumName: 'Accum. Depr. - Vehicles' }],
  ['land-improvements', { assetCode: '1550', assetName: 'Land Improvements', accumCode: '1559', accumName: 'Accum. Depr. - Land Improvements' }],
  ['residential-building', { assetCode: '1560', assetName: 'Residential Buildings', accumCode: '1569', accumName: 'Accum. Depr. - Residential Buildings' }],
  ['commercial-building', { assetCode: '1570', assetName: 'Commercial Buildings', accumCode: '1579', accumName: 'Accum. Depr. - Commercial Buildings' }],
  ['leasehold-improvements', { assetCode: '1580', assetName: 'Leasehold Improvements', accumCode: '1589', accumName: 'Accum. Depr. - Leasehold Improvements' }],
  ['other', { assetCode: '1590', assetName: 'Other Fixed Assets', accumCode: '1599', accumName: 'Accum. Depr. - Other Fixed Assets' }],
]);

const DEFAULT_PAIR: AccountPair = {
  assetCode: '1590',
  assetName: 'Other Fixed Assets',
  accumCode: '1599',
  accumName: 'Accum. Depr. - Other Fixed Assets',
};

/** Generate balanced GL journal entries for depreciation and disposals in taxYear. */
export function buildGlSyncBatch(
  assets: readonly AssetRecord[],
  taxYear: number,
  book: BookType = 'gaap',
  regime: TaxRegime = 'obbba',
): GlSyncBatch {
  const entries: GlJournalEntry[] = [];
  const deprEntry = buildDepreciationEntry(assets, taxYear, book, regime);
  if (deprEntry !== null) entries.push(deprEntry);

  for (const asset of assets) {
    if (asset.disposal === undefined) continue;
    if (parseIsoDate(asset.disposal.disposedDate).year !== taxYear) continue;
    entries.push(buildDisposalEntry(assets, asset, regime));
  }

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

function buildDepreciationEntry(
  assets: readonly AssetRecord[],
  taxYear: number,
  book: BookType,
  regime: TaxRegime,
): GlJournalEntry | null {
  const run = runPortfolioDepreciation(assets, { taxYear, book, regime });
  const byCategory = new Map<AssetCategory, bigint>();
  for (const row of run.rows) {
    if (row.totalCurrentDepreciationCents <= 0n) continue;
    byCategory.set(row.category, (byCategory.get(row.category) ?? 0n) + row.totalCurrentDepreciationCents);
  }
  if (byCategory.size === 0) return null;

  const lines: GlJournalLine[] = [];
  let total = 0n;
  for (const [cat, amount] of byCategory.entries()) {
    const pair = CATEGORY_ACCOUNTS.get(cat) ?? DEFAULT_PAIR;
    total += amount;
    lines.push({
      accountCode: pair.accumCode,
      accountName: pair.accumName,
      debitCents: 0n,
      creditCents: amount,
      memo: `FY${taxYear} ${book} depreciation (${cat})`,
    });
  }
  lines.unshift({
    accountCode: '6500',
    accountName: 'Depreciation Expense',
    debitCents: total,
    creditCents: 0n,
    memo: `FY${taxYear} ${book} depreciation expense`,
  });

  const date = `${taxYear}-12-31`;
  const key = sha256Hex(`depr|${taxYear}|${book}|${total.toString()}`);
  return {
    idempotencyKey: `sfa-depr-${key.slice(0, 16)}`,
    date,
    reference: `SFA-DEPR-${taxYear}`,
    memo: `Annual ${book} depreciation for ${taxYear}`,
    lines,
    totalDebitsCents: total,
    totalCreditsCents: total,
  };
}

function buildDisposalEntry(
  assets: readonly AssetRecord[],
  asset: AssetRecord,
  regime: TaxRegime,
): GlJournalEntry {
  const calc = calculateDisposal(assets, asset.id, regime);
  const pair = CATEGORY_ACCOUNTS.get(asset.category) ?? DEFAULT_PAIR;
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
      accountCode: pair.accumCode,
      accountName: pair.accumName,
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
