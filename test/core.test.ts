import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { escapeCsvCell, parseCsv, sanitizeCellText, serializeCsv } from '../src/core/csv.ts';
import { compareIsoDates, isLongTermHolding, monthOfDate, parseIsoDate, quarterOfDate } from '../src/core/dates.ts';
import { assertFiniteNumber, FixedAssetError } from '../src/core/errors.ts';
import {
  parseSafeJson,
  readRegularFileSafe,
  resolveContainedPath,
  sha256Hex,
  writeFileAtomic,
} from '../src/core/fs-atomic.ts';
import {
  assertNonNegativeCents,
  centsToDecimalString,
  clampNonNegative,
  formatCents,
  maxBig,
  minBig,
  mulBps,
  mulDivHalfUp,
  mulPpm,
  parseMoneyToCents,
} from '../src/core/money.ts';

describe('core/money', () => {
  it('parses and formats exact integer cents without floats', () => {
    assert.equal(parseMoneyToCents('$12,345.67'), 1_234_567n);
    assert.equal(parseMoneyToCents('-500.5'), -50_050n);
    assert.equal(parseMoneyToCents('0'), 0n);
    assert.equal(parseMoneyToCents('($0.00)'), 0n);
    assert.equal(parseMoneyToCents('($1,234.56)'), -123_456n);
    assert.equal(parseMoneyToCents('(1234.56)'), -123_456n);
    assert.equal(parseMoneyToCents(' ($0.00) '), 0n);
    assert.equal(formatCents(1_234_567n), '$12,345.67');
    assert.equal(formatCents(-50_050n), '-$500.50');
    assert.equal(formatCents(100_000n, false), '1,000.00');
    assert.equal(centsToDecimalString(-12345n), '-123.45');
    assert.throws(() => parseMoneyToCents('abc'), FixedAssetError);
    assert.throws(() => parseMoneyToCents('()'), FixedAssetError);
    assert.throws(() => parseMoneyToCents('(-$1.00)'), FixedAssetError);
    assert.throws(() => parseMoneyToCents('($1,234.567)'), FixedAssetError);
    assert.throws(() => assertNonNegativeCents(-1n, 'cost'), FixedAssetError);
    assert.throws(() => assertNonNegativeCents(parseMoneyToCents('($1,234.56)'), 'cost'), FixedAssetError);
  });

  it('rounds half-up deterministically and guards denominator', () => {
    assert.equal(mulDivHalfUp(100n, 1n, 2n), 50n);
    assert.equal(mulDivHalfUp(101n, 1n, 2n), 51n);
    assert.equal(mulDivHalfUp(-101n, 1n, 2n), -51n);
    assert.equal(mulPpm(100_000n, 333_300n), 33_330n);
    assert.equal(mulBps(100_000n, 8_000n), 80_000n);
    assert.equal(minBig(5n, 9n), 5n);
    assert.equal(maxBig(5n, 9n), 9n);
    assert.equal(clampNonNegative(-5n, 10n), 0n);
    assert.equal(clampNonNegative(15n, 10n), 10n);
    assert.throws(() => mulDivHalfUp(10n, 1n, 0n), FixedAssetError);
    assert.throws(() => assertFiniteNumber(Number.NaN, 'x'), FixedAssetError);
    assert.equal(assertFiniteNumber(42, 'x'), 42);
  });
});

describe('core/dates', () => {
  it('validates strict calendar dates and computes quarters & holding periods', () => {
    const d = parseIsoDate('2025-10-15');
    assert.deepEqual(d, { year: 2025, month: 10, day: 15, iso: '2025-10-15' });
    assert.equal(quarterOfDate('2025-02-01'), 1);
    assert.equal(quarterOfDate('2025-05-01'), 2);
    assert.equal(quarterOfDate('2025-08-01'), 3);
    assert.equal(quarterOfDate('2025-11-01'), 4);
    assert.equal(monthOfDate('2025-07-04'), 7);
    assert.equal(compareIsoDates('2024-01-01', '2025-01-01'), -1);
    assert.equal(compareIsoDates('2025-01-01', '2024-01-01'), 1);
    assert.equal(compareIsoDates('2025-01-01', '2025-01-01'), 0);
    assert.equal(isLongTermHolding('2024-03-15', '2025-03-16'), true);
    assert.equal(isLongTermHolding('2024-03-15', '2025-03-15'), false);
    assert.equal(isLongTermHolding('2024-03-15', '2026-01-01'), true);
    assert.equal(isLongTermHolding('2024-03-15', '2024-12-31'), false);
    assert.throws(() => parseIsoDate('2025-02-30'), FixedAssetError);
    assert.throws(() => parseIsoDate('not-a-date'), FixedAssetError);
  });
});

describe('core/csv', () => {
  it('neutralizes formula injection (FM-016) and invisible Unicode (FM-012)', () => {
    assert.equal(sanitizeCellText('hello\u200B\u202Eworld'), 'helloworld');
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('  +cmd|foo'), "'  +cmd|foo");
    assert.equal(escapeCsvCell('normal, "quoted"'), '"normal, ""quoted"""');
    const csv = serializeCsv(['name', 'formula'], [['Laptop', '=1+1']]);
    const parsed = parseCsv('\uFEFF' + csv.replaceAll('\n', '\r\n'));
    assert.equal(parsed.length, 2);
    assert.equal(parsed[1]?.[1], "'=1+1");
  });
});

describe('core/fs-atomic', () => {
  it('enforces path containment, atomic writes, symlink rejection, and prototype-safe JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-core-'));
    try {
      const safe = resolveContainedPath(dir, 'sub/data.json');
      writeFileAtomic(safe, '{"ok":true}');
      const raw = readRegularFileSafe(safe);
      assert.equal(raw, '{"ok":true}');
      assert.equal(sha256Hex(raw).length, 64);

      assert.throws(() => resolveContainedPath(dir, '../escape.json'), FixedAssetError);
      assert.throws(() => resolveContainedPath(dir, '/etc/passwd'), FixedAssetError);

      const linkPath = join(dir, 'link.json');
      symlinkSync(safe, linkPath);
      assert.throws(() => readRegularFileSafe(linkPath), FixedAssetError);

      const bigPath = join(dir, 'big.txt');
      writeFileSync(bigPath, 'x'.repeat(200));
      assert.throws(() => readRegularFileSafe(bigPath, 100), FixedAssetError);

      assert.throws(() => parseSafeJson('{"__proto__":{"polluted":true}}'), FixedAssetError);
      assert.throws(() => parseSafeJson('{bad json'), FixedAssetError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
