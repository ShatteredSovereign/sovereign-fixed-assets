/**
 * Year-scoped client asset books, query helpers, and immutable year snapshots.
 */
import { canonicalSha256 } from '../core/fs-atomic.ts';
import { parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { evaluateMidQuarterTest, resolveEffectiveConvention } from '../engine/mid-quarter.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { AssetRecord } from '../engine/types.ts';
import { generateForm4562, type Form4562Workpaper } from '../reports/form-4562.ts';
import type { FixedAssetsStore, SeatRole } from './asset-store.ts';
import type { SerializedRolloverLink } from './ledger-schema.ts';
import {
  deserializeClientBook,
  deserializeForm4562Schedule,
  filterAssetsForClient,
  serializeClientBook,
  serializeForm4562Schedule,
  type ClientAssetBook,
  type ClientForm4562Schedule,
} from './client-book-codec.ts';

export type { ClientAssetBook };

const FULL_DISPOSAL_BPS = 10_000n;

/** Inputs for snapshotting a client tax year into an immutable book. */
export interface SnapshotClientYearInput {
  readonly clientId: string;
  readonly taxYear: number;
  readonly engagementId?: string;
  readonly regime?: 'obbba' | 'tcja';
  readonly taxableIncomeLimitCents?: bigint;
  readonly priorSec179CarryforwardCents?: bigint;
  readonly role?: SeatRole;
  /** When true, untagged legacy assets (`clientId` omitted) may enter this client's book. */
  readonly includeUntaggedLegacy?: boolean;
}

/** Deterministic book id for a `(clientId, taxYear)` pair. */
export function clientBookId(clientId: string, taxYear: number): string {
  return `${clientId}:${taxYear}`;
}

/** List year-scoped asset books for a client, sorted by tax year then bookId. */
export function listClientAssetBooks(store: FixedAssetsStore, clientId: string): readonly ClientAssetBook[] {
  return store.loadLedger().clientBooks
    .filter((b) => b.clientId === clientId)
    .map(deserializeClientBook)
    .sort(compareBooks);
}

/** Distinct tax years with a stored book for the client, sorted ascending. */
export function listClientYears(store: FixedAssetsStore, clientId: string): readonly number[] {
  const years = new Set(listClientAssetBooks(store, clientId).map((b) => b.taxYear));
  return [...years].sort((a, b) => a - b);
}

/** Fetch one client year book, or null when it has not been snapshotted. */
export function getClientAssetBook(
  store: FixedAssetsStore,
  clientId: string,
  taxYear: number,
): ClientAssetBook | null {
  return listClientAssetBooks(store, clientId).find((b) => b.taxYear === taxYear) ?? null;
}

/** List stored Form 4562 schedules for a client, sorted by tax year. */
export function listClientForm4562Schedules(
  store: FixedAssetsStore,
  clientId: string,
): readonly ClientForm4562Schedule[] {
  return store.loadLedger().form4562Schedules
    .filter((s) => s.clientId === clientId)
    .map(deserializeForm4562Schedule)
    .sort((a, b) => a.taxYear - b.taxYear);
}

/**
 * Snapshot the live register into an immutable client-year book.
 * Re-running for the same `(clientId, taxYear)` returns the existing frozen book.
 */
export function snapshotClientYear(store: FixedAssetsStore, input: SnapshotClientYearInput): ClientAssetBook {
  const existing = getClientAssetBook(store, input.clientId, input.taxYear);
  if (existing !== null) return existing;
  const owned = filterAssetsForClient(store.listAssets(), input.clientId, input);
  const yearAssets = assetsForTaxYear(owned, input.taxYear);
  const assets = yearAssets.map((a) => stampClient(a, input, yearAssets));
  const run = runPortfolioDepreciation(assets, runOptions(input));
  const form = generateForm4562(assets, input.taxYear, formOptions(input));
  const book = buildFrozenBook(input, assets, run.sec179CarryforwardOutCents);
  persistSnapshot(store, book, form, input.role ?? 'owner');
  return book;
}

/** Bind optional client/engagement identifiers onto the ledger (additive). */
export function setLedgerClientContext(
  store: FixedAssetsStore,
  clientId: string,
  engagementId?: string,
  role: SeatRole = 'owner',
): void {
  const current = store.loadLedger();
  store.saveLedger({
    ...current,
    clientId,
    ...(engagementId !== undefined ? { engagementId } : {}),
  }, role);
}

/** Inputs for persisting a rolled target-year book. */
export interface PersistRolledYearInput {
  readonly book: ClientAssetBook;
  readonly link: SerializedRolloverLink;
  readonly role: SeatRole;
  readonly regime: 'obbba' | 'tcja';
}

/** Persist a newly rolled target-year book, Form 4562 snapshot, and rollover link. */
export function persistRolledClientYear(store: FixedAssetsStore, input: PersistRolledYearInput): void {
  const form = generateForm4562(input.book.assets, input.book.taxYear, {
    regime: input.regime,
    clientId: input.book.clientId,
    priorSec179CarryforwardCents: input.book.priorSec179CarryforwardCents,
    ...(input.book.engagementId !== undefined ? { engagementId: input.book.engagementId } : {}),
  });
  const current = store.loadLedger();
  store.saveLedger({
    ...current,
    clientBooks: [...current.clientBooks, serializeClientBook(input.book)],
    rolloverLinks: [...current.rolloverLinks, input.link],
    form4562Schedules: [...current.form4562Schedules, serializeForm4562Schedule(input.book, form)],
  }, input.role);
}

function persistSnapshot(
  store: FixedAssetsStore,
  book: ClientAssetBook,
  form: Form4562Workpaper,
  role: SeatRole,
): void {
  const current = store.loadLedger();
  if (current.clientBooks.some((b) => b.bookId === book.bookId)) {
    fail('CLIENT_BOOK_IMMUTABLE', `Client book "${book.bookId}" is immutable`);
  }
  store.saveLedger({
    ...current,
    clientId: current.clientId ?? book.clientId,
    clientBooks: [...current.clientBooks, serializeClientBook(book)],
    form4562Schedules: [...current.form4562Schedules, serializeForm4562Schedule(book, form)],
  }, role);
}

function buildFrozenBook(
  input: SnapshotClientYearInput,
  assets: readonly AssetRecord[],
  line13CarryforwardOutCents: bigint,
): ClientAssetBook {
  const bookId = clientBookId(input.clientId, input.taxYear);
  const prior = input.priorSec179CarryforwardCents ?? 0n;
  const draft = {
    bookId,
    clientId: input.clientId,
    taxYear: input.taxYear,
    assets,
    priorSec179CarryforwardCents: prior,
    line13CarryforwardOutCents,
    frozen: true as const,
    ...(input.engagementId !== undefined ? { engagementId: input.engagementId } : {}),
  };
  return { ...draft, contentHash: canonicalSha256(draft) };
}

function assetsForTaxYear(assets: readonly AssetRecord[], taxYear: number): AssetRecord[] {
  return assets.filter((a) => isActiveInTaxYear(a, taxYear));
}

function isActiveInTaxYear(asset: AssetRecord, taxYear: number): boolean {
  if (parseIsoDate(asset.placedInServiceDate).year > taxYear) return false;
  if (asset.disposal === undefined) return true;
  const disposedYear = parseIsoDate(asset.disposal.disposedDate).year;
  if (disposedYear < taxYear) return asset.disposal.disposedPortionBps < FULL_DISPOSAL_BPS;
  return true;
}

function stampClient(
  asset: AssetRecord,
  input: SnapshotClientYearInput,
  yearAssets: readonly AssetRecord[],
): AssetRecord {
  const mq = new Map<number, boolean>();
  const placedYear = Number(asset.placedInServiceDate.slice(0, 4));
  mq.set(placedYear, evaluateMidQuarterTest(yearAssets, placedYear).midQuarterTriggered);
  return {
    ...asset,
    lineageId: asset.lineageId ?? asset.id,
    clientId: input.clientId,
    ...(input.engagementId !== undefined ? { engagementId: input.engagementId } : {}),
    conventionOverride: asset.conventionOverride ?? resolveEffectiveConvention(asset, mq),
  };
}

function runOptions(input: SnapshotClientYearInput) {
  return {
    taxYear: input.taxYear,
    book: 'federal-tax' as const,
    regime: input.regime ?? 'obbba',
    clientId: input.clientId,
    ...(input.engagementId !== undefined ? { engagementId: input.engagementId } : {}),
    ...(input.taxableIncomeLimitCents !== undefined ? { taxableIncomeLimitCents: input.taxableIncomeLimitCents } : {}),
    ...(input.priorSec179CarryforwardCents !== undefined
      ? { priorSec179CarryforwardCents: input.priorSec179CarryforwardCents }
      : {}),
  };
}

function formOptions(input: SnapshotClientYearInput) {
  return {
    regime: input.regime ?? 'obbba',
    clientId: input.clientId,
    ...(input.engagementId !== undefined ? { engagementId: input.engagementId } : {}),
    ...(input.taxableIncomeLimitCents !== undefined ? { taxableIncomeLimitCents: input.taxableIncomeLimitCents } : {}),
    ...(input.priorSec179CarryforwardCents !== undefined
      ? { priorSec179CarryforwardCents: input.priorSec179CarryforwardCents }
      : {}),
  };
}

function compareBooks(a: ClientAssetBook, b: ClientAssetBook): number {
  if (a.taxYear !== b.taxYear) return a.taxYear - b.taxYear;
  return a.bookId.localeCompare(b.bookId);
}
