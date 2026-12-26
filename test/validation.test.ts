import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { FixedAssetError } from '../src/core/errors.ts';
import {
  assertDisposalOnOrAfterPlacedInService,
  assertSupportedMacrsClass,
  parseMacrsClassInput,
  SUPPORTED_MACRS_CLASSES,
} from '../src/engine/asset-validation.ts';
import { computeTaxBookYear } from '../src/engine/book-tax.ts';
import { projectPortfolioDepreciation, runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import type { AssetRecord, PropertyClass } from '../src/engine/types.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { generateForm4797 } from '../src/reports/form-4797.ts';
import { FixedAssetsStore } from '../src/store/asset-store.ts';
import { getMacrsGdsPersonalRates, type PersonalPropertyClass } from '../src/tax-tables/macrs-gds.ts';

function captureCli(argv: readonly string[]) {
  let stdout = '';
  let stderr = '';
  return runCli(argv, {
    stdout: (t) => { stdout += t; },
    stderr: (t) => { stderr += t; },
    terminal: { stdoutIsTty: false, stdinIsTty: false, env: { CI: 'true' }, argv },
    isStderrTty: false,
  }).then((code) => ({ code, stdout, stderr }));
}

function baseAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'A1',
    name: 'CNC Mill',
    category: 'machinery-equipment',
    placedInServiceDate: '2026-03-15',
    costCents: 10_000_000n,
    propertyClass: 7,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: true,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: 7, salvageValueCents: 0n },
    ...overrides,
  };
}

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'sfa-validate-'));
  return Promise.resolve(fn(dir)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

function assertDomainError(err: unknown, code: string, snippet: string): void {
  assert.ok(err instanceof FixedAssetError);
  assert.equal(err.code, code);
  assert.ok(err.message.includes(snippet));
  assert.equal(err.message.includes('Cannot read properties of undefined'), false);
}

function corruptStoredClass(dir: string, propertyClass: unknown): void {
  const ledgerPath = join(dir, 'fixed-assets', 'assets.json');
  const parsed = JSON.parse(readFileSync(ledgerPath, 'utf8')) as {
    assets: Array<Record<string, unknown>>;
  };
  const first = parsed.assets[0];
  assert.ok(first !== undefined);
  first.propertyClass = propertyClass;
  writeFileSync(ledgerPath, JSON.stringify(parsed, null, 2) + '\n');
}

describe('MACRS class validation', () => {
  it('accepts every supported statutory class and rejects unsupported values', () => {
    for (const cls of SUPPORTED_MACRS_CLASSES) {
      assert.equal(assertSupportedMacrsClass(cls), cls);
      assert.equal(parseMacrsClassInput(String(cls)), cls);
    }
    assert.throws(() => assertSupportedMacrsClass(6), (err: unknown) => {
      assertDomainError(err, 'INVALID_INPUT', 'Supported classes: 3, 5, 7, 10, 15, 20, 27.5, 39');
      return true;
    });
    assert.throws(() => parseMacrsClassInput('6'), FixedAssetError);
    assert.throws(() => parseMacrsClassInput('abc'), FixedAssetError);
    assert.throws(() => parseMacrsClassInput(''), FixedAssetError);
    assert.throws(() => parseMacrsClassInput('27'), FixedAssetError);
  });

  it('rejects unsupported MACRS class at store add/import and leaves the ledger unchanged', async () => {
    await withTempDir((dir) => {
      const store = new FixedAssetsStore(dir);
      store.init();
      store.addAsset(baseAsset({ id: 'KEEP' }));
      assert.throws(
        () => store.addAsset(baseAsset({ id: 'BAD', propertyClass: 6 as PropertyClass })),
        (err: unknown) => {
          assertDomainError(err, 'INVALID_INPUT', 'Unsupported MACRS property class 6');
          return true;
        },
      );
      assert.throws(
        () => store.importAssets([baseAsset({ id: 'BAD-IMP', propertyClass: 4 as PropertyClass })]),
        FixedAssetError,
      );
      const ids = store.listAssets().map((a) => a.id);
      assert.deepEqual(ids, ['KEEP']);
    });
  });

  it('rejects sfa add --class 6 without mutating the ledger or printing a stack trace', async () => {
    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'KEEP', '--name', 'Lathe', '--date', '2026-03-15',
        '--cost', '1000', '--class', '5',
      ])).code, 0);

      const rejected = await captureCli([
        'add', '--dir', dir, '--id', 'BAD', '--name', 'Bad Class', '--date', '2026-03-15',
        '--cost', '1000', '--class', '6',
      ]);
      assert.equal(rejected.code, 1);
      assert.ok(rejected.stderr.includes('[INVALID_INPUT]'));
      assert.ok(rejected.stderr.includes('Unsupported MACRS property class 6'));
      assert.equal(rejected.stderr.includes('Cannot read properties of undefined'), false);
      assert.equal(/\n\s+at\s/.test(rejected.stderr), false);

      const listed = await captureCli(['list', '--dir', dir, '--json']);
      const payload = JSON.parse(listed.stdout) as { assets: Array<{ id: string }> };
      assert.deepEqual(payload.assets.map((a) => a.id), ['KEEP']);

      const depr = await captureCli(['depreciate', '--dir', dir, '--year', '2026']);
      assert.equal(depr.code, 0);
    });
  });

  it('fails closed on a corrupted stored MACRS class during depreciation, Form 4562, and projections', async () => {
    await withTempDir(async (dir) => {
      const store = new FixedAssetsStore(dir);
      store.init();
      store.addAsset(baseAsset());
      corruptStoredClass(dir, 6);

      const corrupted = store.listAssets();
      assert.equal(corrupted[0]?.propertyClass, 6 as PropertyClass);

      assert.throws(
        () => runPortfolioDepreciation(corrupted, { taxYear: 2026, book: 'federal-tax' }),
        (err: unknown) => {
          assertDomainError(err, 'INVALID_INPUT', 'Unsupported MACRS property class 6');
          return true;
        },
      );
      assert.throws(() => generateForm4562(corrupted, 2026), FixedAssetError);
      assert.throws(() => projectPortfolioDepreciation(corrupted, 2026, 5), FixedAssetError);
      assert.throws(
        () => computeTaxBookYear({
          asset: corrupted[0]!,
          targetYear: 2026,
          book: 'federal-tax',
          convention: 'HY',
          sec179AllowedCents: 0n,
          sec179CarryforwardCents: 0n,
          regime: 'obbba',
        }),
        FixedAssetError,
      );

      const cliDepr = await captureCli(['depreciate', '--dir', dir, '--year', '2026']);
      assert.equal(cliDepr.code, 1);
      assert.ok(cliDepr.stderr.includes('[INVALID_INPUT]'));
      assert.equal(cliDepr.stderr.includes('Cannot read properties of undefined'), false);
      assert.equal(/\n\s+at\s/.test(cliDepr.stderr), false);

      const cliForm = await captureCli(['form-4562', '--dir', dir, '--year', '2026']);
      assert.equal(cliForm.code, 1);
      const cliProj = await captureCli(['project', '--dir', dir, '--start', '2026']);
      assert.equal(cliProj.code, 1);
    });
  });

  it('returns a domain error from the GDS table lookup for an unsupported personal class', () => {
    assert.throws(
      () => getMacrsGdsPersonalRates(6 as PersonalPropertyClass, 'HY'),
      (err: unknown) => {
        assert.ok(err instanceof FixedAssetError);
        assert.equal(err.code, 'INVALID_RATE');
        assert.equal(String(err).includes('Cannot read properties of undefined'), false);
        return true;
      },
    );
  });
});

