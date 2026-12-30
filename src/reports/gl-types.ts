/**
 * Shared general-ledger journal types for fixed-asset exports.
 */
import type { BookType } from '../engine/types.ts';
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
