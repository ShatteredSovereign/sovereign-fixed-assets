/**
 * Wave 5a CPA audit: cross-client isolation, §280F unrecovered basis, partial disposals.
 * CPA REVIEW ITEM: statutory §280F / Rev. Proc. 2019-13 figures must be reviewed before filing.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { mulBps, mulPpm } from '../src/core/money.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord } from '../src/engine/types.ts';
import { exportClientArchive, verifyClientArchive } from '../src/reports/client-archive.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import { snapshotClientYear } from '../src/store/client-books.ts';
import { rolloverClientYear } from '../src/store/client-rollover.ts';
import { getMacrsGdsPersonalRates } from '../src/tax-tables/macrs-gds.ts';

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
    ...overrides,
  };
}

function auto(overrides: Partial<AssetRecord> & Pick<AssetRecord, 'id' | 'costCents' | 'businessUseBps'>): AssetRecord {
  return makeAsset({
    category: 'vehicles',
    propertyClass: 5,
    placedInServiceDate: '2025-03-01',
    acquisitionDate: '2025-01-20',
    listedProperty: 'passenger-auto',
    bonusOptOut: false,
    sec179RequestedCents: 0n,
    ...overrides,
  });
}

function yearRow(asset: AssetRecord, taxYear: number) {
  const run = runPortfolioDepreciation([asset], { taxYear, book: 'federal-tax', regime: 'obbba' });
  const row = run.rows.find((r) => r.assetId === asset.id);
  return row ?? null;
}

function withStore(fn: (store: FixedAssetsStore) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'sfa-wave5a-'));
  try {
    const store = new FixedAssetsStore(dir);
    store.init();
    fn(store);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function bookAssetIds(assets: readonly { id: string; clientId?: string }[]): string[] {
  return assets.map((a) => a.id).sort();
}

describe('Wave 5a P1 — cross-client book, rollover, and archive isolation', () => {
  it('keeps c1 books, rollover, and SHA-256 archive free of c2 and untagged legacy assets', () => {
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'C1-KEEP', clientId: 'c1' }));
      store.addAsset(makeAsset({ id: 'C2-LEAK', clientId: 'c2', costCents: 20_000_000n }));
      store.addAsset(makeAsset({ id: 'LEGACY-UNTAGGED' }));

      const c1 = snapshotClientYear(store, { clientId: 'c1', taxYear: 2025 });
      const c2 = snapshotClientYear(store, { clientId: 'c2', taxYear: 2025 });
      assert.deepEqual(bookAssetIds(c1.assets), ['C1-KEEP']);
      assert.deepEqual(bookAssetIds(c2.assets), ['C2-LEAK']);
      assert.equal(c1.assets.some((a) => a.id === 'C2-LEAK' || a.id === 'LEGACY-UNTAGGED'), false);
      assert.equal(c1.assets.every((a) => a.clientId === 'c1'), true);

      const rolled = rolloverClientYear(store, { clientId: 'c1', sourceTaxYear: 2025 });
      assert.deepEqual(bookAssetIds(rolled.targetBook.assets), ['C1-KEEP']);
      assert.equal(rolled.summary.carriedAssetIds.includes('C2-LEAK'), false);
      assert.equal(rolled.targetBook.assets.some((a) => a.clientId !== 'c1'), false);

      const archive = exportClientArchive(store, 'c1');
      assert.equal(verifyClientArchive(archive).ok, true);
      const archiveJson = JSON.stringify(archive);
      assert.equal(archiveJson.includes('C2-LEAK'), false);
      assert.equal(archiveJson.includes('LEGACY-UNTAGGED'), false);
      assert.equal(archiveJson.includes('C1-KEEP'), true);
      for (const raw of archive.assetBooks) {
        const book = raw as { assets: { id: string; clientId?: string }[] };
        assert.deepEqual(bookAssetIds(book.assets), ['C1-KEEP']);
      }
    });
  });

  it('includes untagged legacy assets only when includeUntaggedLegacy is explicitly true', () => {
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'C1-KEEP', clientId: 'c1' }));
      store.addAsset(makeAsset({ id: 'C2-LEAK', clientId: 'c2' }));
      store.addAsset(makeAsset({ id: 'LEGACY-UNTAGGED' }));
      const closed = snapshotClientYear(store, { clientId: 'c1', taxYear: 2025 });
      assert.deepEqual(bookAssetIds(closed.assets), ['C1-KEEP']);
    });
    withStore((store) => {
      store.addAsset(makeAsset({ id: 'C1-KEEP', clientId: 'c1' }));
      store.addAsset(makeAsset({ id: 'C2-LEAK', clientId: 'c2' }));
      store.addAsset(makeAsset({ id: 'LEGACY-UNTAGGED' }));
      const opted = snapshotClientYear(store, {
        clientId: 'c1', taxYear: 2025, includeUntaggedLegacy: true,
      });
      assert.deepEqual(bookAssetIds(opted.assets), ['C1-KEEP', 'LEGACY-UNTAGGED']);
      assert.equal(opted.assets.some((a) => a.id === 'C2-LEAK'), false);
    });
  });
});

describe('Wave 5a P1 — §280F capped 100% bonus unrecovered basis', () => {
  const cases: readonly { id: string; costCents: bigint; businessUseBps: bigint }[] = [
    { id: 'AUTO-60-100', costCents: 6_000_000n, businessUseBps: 10_000n },
    { id: 'AUTO-60-80', costCents: 6_000_000n, businessUseBps: 8_000n },
    { id: 'AUTO-100-100', costCents: 10_000_000n, businessUseBps: 10_000n },
    { id: 'AUTO-100-80', costCents: 10_000_000n, businessUseBps: 8_000n },
  ];

  for (const c of cases) {
    it(`recovers unrecovered basis for ${c.id} through recovery and post-recovery years`, () => {
      const asset = auto({ id: c.id, costCents: c.costCents, businessUseBps: c.businessUseBps });
      const y1 = yearRow(asset, 2025);
      assert.ok(y1 !== null);
      assert.equal(y1.section280FCapApplied, true);
      assert.equal(y1.totalCurrentDepreciationCents, y1.sec280fCapCents);
      const bizBasis = mulBps(c.costCents, c.businessUseBps);
      assert.equal(y1.businessBasisCents, bizBasis);

      const rates = getMacrsGdsPersonalRates(5, 'HY');
      const remainingAdj = bizBasis - y1.totalCurrentDepreciationCents;
      const y2 = yearRow(asset, 2026);
      const y3 = yearRow(asset, 2027);
      const y4 = yearRow(asset, 2028);
      assert.ok(y2 !== null && y3 !== null && y4 !== null);
      assert.ok(y2.totalCurrentDepreciationCents > 0n);
      assert.ok(y3.totalCurrentDepreciationCents > 0n);
      assert.ok(y4.totalCurrentDepreciationCents > 0n);
      assert.equal(y2.totalCurrentDepreciationCents, minCap(mulPpm(remainingAdj, rates[1] ?? 0n), y2.sec280fCapCents));
      assert.equal(y3.totalCurrentDepreciationCents, minCap(mulPpm(remainingAdj, rates[2] ?? 0n), y3.sec280fCapCents));

      let recovered = 0n;
      let sawPostRecovery = false;
      for (let year = 2025; year <= 2040; year += 1) {
        const row = yearRow(asset, year);
        assert.ok(row !== null);
        if (row.endingAccumulatedCents < bizBasis) {
          assert.ok(row.totalCurrentDepreciationCents > 0n, `${c.id} dropped to $0 in ${year} with unrecovered basis`);
        }
        recovered = row.endingAccumulatedCents;
        if (row.recoveryYear > rates.length) sawPostRecovery = true;
        if (recovered === bizBasis) break;
      }
      assert.equal(recovered, bizBasis);
      assert.equal(sawPostRecovery, true);
    });
  }
});

function minCap(tentative: bigint, cap: bigint): bigint {
  return tentative < cap ? tentative : cap;
}

describe('Wave 5a P2 — partial disposal continues retained-portion depreciation', () => {
  it('reduces basis proportionally and keeps depreciating the retained share after a 40% disposal', () => {
    const held = makeAsset({
      id: 'PARTIAL',
      placedInServiceDate: '2024-03-01',
      costCents: 10_000_000n,
      propertyClass: 5,
      bonusOptOut: true,
    });
    const partial = makeAsset({
      ...held,
      disposal: {
        disposedDate: '2025-08-15',
        proceedsCents: 3_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 4_000n,
        reason: 'sale',
      },
    });
    const full = makeAsset({
      ...held,
      id: 'FULL',
      disposal: {
        disposedDate: '2025-08-15',
        proceedsCents: 3_000_000n,
        sellingExpensesCents: 0n,
        disposedPortionBps: 10_000n,
        reason: 'sale',
      },
    });

    const y2025Partial = yearRow(partial, 2025);
    const y2026Partial = yearRow(partial, 2026);
    const y2027Partial = yearRow(partial, 2027);
    assert.ok(y2025Partial !== null);
    assert.ok(y2026Partial !== null);
    assert.ok(y2027Partial !== null);
    assert.equal(y2026Partial.businessBasisCents, 6_000_000n);
    assert.ok(y2026Partial.totalCurrentDepreciationCents > 0n);
    assert.ok(y2027Partial.totalCurrentDepreciationCents > 0n);

    const y2026FullHeld = yearRow(held, 2026);
    assert.ok(y2026FullHeld !== null);
    assert.ok(y2026Partial.totalCurrentDepreciationCents < y2026FullHeld.totalCurrentDepreciationCents);
    assert.ok(y2026Partial.endingAccumulatedCents < y2026FullHeld.endingAccumulatedCents);

    assert.equal(yearRow(full, 2026), null);
    assert.equal(yearRow(full, 2027), null);
    const y2025Full = yearRow(full, 2025);
    assert.ok(y2025Full !== null);
    assert.ok(y2025Full.totalCurrentDepreciationCents > 0n);
  });
});