describe('disposal date validation', () => {
  it('allows disposal on the placed-in-service date and rejects an earlier date', () => {
    assert.doesNotThrow(() => assertDisposalOnOrAfterPlacedInService('2026-03-15', '2026-03-15', 'A1'));
    assert.throws(
      () => assertDisposalOnOrAfterPlacedInService('2025-01-01', '2026-03-15', 'A1'),
      (err: unknown) => {
        assertDomainError(err, 'INVALID_DATE', 'cannot precede placed-in-service date');
        return true;
      },
    );
  });

  it('rejects a core disposal dated before placed-in-service and leaves the ledger unchanged', async () => {
    await withTempDir((dir) => {
      const store = new FixedAssetsStore(dir);
      store.init();
      store.addAsset(baseAsset());
      assert.throws(
        () => store.recordDisposal('A1', {
          disposedDate: '2025-01-01',
          proceedsCents: 10_000n,
          sellingExpensesCents: 0n,
          disposedPortionBps: 10_000n,
          reason: 'sale',
        }),
        (err: unknown) => {
          assertDomainError(err, 'INVALID_DATE', 'cannot precede placed-in-service date');
          return true;
        },
      );
      const asset = store.getAsset('A1');
      assert.equal(asset?.disposal, undefined);
      const form2025 = generateForm4797(store.listAssets(), 2025);
      assert.equal(form2025.disposals.length, 0);
      const form2026 = generateForm4797(store.listAssets(), 2026);
      assert.equal(form2026.disposals.length, 0);
    });
  });

  it('rejects sfa dispose before placed-in-service and keeps Form 4797 usable', async () => {
    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'A1', '--name', 'Press', '--date', '2026-03-15',
        '--cost', '5000', '--class', '7',
      ])).code, 0);

      const rejected = await captureCli([
        'dispose', '--dir', dir, '--id', 'A1', '--date', '2025-01-01', '--proceeds', '100',
      ]);
      assert.equal(rejected.code, 1);
      assert.ok(rejected.stderr.includes('[INVALID_DATE]'));
      assert.ok(rejected.stderr.includes('cannot precede placed-in-service date'));
      assert.equal(/\n\s+at\s/.test(rejected.stderr), false);
      assert.equal(rejected.stdout.includes('Recorded disposal'), false);

      const listed = JSON.parse((await captureCli(['list', '--dir', dir, '--json'])).stdout) as {
        assets: Array<{ id: string; disposal?: unknown }>;
      };
      assert.equal(listed.assets[0]?.disposal, undefined);

      const form2025 = await captureCli(['form-4797', '--dir', dir, '--year', '2025']);
      assert.equal(form2025.code, 0);
      assert.ok(form2025.stdout.includes('Disposals: 0'));

      const sameDay = await captureCli([
        'dispose', '--dir', dir, '--id', 'A1', '--date', '2026-03-15', '--proceeds', '100',
      ]);
      assert.equal(sameDay.code, 0);
      assert.ok(sameDay.stdout.includes('Recorded disposal'));
    });
  });
});

describe('CLI unknown flags', () => {
  it('rejects unknown flags with a non-zero exit instead of ignoring them', async () => {
    await withTempDir(async (dir) => {
      assert.equal((await captureCli(['init', '--dir', dir])).code, 0);
      const unknown = await captureCli(['list', '--dir', dir, '--not-a-real-flag']);
      assert.equal(unknown.code, 1);
      assert.ok(unknown.stderr.includes('Unknown flag "--not-a-real-flag"'));
      assert.equal(/\n\s+at\s/.test(unknown.stderr), false);

      const addUnknown = await captureCli([
        'add', '--dir', dir, '--id', 'X', '--name', 'X', '--date', '2026-01-01',
        '--cost', '10', '--class', '5', '--oops', '1',
      ]);
      assert.equal(addUnknown.code, 1);
      const listed = JSON.parse((await captureCli(['list', '--dir', dir, '--json'])).stdout) as {
        assets: unknown[];
      };
      assert.equal(listed.assets.length, 0);

      const supportUnknown = await captureCli(['support-info', '--json', '--bogus']);
      assert.equal(supportUnknown.code, 1);
      assert.ok(supportUnknown.stderr.includes('Unknown flag "--bogus"'));
    });
  });
});
