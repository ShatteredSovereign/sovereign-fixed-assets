/**
 * Serialize and deserialize year-scoped client books and Form 4562 snapshots.
 */
import { canonicalSha256, toCanonicalValue } from '../core/fs-atomic.ts';
import type { Form4562Workpaper } from '../reports/form-4562.ts';
import type { AssetRecord } from '../engine/types.ts';
import { deserializeAsset, serializeAsset } from './asset-codec.ts';
import type { SerializedClientAssetBook, SerializedForm4562Schedule } from './ledger-schema.ts';

/** Options controlling whether untagged legacy assets may enter a client book. */
export interface ClientScopeOptions {
  readonly includeUntaggedLegacy?: boolean;
}

/**
 * True only when the asset belongs to `clientId`.
 * A different `clientId` is never included. Untagged legacy assets require an explicit opt-in.
 */
export function assetBelongsToClient(
  asset: AssetRecord,
  clientId: string,
  options: ClientScopeOptions = {},
): boolean {
  if (asset.clientId === clientId) return true;
  if (asset.clientId !== undefined) return false;
  return options.includeUntaggedLegacy === true;
}

/** Keep only assets that belong to `clientId` under fail-closed default scoping. */
export function filterAssetsForClient(
  assets: readonly AssetRecord[],
  clientId: string,
  options: ClientScopeOptions = {},
): AssetRecord[] {
  return assets.filter((asset) => assetBelongsToClient(asset, clientId, options));
}

/** Runtime year-scoped client asset book. */
export interface ClientAssetBook {
  readonly bookId: string;
  readonly clientId: string;
  readonly engagementId?: string;
  readonly taxYear: number;
  readonly assets: readonly AssetRecord[];
  readonly priorSec179CarryforwardCents: bigint;
  readonly line13CarryforwardOutCents: bigint;
  readonly contentHash: string;
  readonly frozen: true;
}

/** Runtime Form 4562 schedule stored with a client year. */
export interface ClientForm4562Schedule {
  readonly clientId: string;
  readonly engagementId?: string;
  readonly taxYear: number;
  readonly contentHash: string;
  readonly workpaper: Form4562Workpaper;
}

/** Serialize a runtime client asset book for ledger persistence. */
export function serializeClientBook(book: ClientAssetBook): SerializedClientAssetBook {
  return {
    bookId: book.bookId,
    clientId: book.clientId,
    taxYear: book.taxYear,
    assets: book.assets.map(serializeAsset),
    priorSec179CarryforwardCents: book.priorSec179CarryforwardCents.toString(),
    line13CarryforwardOutCents: book.line13CarryforwardOutCents.toString(),
    contentHash: book.contentHash,
    frozen: true,
    ...(book.engagementId !== undefined ? { engagementId: book.engagementId } : {}),
  };
}

/** Deserialize a stored client asset book. */
export function deserializeClientBook(s: SerializedClientAssetBook): ClientAssetBook {
  return {
    bookId: s.bookId,
    clientId: s.clientId,
    taxYear: s.taxYear,
    assets: s.assets.map(deserializeAsset),
    priorSec179CarryforwardCents: BigInt(s.priorSec179CarryforwardCents),
    line13CarryforwardOutCents: BigInt(s.line13CarryforwardOutCents),
    contentHash: s.contentHash,
    frozen: true,
    ...(s.engagementId !== undefined ? { engagementId: s.engagementId } : {}),
  };
}

/** Serialize a Form 4562 workpaper snapshot with a canonical content hash. */
export function serializeForm4562Schedule(
  book: ClientAssetBook,
  form: Form4562Workpaper,
): SerializedForm4562Schedule {
  const workpaper = toCanonicalValue(form);
  return {
    clientId: book.clientId,
    taxYear: book.taxYear,
    contentHash: canonicalSha256(workpaper),
    workpaper,
    ...(book.engagementId !== undefined ? { engagementId: book.engagementId } : {}),
  };
}

/** Deserialize a stored Form 4562 schedule snapshot. */
export function deserializeForm4562Schedule(s: SerializedForm4562Schedule): ClientForm4562Schedule {
  return {
    clientId: s.clientId,
    taxYear: s.taxYear,
    contentHash: s.contentHash,
    workpaper: s.workpaper as Form4562Workpaper,
    ...(s.engagementId !== undefined ? { engagementId: s.engagementId } : {}),
  };
}
