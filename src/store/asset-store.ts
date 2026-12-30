/**
 * Non-destructive persistent Fixed Assets store (<dataDir>/fixed-assets/assets.json).
 * Enforces atomic writes (FM-006), SHA-256 checksum verification (FM-025),
 * path containment (FM-008), symlink rejection (FM-031), and RBAC write guards.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import {
  parseSafeJson,
  readRegularFileSafe,
  resolveContainedPath,
  sha256Hex,
  writeFileAtomic,
} from '../core/fs-atomic.ts';
import { assertNonNegativeCents, BPS_ONE_HUNDRED } from '../core/money.ts';
import {
  assertAcquisitionOnOrBeforePlacedInService,
  assertDisposalOnOrAfterPlacedInService,
  assertListedPropertyType,
  assertSupportedMacrsClass,
  classifyShortTermRentalAsset,
  resolvedAcquisitionDate,
} from '../engine/asset-validation.ts';
import { computeExchange1031, type Exchange1031Input } from '../engine/disposals.ts';
import type { AssetRecord, DisposalEvent, Exchange1031Result } from '../engine/types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { deserializeAsset, serializeAsset } from './asset-codec.ts';
import {
  migrateLedgerDocument,
  toPersistedLedger,
  type LedgerDocument,
} from './ledger-schema.ts';

/** Seat roles matching sovereign.module.v1 ContextSeatRole. */
export type SeatRole =
  | 'owner'
  | 'partner'
  | 'manager'
  | 'preparer'
  | 'reviewer'
  | 'bookkeeper'
  | 'read-only';

const LEDGER_FILENAME = 'assets.json';
const CHECKSUM_FILENAME = 'checksum.sha256';

/** Persistent fixed-assets repository scoped to a user-chosen or company data folder. */
export class FixedAssetsStore {
  readonly moduleDir: string;
  private readonly ledgerPath: string;
  private readonly checksumPath: string;

  constructor(baseDataDir: string) {
    this.moduleDir = join(baseDataDir, 'fixed-assets');
    mkdirSync(this.moduleDir, { recursive: true });
    this.ledgerPath = resolveContainedPath(this.moduleDir, LEDGER_FILENAME);
    this.checksumPath = resolveContainedPath(this.moduleDir, CHECKSUM_FILENAME);
  }

  /** Initialize an empty ledger if none exists yet (non-destructive). */
  init(): void {
    if (!existsSync(this.ledgerPath)) this.saveAssets([]);
  }

  /** Verify SHA-256 checksum manifest against assets.json (FM-025). */
  verifyIntegrity(): { readonly ok: boolean; readonly expected: string | null; readonly actual: string | null } {
    if (!existsSync(this.ledgerPath)) return { ok: true, expected: null, actual: null };
    const raw = readRegularFileSafe(this.ledgerPath);
    const actual = sha256Hex(raw);
    if (!existsSync(this.checksumPath)) return { ok: false, expected: null, actual };
    const expected = readRegularFileSafe(this.checksumPath).trim();
    return { ok: expected === actual, expected, actual };
  }

  /** Load the migrated ledger document (empty when the file does not exist). */
  loadLedger(): LedgerDocument {
    if (!existsSync(this.ledgerPath)) {
      return migrateLedgerDocument({ schemaVersion: '1.0.0', assets: [], updatedAt: new Date().toISOString() });
    }
    return migrateLedgerDocument(parseSafeJson(readRegularFileSafe(this.ledgerPath)));
  }

  /** Load all fixed-asset records from disk. */
  listAssets(): readonly AssetRecord[] {
    return this.loadLedger().assets.map(deserializeAsset);
  }

  /** Persist a full migrated ledger document (RBAC enforced by callers). */
  saveLedger(doc: LedgerDocument, role: SeatRole = 'owner'): void {
    assertWriteAllowed(role);
    this.writeLedger(doc);
  }

  /** Fetch a single asset by ID, or null if not found. */
  getAsset(id: string): AssetRecord | null {
    return this.listAssets().find((a) => a.id === id) ?? null;
  }

