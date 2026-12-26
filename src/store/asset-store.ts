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
import { assertDisposalOnOrAfterPlacedInService, assertSupportedMacrsClass } from '../engine/asset-validation.ts';
import { computeExchange1031, type Exchange1031Input } from '../engine/disposals.ts';
import type { AssetRecord, DisposalEvent, Exchange1031Result } from '../engine/types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { deserializeAsset, serializeAsset, type SerializedAsset } from './asset-codec.ts';

/** Seat roles matching sovereign.module.v1 ContextSeatRole. */
export type SeatRole =
  | 'owner'
  | 'partner'
  | 'manager'
  | 'preparer'
  | 'reviewer'
  | 'bookkeeper'
  | 'read-only';

interface PersistedLedger {
  readonly schemaVersion: '1.0.0';
  readonly moduleContractTag: 'sovereign.fixed-assets.v1';
  readonly updatedAt: string;
  readonly assets: readonly SerializedAsset[];
}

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

  /** Load all fixed-asset records from disk. */
  listAssets(): readonly AssetRecord[] {
    if (!existsSync(this.ledgerPath)) return [];
    const raw = readRegularFileSafe(this.ledgerPath);
    const parsed = parseSafeJson(raw) as Partial<PersistedLedger>;
    if (!Array.isArray(parsed.assets)) fail('STORAGE_CORRUPT', 'Fixed-assets ledger is missing assets array');
    return parsed.assets.map(deserializeAsset);
  }

  /** Fetch a single asset by ID, or null if not found. */
  getAsset(id: string): AssetRecord | null {
    return this.listAssets().find((a) => a.id === id) ?? null;
  }

  /** Add a new fixed asset (enforcing unique ID, valid dates, and RBAC). */
  addAsset(asset: AssetRecord, role: SeatRole = 'owner'): AssetRecord {
    assertWriteAllowed(role);
    validateAssetInput(asset);
    const current = this.listAssets();
    if (current.some((a) => a.id === asset.id)) fail('DUPLICATE_ASSET', `Asset ID already exists: "${asset.id}"`);
    this.saveAssets([...current, asset]);
    return asset;
  }

  /** Import multiple assets atomically (fails closed on duplicate IDs). */
  importAssets(incoming: readonly AssetRecord[], role: SeatRole = 'owner'): number {
    assertWriteAllowed(role);
    const current = this.listAssets();
    const seen = new Set(current.map((a) => a.id));
    for (const a of incoming) {
      validateAssetInput(a);
      if (seen.has(a.id)) fail('DUPLICATE_ASSET', `Duplicate asset ID in import: "${a.id}"`);
      seen.add(a.id);
    }
    this.saveAssets([...current, ...incoming]);
    return incoming.length;
  }

  /** Record a full or partial disposal on an existing asset. */
  recordDisposal(assetId: string, disposal: DisposalEvent, role: SeatRole = 'owner'): AssetRecord {
    assertWriteAllowed(role);
    parseIsoDate(disposal.disposedDate);
    assertNonNegativeCents(disposal.proceedsCents, 'proceeds');
    assertNonNegativeCents(disposal.sellingExpensesCents, 'selling expenses');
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
    const payload: PersistedLedger = {
      schemaVersion: '1.0.0',
      moduleContractTag: 'sovereign.fixed-assets.v1',
      updatedAt: new Date().toISOString(),
      assets: assets.map(serializeAsset),
    };
    const json = JSON.stringify(payload, null, 2) + '\n';
    writeFileAtomic(this.ledgerPath, json);
    writeFileAtomic(this.checksumPath, sha256Hex(json) + '\n');
  }
}

function assertWriteAllowed(role: SeatRole): void {
  if (role === 'read-only') fail('RBAC_DENIED', 'Read-only seats cannot modify the fixed-assets register');
}

function validateAssetInput(asset: AssetRecord): void {
  if (asset.id.trim().length === 0 || asset.name.trim().length === 0) {
    fail('INVALID_INPUT', 'Asset id and name are required');
  }
  parseIsoDate(asset.placedInServiceDate);
  if (asset.acquisitionDate !== undefined) parseIsoDate(asset.acquisitionDate);
  assertSupportedMacrsClass(asset.propertyClass, asset.id);
  assertNonNegativeCents(asset.costCents, 'cost');
  assertNonNegativeCents(asset.sec179RequestedCents, 'sec179Requested');
  assertNonNegativeCents(asset.gaap.salvageValueCents, 'salvageValue');
  if (asset.businessUseBps < 0n || asset.businessUseBps > BPS_ONE_HUNDRED) {
    fail('INVALID_RATE', 'businessUseBps must be between 0 and 10000');
  }
}
