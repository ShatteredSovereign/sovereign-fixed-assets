/**
 * Idempotent year-over-year client asset-book rollover.
 * Prior-year books remain frozen; a second run returns the existing target book.
 */
import { canonicalSha256 } from '../core/fs-atomic.ts';
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetRecord } from '../engine/types.ts';
import type { FixedAssetsStore, SeatRole } from './asset-store.ts';
import { clientBookId, getClientAssetBook, persistRolledClientYear, type ClientAssetBook } from './client-books.ts';
import { filterAssetsForClient } from './client-book-codec.ts';
import type { SerializedRolloverLink } from './ledger-schema.ts';

const FULL_DISPOSAL_BPS = 10_000n;

/** Inputs for rolling a client book from one tax year to a later year. */
export interface RolloverClientYearInput {
  readonly clientId: string;
  readonly sourceTaxYear: number;
  readonly targetTaxYear?: number;
  readonly engagementId?: string;
  readonly regime?: 'obbba' | 'tcja';
  readonly role?: SeatRole;
}

/** Summary of assets carried forward versus excluded as fully disposed. */
export interface RolloverSummary {
  readonly carriedAssetIds: readonly string[];
  readonly excludedAssetIds: readonly string[];
  readonly carriedCount: number;
  readonly excludedCount: number;
}

/** Result of an idempotent client-year rollover. */
export interface RolloverClientYearResult {
  readonly sourceBook: ClientAssetBook;
  readonly targetBook: ClientAssetBook;
  readonly summary: RolloverSummary;
  readonly linkId: string;
  readonly idempotentReplay: boolean;
}

/** Roll active assets from `sourceTaxYear` into `targetTaxYear` (default source + 1). */
export function rolloverClientYear(
  store: FixedAssetsStore,
  input: RolloverClientYearInput,
): RolloverClientYearResult {
  const targetTaxYear = input.targetTaxYear ?? input.sourceTaxYear + 1;
  assertRolloverYears(input.sourceTaxYear, targetTaxYear);
  const sourceBook = requireSourceBook(store, input.clientId, input.sourceTaxYear);
  const existing = findExistingRollover(store, input.clientId, input.sourceTaxYear, targetTaxYear);
  if (existing !== null) return existing;
  return persistRollover(store, input, sourceBook, targetTaxYear);
}

/** Alias matching the asset-book rollover entry point. */
export const rolloverAssetBook = rolloverClientYear;

function persistRollover(
  store: FixedAssetsStore,
  input: RolloverClientYearInput,
  sourceBook: ClientAssetBook,
  targetTaxYear: number,
): RolloverClientYearResult {
  if (getClientAssetBook(store, input.clientId, targetTaxYear) !== null) {
    fail('CLIENT_BOOK_IMMUTABLE', `Target year ${targetTaxYear} already has an immutable client book`);
  }
  const classified = classifySourceAssets(sourceBook, input.clientId);
  const carried = carryForwardAssets(sourceBook, classified.carried, input);
  const targetBook = buildTargetBook(input, sourceBook, carried, targetTaxYear);
  const summary = toSummary(classified);
  const link = buildLink(input.clientId, sourceBook, targetBook, summary);
  writeRollover(store, targetBook, link, input);
  return { sourceBook, targetBook, summary, linkId: link.linkId, idempotentReplay: false };
}

function findExistingRollover(
  store: FixedAssetsStore,
  clientId: string,
  sourceTaxYear: number,
  targetTaxYear: number,
): RolloverClientYearResult | null {
  const link = store.loadLedger().rolloverLinks.find((l) =>
    l.clientId === clientId && l.sourceTaxYear === sourceTaxYear && l.targetTaxYear === targetTaxYear);
  if (link === undefined) return null;
  const sourceBook = requireSourceBook(store, clientId, sourceTaxYear);
  const targetBook = getClientAssetBook(store, clientId, targetTaxYear);
  if (targetBook === null) fail('STORAGE_CORRUPT', `Rollover link "${link.linkId}" is missing its target book`);
  return {
    sourceBook,
    targetBook,
    summary: {
      carriedAssetIds: link.carriedAssetIds,
      excludedAssetIds: link.excludedAssetIds,
      carriedCount: link.carriedAssetIds.length,
      excludedCount: link.excludedAssetIds.length,
    },
    linkId: link.linkId,
    idempotentReplay: true,
  };
}

function classifySourceAssets(sourceBook: ClientAssetBook, clientId: string): {
  readonly carried: readonly AssetRecord[];
  readonly excluded: readonly AssetRecord[];
} {
  const carried: AssetRecord[] = [];
  const excluded: AssetRecord[] = [];
  for (const asset of filterAssetsForClient(sourceBook.assets, clientId)) {
    if (isFullyDisposedInYear(asset, sourceBook.taxYear)) excluded.push(asset);
    else carried.push(asset);
  }
  return { carried, excluded };
}