  /** Add a new fixed asset (enforcing unique ID, valid dates, and RBAC). */
  addAsset(asset: AssetRecord, role: SeatRole = 'owner'): AssetRecord {
    assertWriteAllowed(role);
    const normalized = classifyShortTermRentalAsset(asset);
    validateAssetInput(normalized);
    const current = this.listAssets();
    if (current.some((a) => a.id === normalized.id)) fail('DUPLICATE_ASSET', `Asset ID already exists: "${normalized.id}"`);
    this.saveAssets([...current, normalized]);
    return normalized;
  }

  /** Import multiple assets atomically (fails closed on duplicate IDs). */
  importAssets(incoming: readonly AssetRecord[], role: SeatRole = 'owner'): number {
    assertWriteAllowed(role);
    const current = this.listAssets();
    const seen = new Set(current.map((a) => a.id));
    const normalizedIncoming: AssetRecord[] = [];
    for (const a of incoming) {
      const normalized = classifyShortTermRentalAsset(a);
      validateAssetInput(normalized);
      if (seen.has(normalized.id)) fail('DUPLICATE_ASSET', `Duplicate asset ID in import: "${normalized.id}"`);
      seen.add(normalized.id);
      normalizedIncoming.push(normalized);
    }
    this.saveAssets([...current, ...normalizedIncoming]);
    return normalizedIncoming.length;
  }

  /** Replace an existing asset, keeping its ID. Disposal history is preserved unless the caller supplies a new event. */
  updateAsset(assetId: string, next: AssetRecord, role: SeatRole = 'owner'): AssetRecord {
    assertWriteAllowed(role);
    if (next.id !== assetId) fail('INVALID_INPUT', 'Asset ID cannot be changed');
    const current = this.listAssets();
    const idx = current.findIndex((a) => a.id === assetId);
    const existing = idx >= 0 ? current[idx] : undefined;
    if (existing === undefined) fail('ASSET_NOT_FOUND', `Asset not found: "${assetId}"`);
    const merged = mergeUpdatedAsset(existing, next);
    const normalized = classifyShortTermRentalAsset(merged);
    validateAssetInput(normalized);
    const copy = [...current];
    copy[idx] = normalized;
    this.saveAssets(copy);
    return normalized;
  }

  /** Remove an asset from the register. */
  removeAsset(assetId: string, role: SeatRole = 'owner'): void {
    assertWriteAllowed(role);
    const current = this.listAssets();
    if (!current.some((a) => a.id === assetId)) fail('ASSET_NOT_FOUND', `Asset not found: "${assetId}"`);
    this.saveAssets(current.filter((a) => a.id !== assetId));
  }

  /** Record a full or partial disposal on an existing asset. */
  recordDisposal(assetId: string, disposal: DisposalEvent, role: SeatRole = 'owner'): AssetRecord {
    assertWriteAllowed(role);
    parseIsoDate(disposal.disposedDate);
    assertNonNegativeCents(disposal.proceedsCents, 'proceeds');
    assertNonNegativeCents(disposal.sellingExpensesCents, 'selling expenses');
    if (disposal.disposedPortionBps <= 0n || disposal.disposedPortionBps > BPS_ONE_HUNDRED) {
      fail('INVALID_RATE', 'Disposed portion must be greater than 0% and at most 100%');
    }
    const current = this.listAssets();
    const idx = current.findIndex((a) => a.id === assetId);
    const target = idx >= 0 ? current[idx] : undefined;
    if (target === undefined) fail('ASSET_NOT_FOUND', `Asset not found: "${assetId}"`);
    if (target.disposal !== undefined) fail('ALREADY_DISPOSED', `Asset "${assetId}" is already disposed`);
    assertDisposalOnOrAfterPlacedInService(disposal.disposedDate, target.placedInServiceDate, assetId);
    const updated: AssetRecord = { ...target, disposal };
    const next = [...current];
    next[idx] = updated;
    this.saveAssets(next);
    return updated;
  }

