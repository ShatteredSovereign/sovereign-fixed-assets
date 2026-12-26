/**
 * Portable SHA-256 client-binder archive exporter and fail-closed verifier.
 */
import { canonicalSha256, toCanonicalValue } from '../core/fs-atomic.ts';
import { fail } from '../core/errors.ts';
import type { FixedAssetsStore } from '../store/asset-store.ts';
import { listClientAssetBooks, listClientForm4562Schedules, listClientYears } from '../store/client-books.ts';
import { filterAssetsForClient } from '../store/client-book-codec.ts';
import type { SerializedRolloverLink } from '../store/ledger-schema.ts';

export const CLIENT_ARCHIVE_SCHEMA = 'sovereign.fixed-assets.client-archive.v1' as const;

/** Per-artifact SHA-256 digest inside a client archive. */
export interface ClientArchiveDigest {
  readonly artifactId: string;
  readonly kind: 'asset-book' | 'form-4562' | 'rollover-link';
  readonly sha256: string;
}

/** Portable client-binder archive manifest. */
export interface ClientArchiveManifest {
  readonly schemaVersion: typeof CLIENT_ARCHIVE_SCHEMA;
  readonly clientId: string;
  readonly years: readonly number[];
  readonly assetBooks: readonly unknown[];
  readonly form4562Schedules: readonly unknown[];
  readonly rolloverLinks: readonly unknown[];
  readonly digests: readonly ClientArchiveDigest[];
  readonly manifestChecksum: string;
}

/** Result of verifying a client archive. */
export interface ClientArchiveVerification {
  readonly ok: true;
  readonly clientId: string;
  readonly manifestChecksum: string;
}

/** Export a deterministic, portable client-binder archive for `clientId`. */
export function exportClientArchive(store: FixedAssetsStore, clientId: string): ClientArchiveManifest {
  const years = listClientYears(store, clientId);
  const assetBooks = listClientAssetBooks(store, clientId).map((b) => toCanonicalValue({
    ...b,
    assets: filterAssetsForClient(b.assets, clientId),
  }));
  const form4562Schedules = listClientForm4562Schedules(store, clientId).map((s) => toCanonicalValue(s));
  const rolloverLinks = store.loadLedger().rolloverLinks
    .filter((l) => l.clientId === clientId)
    .slice()
    .sort(compareLinks)
    .map((l) => toCanonicalValue(l));
  const body = {
    schemaVersion: CLIENT_ARCHIVE_SCHEMA,
    clientId,
    years,
    assetBooks,
    form4562Schedules,
    rolloverLinks,
    digests: buildDigests(assetBooks, form4562Schedules, rolloverLinks),
  };
  return { ...body, manifestChecksum: canonicalSha256(body) };
}

/** Verify archive integrity; fails closed on any tamper or checksum mismatch. */
export function verifyClientArchive(archive: unknown): ClientArchiveVerification {
  const parsed = asArchive(archive);
  if (parsed.schemaVersion !== CLIENT_ARCHIVE_SCHEMA) {
    fail('ARCHIVE_TAMPERED', `Unsupported client archive schemaVersion: ${parsed.schemaVersion}`);
  }
  const typed = toManifest(parsed);
  assertDigestsMatch(typed);
  const { manifestChecksum, ...body } = typed;
  const expected = canonicalSha256(body);
  if (manifestChecksum !== expected) {
    fail('ARCHIVE_TAMPERED', 'Client archive manifest checksum mismatch');
  }
  return { ok: true, clientId: typed.clientId, manifestChecksum };
}

interface LooseArchive {
  readonly schemaVersion: string;
  readonly clientId: string;
  readonly years: readonly unknown[];
  readonly assetBooks: readonly unknown[];
  readonly form4562Schedules: readonly unknown[];
  readonly rolloverLinks: readonly unknown[];
  readonly digests: readonly unknown[];
  readonly manifestChecksum: string;
}

