/**
 * GL journal entry for an IRC §1031 like-kind exchange.
 * A qualifying exchange is not booked as a cash sale of the relinquished property.
 */
import { sha256Hex } from '../core/fs-atomic.ts';
import { calculateDisposal } from '../engine/disposals.ts';
import type { AssetRecord } from '../engine/types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { glAssetAccountPair } from './gl-category-accounts.ts';

/** Minimal journal line shape shared with the GL batch exporter. */
export interface ExchangeJournalLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly debitCents: bigint;
  readonly creditCents: bigint;
  readonly memo: string;
}

/** Minimal journal entry shape shared with the GL batch exporter. */
export interface ExchangeJournalEntry {
  readonly idempotencyKey: string;
  readonly date: string;
  readonly reference: string;
  readonly memo: string;
  readonly lines: readonly ExchangeJournalLine[];
  readonly totalDebitsCents: bigint;
  readonly totalCreditsCents: bigint;
}

/** Accumulated-depreciation account used when clearing the relinquished asset. */
export interface ExchangeAccumAccount {
  readonly accountCode: string;
  readonly accountName: string;
}

/** Build a balanced like-kind exchange entry for a relinquished asset. */
export function buildExchange1031Entry(
  assets: readonly AssetRecord[],
  relinquished: AssetRecord,
  regime: TaxRegime,
  accum: ExchangeAccumAccount,
): ExchangeJournalEntry {
  const calc = calculateDisposal(assets, relinquished.id, regime);
  const replacement = assets.find((a) => a.exchange1031SourceId === relinquished.id);
  const lines: ExchangeJournalLine[] = [];
  if (replacement !== undefined) lines.push(replacementDebit(replacement));
  const accumCents = calc.allocatedAccumulatedDeprCents;
  if (accumCents > 0n) lines.push(accumDebit(accum, accumCents, relinquished.name));
  lines.push(costCredit(relinquished, calc.allocatedCostCents));
  plugDifference(lines, relinquished.name);
  return toEntry(relinquished, lines);
}

function replacementDebit(replacement: AssetRecord): ExchangeJournalLine {
  const pair = glAssetAccountPair(replacement.category);
  return {
    accountCode: pair.assetCode,
    accountName: pair.assetName,
    debitCents: replacement.costCents,
    creditCents: 0n,
    memo: `Record replacement property ${replacement.name}`,
  };
}

function accumDebit(accum: ExchangeAccumAccount, amount: bigint, name: string): ExchangeJournalLine {
  return {
    accountCode: accum.accountCode,
    accountName: accum.accountName,
    debitCents: amount,
    creditCents: 0n,
    memo: `Clear accumulated depreciation for ${name}`,
  };
}

function costCredit(asset: AssetRecord, costCents: bigint): ExchangeJournalLine {
  const pair = glAssetAccountPair(asset.category);
  return {
    accountCode: pair.assetCode,
    accountName: pair.assetName,
    debitCents: 0n,
    creditCents: costCents,
    memo: `Remove cost basis of ${asset.name} in like-kind exchange`,
  };
}

function plugDifference(lines: ExchangeJournalLine[], name: string): void {
  const totalDr = sumSide(lines, 'debit');
  const totalCr = sumSide(lines, 'credit');
  if (totalDr === totalCr) return;
  if (totalDr < totalCr) {
    lines.push({
      accountCode: '1010',
      accountName: 'Cash - Operating',
      debitCents: totalCr - totalDr,
      creditCents: 0n,
      memo: `Boot received in like-kind exchange of ${name}`,
    });
    return;
  }
  lines.push({
    accountCode: '1010',
    accountName: 'Cash - Operating',
    debitCents: 0n,
    creditCents: totalDr - totalCr,
    memo: `Boot paid in like-kind exchange of ${name}`,
  });
}

function sumSide(lines: readonly ExchangeJournalLine[], side: 'debit' | 'credit'): bigint {
  return lines.reduce((acc, line) => acc + (side === 'debit' ? line.debitCents : line.creditCents), 0n);
}

function toEntry(asset: AssetRecord, lines: readonly ExchangeJournalLine[]): ExchangeJournalEntry {
  const totalDr = sumSide(lines, 'debit');
  const totalCr = sumSide(lines, 'credit');
  const date = asset.disposal?.disposedDate ?? '';
  const key = sha256Hex(`1031|${asset.id}|${date}|${totalDr.toString()}`);
  return {
    idempotencyKey: `sfa-1031-${key.slice(0, 16)}`,
    date,
    reference: `SFA-1031-${asset.id}`,
    memo: `Like-kind exchange of ${asset.name}`,
    lines,
    totalDebitsCents: totalDr,
    totalCreditsCents: totalCr,
  };
}