  /** Execute an IRC §1031 like-kind exchange, marking relinquished asset and adding replacement. */
  recordExchange1031(
    input: Exchange1031Input,
    regime: TaxRegime = 'obbba',
    role: SeatRole = 'owner',
  ): { readonly summary: Exchange1031Result; readonly replacementAsset: AssetRecord } {
    assertWriteAllowed(role);
    const current = this.listAssets();
    if (current.some((a) => a.id === input.replacementAssetId)) {
      fail('DUPLICATE_ASSET', `Replacement asset ID already exists: "${input.replacementAssetId}"`);
    }
    const { summary, replacementAsset } = computeExchange1031(current, input, regime);
    const updated = current.map((a) =>
      a.id === input.relinquishedAssetId
        ? {
            ...a,
            disposal: {
              disposedDate: input.exchangeDate,
              proceedsCents: input.fairMarketValueReceivedCents + input.bootReceivedCents,
              sellingExpensesCents: 0n,
              disposedPortionBps: BPS_ONE_HUNDRED,
              reason: 'exchange-1031' as const,
              notes: `§1031 exchange into ${input.replacementAssetId}`,
            },
          }
        : a,
    );
    this.saveAssets([...updated, replacementAsset]);
    return { summary, replacementAsset };
  }

  private saveAssets(assets: readonly AssetRecord[]): void {
    const current = existsSync(this.ledgerPath) ? this.loadLedger() : migrateLedgerDocument({ assets: [] });
    this.writeLedger({ ...current, assets: assets.map(serializeAsset) });
  }

  private writeLedger(doc: LedgerDocument): void {
    const payload = toPersistedLedger(doc, new Date().toISOString());
    const json = JSON.stringify(payload, null, 2) + '\n';
    writeFileAtomic(this.ledgerPath, json);
    writeFileAtomic(this.checksumPath, sha256Hex(json) + '\n');
  }
}

function mergeUpdatedAsset(existing: AssetRecord, next: AssetRecord): AssetRecord {
  return {
    ...keepExistingMeta(existing, next),
    ...next,
    id: existing.id,
  };
}

function keepExistingMeta(existing: AssetRecord, next: AssetRecord): Partial<AssetRecord> {
  const kept: Partial<AssetRecord> = {};
  assignIfMissing(kept, 'disposal', next.disposal, existing.disposal);
  assignIfMissing(kept, 'exchange1031SourceId', next.exchange1031SourceId, existing.exchange1031SourceId);
  assignIfMissing(kept, 'lineageId', next.lineageId, existing.lineageId);
  assignIfMissing(kept, 'clientId', next.clientId, existing.clientId);
  assignIfMissing(kept, 'engagementId', next.engagementId, existing.engagementId);
  return kept;
}

function assignIfMissing<K extends keyof AssetRecord>(
  target: Partial<AssetRecord>,
  key: K,
  nextValue: AssetRecord[K] | undefined,
  existingValue: AssetRecord[K] | undefined,
): void {
  if (nextValue !== undefined || existingValue === undefined) return;
  target[key] = existingValue;
}

function assertWriteAllowed(role: SeatRole): void {
  if (role === 'read-only') fail('RBAC_DENIED', 'Read-only seats cannot modify the fixed-assets register');
}

function validateAssetInput(asset: AssetRecord): void {
  if (asset.id.trim().length === 0 || asset.name.trim().length === 0) {
    fail('INVALID_INPUT', 'Asset id and name are required');
  }
  parseIsoDate(asset.placedInServiceDate);
  const acquired = resolvedAcquisitionDate(asset);
  assertAcquisitionOnOrBeforePlacedInService(acquired, asset.placedInServiceDate, asset.id);
  assertSupportedMacrsClass(asset.propertyClass, asset.id);
  assertListedPropertyType(asset.listedProperty, asset.id);
  assertNonNegativeCents(asset.costCents, 'cost');
  assertNonNegativeCents(asset.sec179RequestedCents, 'sec179Requested');
  assertNonNegativeCents(asset.gaap.salvageValueCents, 'salvageValue');
  if (asset.businessUseBps < 0n || asset.businessUseBps > BPS_ONE_HUNDRED) {
    fail('INVALID_RATE', 'businessUseBps must be between 0 and 10000');
  }
}