function carryForwardAssets(
  sourceBook: ClientAssetBook,
  assets: readonly AssetRecord[],
  input: RolloverClientYearInput,
): AssetRecord[] {
  const run = runPortfolioDepreciation(filterAssetsForClient(sourceBook.assets, input.clientId), {
    taxYear: sourceBook.taxYear,
    book: 'federal-tax',
    regime: input.regime ?? 'obbba',
    priorSec179CarryforwardCents: sourceBook.priorSec179CarryforwardCents,
  });
  const endingById = new Map(run.rows.map((r) => [r.assetId, r.endingAccumulatedCents]));
  return assets.map((asset) => carryOneAsset(asset, endingById, input, sourceBook));
}

function carryOneAsset(
  asset: AssetRecord,
  endingById: ReadonlyMap<string, bigint>,
  input: RolloverClientYearInput,
  sourceBook: ClientAssetBook,
): AssetRecord {
  const ending = endingById.get(asset.id) ?? asset.priorAccumulatedCents ?? 0n;
  const engagementId = input.engagementId ?? sourceBook.engagementId ?? asset.engagementId;
  return {
    ...asset,
    lineageId: asset.lineageId ?? asset.id,
    priorAccumulatedCents: ending,
    clientId: input.clientId,
    priorBusinessUseBps: asset.businessUseBps,
    ...(engagementId !== undefined ? { engagementId } : {}),
    ...(asset.conventionOverride !== undefined ? { conventionOverride: asset.conventionOverride } : {}),
  };
}

function buildTargetBook(
  input: RolloverClientYearInput,
  sourceBook: ClientAssetBook,
  assets: readonly AssetRecord[],
  targetTaxYear: number,
): ClientAssetBook {
  const prior = sourceBook.line13CarryforwardOutCents;
  const run = runPortfolioDepreciation(assets, {
    taxYear: targetTaxYear,
    book: 'federal-tax',
    regime: input.regime ?? 'obbba',
    priorSec179CarryforwardCents: prior,
  });
  const draft = {
    bookId: clientBookId(input.clientId, targetTaxYear),
    clientId: input.clientId,
    taxYear: targetTaxYear,
    assets,
    priorSec179CarryforwardCents: prior,
    line13CarryforwardOutCents: run.sec179CarryforwardOutCents,
    frozen: true as const,
    ...(input.engagementId !== undefined || sourceBook.engagementId !== undefined
      ? { engagementId: input.engagementId ?? sourceBook.engagementId }
      : {}),
  };
  return { ...draft, contentHash: canonicalSha256(draft) };
}

function writeRollover(
  store: FixedAssetsStore,
  targetBook: ClientAssetBook,
  link: SerializedRolloverLink,
  input: RolloverClientYearInput,
): void {
  persistRolledClientYear(store, {
    book: targetBook,
    link,
    role: input.role ?? 'owner',
    regime: input.regime ?? 'obbba',
  });
}

function buildLink(
  clientId: string,
  sourceBook: ClientAssetBook,
  targetBook: ClientAssetBook,
  summary: RolloverSummary,
): SerializedRolloverLink {
  const draft = {
    linkId: `${clientId}:${sourceBook.taxYear}->${targetBook.taxYear}`,
    clientId,
    sourceTaxYear: sourceBook.taxYear,
    targetTaxYear: targetBook.taxYear,
    sourceBookId: sourceBook.bookId,
    targetBookId: targetBook.bookId,
    carriedAssetIds: summary.carriedAssetIds,
    excludedAssetIds: summary.excludedAssetIds,
  };
  return { ...draft, contentHash: canonicalSha256(draft) };
}

function toSummary(classified: {
  readonly carried: readonly AssetRecord[];
  readonly excluded: readonly AssetRecord[];
}): RolloverSummary {
  const carriedAssetIds = classified.carried.map((a) => a.id);
  const excludedAssetIds = classified.excluded.map((a) => a.id);
  return {
    carriedAssetIds,
    excludedAssetIds,
    carriedCount: carriedAssetIds.length,
    excludedCount: excludedAssetIds.length,
  };
}

function isFullyDisposedInYear(asset: AssetRecord, taxYear: number): boolean {
  if (asset.disposal === undefined) return false;
  if (asset.disposal.disposedPortionBps < FULL_DISPOSAL_BPS) return false;
  return parseIsoDate(asset.disposal.disposedDate).year === taxYear;
}

function requireSourceBook(store: FixedAssetsStore, clientId: string, sourceTaxYear: number): ClientAssetBook {
  const book = getClientAssetBook(store, clientId, sourceTaxYear);
  if (book === null) fail('SOURCE_YEAR_NOT_FOUND', `Source tax year ${sourceTaxYear} does not exist for client "${clientId}"`);
  return book;
}

function assertRolloverYears(sourceTaxYear: number, targetTaxYear: number): void {
  if (targetTaxYear <= sourceTaxYear) {
    fail('INVALID_ROLLOVER_YEAR', `targetTaxYear ${targetTaxYear} must be greater than sourceTaxYear ${sourceTaxYear}`);
  }
}