function asArchive(archive: unknown): LooseArchive {
  if (archive === null || typeof archive !== 'object') {
    fail('ARCHIVE_TAMPERED', 'Client archive must be an object');
  }
  const raw = archive as Record<string, unknown>;
  assertArchiveShape(raw);
  return {
    schemaVersion: String(raw.schemaVersion),
    clientId: String(raw.clientId),
    years: raw.years as readonly unknown[],
    assetBooks: raw.assetBooks as readonly unknown[],
    form4562Schedules: raw.form4562Schedules as readonly unknown[],
    rolloverLinks: raw.rolloverLinks as readonly unknown[],
    digests: raw.digests as readonly unknown[],
    manifestChecksum: String(raw.manifestChecksum),
  };
}

function toManifest(parsed: LooseArchive): ClientArchiveManifest {
  return {
    schemaVersion: CLIENT_ARCHIVE_SCHEMA,
    clientId: parsed.clientId,
    years: parsed.years as readonly number[],
    assetBooks: parsed.assetBooks,
    form4562Schedules: parsed.form4562Schedules,
    rolloverLinks: parsed.rolloverLinks,
    digests: parsed.digests as readonly ClientArchiveDigest[],
    manifestChecksum: parsed.manifestChecksum,
  };
}

function assertArchiveShape(raw: Record<string, unknown>): void {
  if (typeof raw.schemaVersion !== 'string' || typeof raw.clientId !== 'string') {
    fail('ARCHIVE_TAMPERED', 'Client archive is missing schemaVersion or clientId');
  }
  if (!hasArchiveArrays(raw) || typeof raw.manifestChecksum !== 'string') {
    fail('ARCHIVE_TAMPERED', 'Client archive is missing required artifact arrays');
  }
}

function hasArchiveArrays(raw: Record<string, unknown>): boolean {
  return Array.isArray(raw.years)
    && Array.isArray(raw.assetBooks)
    && Array.isArray(raw.form4562Schedules)
    && Array.isArray(raw.rolloverLinks)
    && Array.isArray(raw.digests);
}

function buildDigests(
  assetBooks: readonly unknown[],
  form4562Schedules: readonly unknown[],
  rolloverLinks: readonly unknown[],
): ClientArchiveDigest[] {
  return [
    ...assetBooks.map((book, i) => digestOf(`asset-book:${artifactKey(book, i)}`, 'asset-book', book)),
    ...form4562Schedules.map((sched, i) => digestOf(`form-4562:${artifactKey(sched, i)}`, 'form-4562', sched)),
    ...rolloverLinks.map((link, i) => digestOf(`rollover-link:${artifactKey(link, i)}`, 'rollover-link', link)),
  ];
}

function digestOf(
  artifactId: string,
  kind: ClientArchiveDigest['kind'],
  artifact: unknown,
): ClientArchiveDigest {
  return { artifactId, kind, sha256: canonicalSha256(artifact) };
}

function assertDigestsMatch(archive: ClientArchiveManifest): void {
  const expected = buildDigests(archive.assetBooks, archive.form4562Schedules, archive.rolloverLinks);
  if (expected.length !== archive.digests.length) {
    fail('ARCHIVE_TAMPERED', 'Client archive digest count mismatch');
  }
  for (let i = 0; i < expected.length; i += 1) {
    const want = expected[i];
    const got = archive.digests[i];
    if (want === undefined || got === undefined || want.sha256 !== got.sha256 || want.artifactId !== got.artifactId) {
      fail('ARCHIVE_TAMPERED', `Client archive artifact digest mismatch at index ${i}`);
    }
  }
}

function artifactKey(artifact: unknown, index: number): string {
  if (artifact !== null && typeof artifact === 'object') {
    const rec = artifact as Record<string, unknown>;
    if (typeof rec.bookId === 'string') return rec.bookId;
    if (typeof rec.linkId === 'string') return rec.linkId;
    if (typeof rec.taxYear === 'number') return String(rec.taxYear);
  }
  return String(index);
}

function compareLinks(a: SerializedRolloverLink, b: SerializedRolloverLink): number {
  if (a.sourceTaxYear !== b.sourceTaxYear) return a.sourceTaxYear - b.sourceTaxYear;
  return a.linkId.localeCompare(b.linkId);
}
