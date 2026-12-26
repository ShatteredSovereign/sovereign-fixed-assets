/**
 * Additive fixed-assets ledger schema (1.0.0 -> 1.1.0).
 * Migration is non-destructive: existing asset records are preserved verbatim.
 */
import { fail } from '../core/errors.ts';
import type { SerializedAsset } from './asset-codec.ts';

export const LEDGER_SCHEMA_V1 = '1.0.0' as const;
export const LEDGER_SCHEMA_V11 = '1.1.0' as const;
export const MODULE_CONTRACT_TAG = 'sovereign.fixed-assets.v1' as const;

/** Serialized year-scoped client asset book stored on the ledger. */
export interface SerializedClientAssetBook {
  readonly bookId: string;
  readonly clientId: string;
  readonly engagementId?: string;
  readonly taxYear: number;
  readonly assets: readonly SerializedAsset[];
  readonly priorSec179CarryforwardCents: string;
  readonly line13CarryforwardOutCents: string;
  readonly contentHash: string;
  readonly frozen: true;
}

/** Serialized Form 4562 schedule snapshot stored with a client year. */
export interface SerializedForm4562Schedule {
  readonly clientId: string;
  readonly engagementId?: string;
  readonly taxYear: number;
  readonly contentHash: string;
  readonly workpaper: unknown;
}

/** Serialized year-over-year rollover link. */
export interface SerializedRolloverLink {
  readonly linkId: string;
  readonly clientId: string;
  readonly sourceTaxYear: number;
  readonly targetTaxYear: number;
  readonly sourceBookId: string;
  readonly targetBookId: string;
  readonly carriedAssetIds: readonly string[];
  readonly excludedAssetIds: readonly string[];
  readonly contentHash: string;
}

/** On-disk ledger document after additive migration. */
export interface LedgerDocument {
  readonly schemaVersion: typeof LEDGER_SCHEMA_V1 | typeof LEDGER_SCHEMA_V11;
  readonly moduleContractTag: typeof MODULE_CONTRACT_TAG;
  readonly updatedAt: string;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly assets: readonly SerializedAsset[];
  readonly clientBooks: readonly SerializedClientAssetBook[];
  readonly rolloverLinks: readonly SerializedRolloverLink[];
  readonly form4562Schedules: readonly SerializedForm4562Schedule[];
}

/** Migrate a parsed ledger payload to the current in-memory document. */
export function migrateLedgerDocument(parsed: unknown): LedgerDocument {
  if (parsed === null || typeof parsed !== 'object') {
    fail('STORAGE_CORRUPT', 'Fixed-assets ledger is missing assets array');
  }
  const raw = parsed as Record<string, unknown>;
  if (!Array.isArray(raw.assets)) fail('STORAGE_CORRUPT', 'Fixed-assets ledger is missing assets array');
  const schema = readSchemaVersion(raw.schemaVersion);
  return {
    schemaVersion: schema === LEDGER_SCHEMA_V1 ? LEDGER_SCHEMA_V11 : schema,
    moduleContractTag: MODULE_CONTRACT_TAG,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    assets: raw.assets as SerializedAsset[],
    clientBooks: asArray(raw.clientBooks),
    rolloverLinks: asArray(raw.rolloverLinks),
    form4562Schedules: asArray(raw.form4562Schedules),
    ...optionalClientMeta(raw),
  };
}

/** Persistable 1.1.0 ledger payload (always writes the additive schema). */
export function toPersistedLedger(doc: LedgerDocument, updatedAt: string): LedgerDocument {
  return {
    ...doc,
    schemaVersion: LEDGER_SCHEMA_V11,
    moduleContractTag: MODULE_CONTRACT_TAG,
    updatedAt,
  };
}

function readSchemaVersion(value: unknown): typeof LEDGER_SCHEMA_V1 | typeof LEDGER_SCHEMA_V11 {
  if (value === undefined || value === LEDGER_SCHEMA_V1) return LEDGER_SCHEMA_V1;
  if (value === LEDGER_SCHEMA_V11) return LEDGER_SCHEMA_V11;
  fail('STORAGE_CORRUPT', `Unsupported fixed-assets ledger schemaVersion: ${formatSchemaVersion(value)}`);
}

function formatSchemaVersion(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return 'invalid';
}

function asArray(value: unknown): readonly never[] {
  return Array.isArray(value) ? value as never[] : [];
}

function optionalClientMeta(raw: Record<string, unknown>): Pick<LedgerDocument, 'clientId' | 'engagementId'> {
  return {
    ...(typeof raw.clientId === 'string' ? { clientId: raw.clientId } : {}),
    ...(typeof raw.engagementId === 'string' ? { engagementId: raw.engagementId } : {}),
  };
}
