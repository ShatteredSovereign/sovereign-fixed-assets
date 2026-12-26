/**
 * Client-file YoY linking, idempotent rollover, schema migration, and SHA-256 binder archive.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import { sha256Hex } from '../src/core/fs-atomic.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { canonicalEquals, canonicalJson, parseCanonicalJson } from '../src/core/fs-atomic.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { exportClientArchive, verifyClientArchive } from '../src/reports/client-archive.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import {
  listClientAssetBooks,
  listClientYears,
  snapshotClientYear,
} from '../src/store/client-books.ts';
import { rolloverClientYear } from '../src/store/client-rollover.ts';
import { migrateLedgerDocument } from '../src/store/ledger-schema.ts';

function makeAsset(overrides: Partial<AssetRecord> & Pick<AssetRecord, 'id'>): AssetRecord {
  return {
    name: overrides.id,
    category: 'machinery-equipment',
    placedInServiceDate: '2025-03-01',
    costCents: 10_000_000n,
    propertyClass: 5,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: 5, salvageValueCents: 0n },
    clientId: 'c1',
    ...overrides,
  };
}

function withStore(fn: (store: FixedAssetsStore, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'sfa-client-'));
  try {
    const store = new FixedAssetsStore(dir);
    store.init();
    fn(store, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('client YoY linking, rollover, migration, and archive', () => {
  it('migrates a 1.0.0 ledger additively without dropping assets', () => {
    withStore((store, dir) => {
      store.addAsset(makeAsset({ id: 'KEEP-1' }));
      const ledgerPath = join(dir, 'fixed-assets', 'assets.json');
      const current = JSON.parse(readFileSync(ledgerPath, 'utf8')) as { assets: unknown[] };
      const legacy = {
        schemaVersion: '1.0.0',
        moduleContractTag: 'sovereign.fixed-assets.v1',
        updatedAt: '2026-01-01T00:00:00.000Z',
        assets: current.assets,
      };
      const raw = JSON.stringify(legacy, null, 2) + '\n';
      writeFileSync(ledgerPath, raw);
      writeFileSync(join(dir, 'fixed-assets', 'checksum.sha256'), sha256Hex(raw) + '\n');

      const migrated = migrateLedgerDocument(legacy);
      assert.equal(migrated.assets.length, 1);
      assert.equal(store.listAssets()[0]?.id, 'KEEP-1');
      store.addAsset(makeAsset({ id: 'KEEP-2', placedInServiceDate: '2025-04-01' }));
      const saved = JSON.parse(readFileSync(ledgerPath, 'utf8')) as { schemaVersion: string; assets: { id: string }[] };
      assert.equal(saved.schemaVersion, '1.1.0');
      assert.deepEqual(saved.assets.map((a) => a.id).sort(), ['KEEP-1', 'KEEP-2']);
    });
  });

  it('lists client books and years deterministically and keeps Form 4562 client ids optional', () => {
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'A1', clientId: 'client-a' }));
      store.addAsset(makeAsset({ id: 'B1', clientId: 'client-b' }));
      snapshotClientYear(store, { clientId: 'client-a', taxYear: 2026, engagementId: 'eng-1' });
      snapshotClientYear(store, { clientId: 'client-a', taxYear: 2025, engagementId: 'eng-1' });
      snapshotClientYear(store, { clientId: 'client-b', taxYear: 2025 });
      assert.deepEqual(listClientYears(store, 'client-a'), [2025, 2026]);
      assert.deepEqual(listClientAssetBooks(store, 'client-a').map((b) => b.taxYear), [2025, 2026]);
      const form = generateForm4562(
        store.listAssets().filter((a) => a.clientId === 'client-a'),
        2025,
        { clientId: 'client-a', engagementId: 'eng-1' },
      );
      assert.equal(form.clientId, 'client-a');
      assert.equal(form.engagementId, 'eng-1');
      const bare = generateForm4562(store.listAssets(), 2025);
      assert.equal(bare.clientId, undefined);
    });
  });

  it('rolls active assets forward, excludes full disposals, and leaves the source year immutable', () => {
    withStore((store) => {
      store.addAsset(makeAsset({
        id: 'KEEP',
        acquisitionDate: '2025-01-20',
        sec179RequestedCents: 0n,
      }));
      store.addAsset(makeAsset({
        id: 'GONE',
        placedInServiceDate: '2025-04-01',
        disposal: {
          disposedDate: '2025-08-15',
          proceedsCents: 1_000_000n,
          sellingExpensesCents: 0n,
          disposedPortionBps: 10_000n,
          reason: 'sale',
        },
      }));
      const source = snapshotClientYear(store, {
        clientId: 'c1', taxYear: 2025, priorSec179CarryforwardCents: 0n,
      });
      const sourceHash = source.contentHash;
      const sourceJson = JSON.stringify(source.assets.map((a) => a.id));
      const rolled = rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2025 });
      assert.equal(rolled.targetBook.taxYear, 2026);
      assert.deepEqual(rolled.summary.carriedAssetIds, ['KEEP']);
      assert.deepEqual(rolled.summary.excludedAssetIds, ['GONE']);
      assert.equal(rolled.targetBook.assets.length, 1);
      assert.equal(rolled.targetBook.assets[0]?.lineageId, 'KEEP');
      assert.ok((rolled.targetBook.assets[0]?.priorAccumulatedCents ?? 0n) > 0n);
      assert.equal(rolled.targetBook.priorSec179CarryforwardCents, source.line13CarryforwardOutCents);
      const sourceAfter = listClientAssetBooks(store, 'c1').find((b) => b.taxYear === 2025);
      assert.equal(sourceAfter?.contentHash, sourceHash);
      assert.equal(JSON.stringify(sourceAfter?.assets.map((a) => a.id)), sourceJson);
    });
  });

  it('is idempotent for the same (clientId, sourceTaxYear, targetTaxYear)', () => {
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'R1' }));
      snapshotClientYear(store, { clientId: 'c1', taxYear: 2025 });
      const first = rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026 });
      const second = rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2026 });
      assert.equal(second.idempotentReplay, true);
      assert.equal(second.targetBook.bookId, first.targetBook.bookId);
      assert.equal(second.targetBook.contentHash, first.targetBook.contentHash);
      assert.equal(second.linkId, first.linkId);
      assert.equal(listClientAssetBooks(store, 'c1').length, 2);
      assert.equal(second.targetBook.assets.length, first.targetBook.assets.length);
    });
  });

  it('fails closed when the source year is missing or targetTaxYear <= sourceTaxYear', () => {
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'X1' }));
      snapshotClientYear(store, { clientId: 'c1', taxYear: 2025 });
      assert.throws(
        () => rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2024 }),
        (err: unknown) => err instanceof FixedAssetError && err.code === 'SOURCE_YEAR_NOT_FOUND',
      );
      assert.throws(
        () => rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2025, targetTaxYear: 2025 }),
        (err: unknown) => err instanceof FixedAssetError && err.code === 'INVALID_ROLLOVER_YEAR',
      );
    });
  });

  it('exports a SHA-256 client binder and fails closed on tamper', () => {
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'Z1' }));
      snapshotClientYear(store, { clientId: 'c1', taxYear: 2025 });
      rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2025 });
      const archive = exportClientArchive(store, 'c1');
      assert.equal(archive.schemaVersion, 'sovereign.fixed-assets.client-archive.v1');
      assert.equal(archive.clientId, 'c1');
      assert.deepEqual(archive.years, [2025, 2026]);
      assert.equal(archive.assetBooks.length, 2);
      assert.equal(archive.form4562Schedules.length, 2);
      assert.equal(archive.rolloverLinks.length, 1);
      assert.ok(archive.digests.length >= 5);
      const verified = verifyClientArchive(archive);
      assert.equal(verified.ok, true);

      const tampered = {
        ...archive,
        years: [2025, 2027],
      };
      assert.throws(
        () => verifyClientArchive(tampered),
        (err: unknown) => err instanceof FixedAssetError && err.code === 'ARCHIVE_TAMPERED',
      );

      const digestTamper = {
        ...archive,
        digests: archive.digests.map((d, i) => (i === 0 ? { ...d, sha256: '0'.repeat(64) } : d)),
      };
      assert.throws(
        () => verifyClientArchive(digestTamper),
        (err: unknown) => err instanceof FixedAssetError && err.code === 'ARCHIVE_TAMPERED',
      );
      assert.throws(
        () => verifyClientArchive({ schemaVersion: 'nope' }),
        (err: unknown) => err instanceof FixedAssetError && err.code === 'ARCHIVE_TAMPERED',
      );
      assert.throws(
        () => canonicalJson(JSON.parse('{"__proto__": {"x": 1}}')),
        (err: unknown) => err instanceof FixedAssetError && err.code === 'STORAGE_CORRUPT',
      );
      assert.equal(canonicalEquals({ b: 1, a: 2 }, { a: 2, b: 1 }), true);
      assert.deepEqual(parseCanonicalJson({ z: 1n, a: 2 }), { a: 2, z: '1' });
    });
  });
});
