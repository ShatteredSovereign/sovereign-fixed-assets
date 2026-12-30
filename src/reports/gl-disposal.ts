/**
 * GL journal entry for a taxable disposal of a fixed asset.
 */
import { sha256Hex } from '../core/fs-atomic.ts';
import { calculateDisposal } from '../engine/disposals.ts';
import type { AssetRecord } from '../engine/types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { glAssetAccountPair } from './gl-category-accounts.ts';
import type { GlAccountRef, GlJournalEntry, GlJournalLine } from './gl-types.ts';

/** Build a balanced disposal entry that clears cost and accumulated depreciation. */
export function buildDisposalEntry(
  assets: readonly AssetRecord[],
  asset: AssetRecord,
  regime: TaxRegime,
  accum: GlAccountRef,
): GlJournalEntry {
  const calc = calculateDisposal(assets, asset.id, regime);
  const lines: GlJournalLine[] = [];
  appendProceeds(lines, calc.netProceedsCents, asset.name);
  appendAccumClear(lines, accum, calc.allocatedAccumulatedDeprCents, asset.name);
  lines.push(costRemovalLine(asset, calc.allocatedCostCents));
  appendGainLossLine(lines, calc.realizedGainLossCents, asset.name);
  return disposalEntry(asset, calc.disposedDate, lines);
}

function appendProceeds(lines: GlJournalLine[], proceeds: bigint, name: string): void {
  if (proceeds <= 0n) return;
  lines.push({
    accountCode: '1010',
    accountName: 'Cash - Operating',
    debitCents: proceeds,
    creditCents: 0n,
    memo: `Proceeds from disposal of ${name}`,
  });
}

function appendAccumClear(lines: GlJournalLine[], accum: GlAccountRef, amount: bigint, name: string): void {
  if (amount <= 0n) return;
  lines.push({
    accountCode: accum.accountCode,
    accountName: accum.accountName,
    debitCents: amount,
    creditCents: 0n,
    memo: `Clear accumulated depreciation for ${name}`,
  });
}

function costRemovalLine(asset: AssetRecord, costCents: bigint): GlJournalLine {
  const pair = glAssetAccountPair(asset.category);
  return {
    accountCode: pair.assetCode,
    accountName: pair.assetName,
    debitCents: 0n,
    creditCents: costCents,
    memo: `Remove cost basis of ${asset.name}`,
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
    return;
  }
  if (gainLoss >= 0n) return;
  lines.push({
    accountCode: '7200',
    accountName: 'Loss on Disposal of Fixed Assets',
    debitCents: -gainLoss,
    creditCents: 0n,
    memo: `Loss on disposal of ${name}`,
  });
}

function disposalEntry(asset: AssetRecord, date: string, lines: readonly GlJournalLine[]): GlJournalEntry {
  const totalDr = lines.reduce((acc, l) => acc + l.debitCents, 0n);
  const totalCr = lines.reduce((acc, l) => acc + l.creditCents, 0n);
  const key = sha256Hex(`disp|${asset.id}|${date}|${totalDr.toString()}`);
  return {
    idempotencyKey: `sfa-disp-${key.slice(0, 16)}`,
    date,
    reference: `SFA-DISP-${asset.id}`,
    memo: `Disposal of ${asset.name}`,
    lines,
    totalDebitsCents: totalDr,
    totalCreditsCents: totalCr,
  };
}
