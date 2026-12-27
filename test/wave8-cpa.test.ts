/**
 * Wave 8 CPA audit: QuickBooks business-use %, parenthesized money, entity-profile EIN controls.
 * CPA REVIEW ITEM: statutory §280F caps must be reviewed before taxpayer filing.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import { parseMoneyToCents } from '../src/core/money.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import { importQuickBooksFixedAssetCsv } from '../src/reports/quickbooks-csv.ts';
import { parseBusinessUseBps } from '../src/reports/quickbooks-parse.ts';
import { parseEntityProfile, ENTITY_PROFILE_SCHEMA } from '../src/store/entity-profile.ts';

const QB_BIZ_HEADER =
  'Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method,Business Use %';

describe('Wave 8 P1 — QuickBooks CSV business-use percentage', () => {
  it('parses 75%, 75, 0.75, aliases, blanks, and defaults omitted columns to 100%', () => {
    assert.equal(parseBusinessUseBps('75%', 0), 7_500n);
    assert.equal(parseBusinessUseBps('75', 0), 7_500n);
    assert.equal(parseBusinessUseBps('0.75', 0), 7_500n);
    assert.equal(parseBusinessUseBps('100%', 0), 10_000n);
    assert.equal(parseBusinessUseBps('1', 0), 10_000n);
    assert.equal(parseBusinessUseBps('', 0), 10_000n);

    const omitted = importQuickBooksFixedAssetCsv([
      'Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method',
      'Press,2026-03-01,10000,Machinery,7,MACRS',
    ].join('\n'));
    assert.equal(omitted.assets[0]?.businessUseBps, 10_000n);

    const blank = importQuickBooksFixedAssetCsv([
      QB_BIZ_HEADER,
      'Press,2026-03-01,10000,Machinery,7,MACRS,',
    ].join('\n'));
    assert.equal(blank.assets[0]?.businessUseBps, 10_000n);

    for (const header of ['Business Use %', 'Business %', 'Bus Use %', 'Business Use']) {
      const csv = [
        `Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method,${header}`,
        'Lathe,2026-03-01,10000,Machinery,7,MACRS,75%',
      ].join('\n');
      assert.equal(importQuickBooksFixedAssetCsv(csv).assets[0]?.businessUseBps, 7_500n);
    }
  });

  it('prorates <100% business use into depreciable basis and §280F caps', () => {
    const equip = importQuickBooksFixedAssetCsv([
      QB_BIZ_HEADER,
      'CNC,2026-03-01,10000.00,Machinery,7,MACRS,75%',
    ].join('\n')).assets[0];
    assert.ok(equip);
    assert.equal(equip.businessUseBps, 7_500n);
    const equipRun = runPortfolioDepreciation([equip], { taxYear: 2026, book: 'federal-tax', regime: 'obbba' });
    assert.equal(equipRun.rows[0]?.businessBasisCents, 750_000n);
    assert.equal(equipRun.rows[0]?.totalCurrentDepreciationCents, 750_000n);

    const frac = importQuickBooksFixedAssetCsv([
      'Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method,Bus Use %',
      'CNC2,2026-03-01,10000.00,Machinery,7,MACRS,0.75',
    ].join('\n')).assets[0];
    assert.ok(frac);
    const fracRun = runPortfolioDepreciation([frac], { taxYear: 2026, book: 'federal-tax', regime: 'obbba' });
    assert.equal(fracRun.rows[0]?.businessBasisCents, 750_000n);

    const car = importQuickBooksFixedAssetCsv([
      'Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method,Business %',
      'Sedan,2026-03-01,60000.00,Automobile,5,MACRS,80',
    ].join('\n')).assets[0];
    assert.ok(car);
    assert.equal(car.listedProperty, 'passenger-auto');
    assert.equal(car.businessUseBps, 8_000n);
    const carRun = runPortfolioDepreciation([car], { taxYear: 2026, book: 'federal-tax', regime: 'obbba' });
    const row = carRun.rows[0];
    assert.ok(row);
    assert.equal(row.businessBasisCents, 4_800_000n);
    assert.equal(row.sec280fCapCents, 1_624_000n);
    assert.equal(row.section280FCapApplied, true);
    assert.equal(row.totalCurrentDepreciationCents, 1_624_000n);
  });

  it('accepts 0% business use and fails closed on negative, >100, and malformed cells', () => {
    assert.equal(parseBusinessUseBps('0', 0), 0n);
    assert.equal(parseBusinessUseBps('0%', 0), 0n);
    assert.equal(parseBusinessUseBps('80%', 0), 8_000n);
    assert.equal(parseBusinessUseBps('0.8', 0), 8_000n);
    assert.equal(parseBusinessUseBps('80', 0), 8_000n);
    assert.throws(() => parseBusinessUseBps('-5', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('-10%', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('100.01', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('101', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('150%', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('abc', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('75.123', 0), FixedAssetError);
    assert.throws(() => parseBusinessUseBps('0.12345', 0), FixedAssetError);
    const zero = importQuickBooksFixedAssetCsv([QB_BIZ_HEADER, 'X,2026-03-01,100,Machinery,7,MACRS,0'].join('\n'));
    assert.equal(zero.assets[0]?.businessUseBps, 0n);
    assert.ok(zero.warnings.some((w) => w.code === 'ZERO_BUSINESS_USE'));
    assert.throws(
      () => importQuickBooksFixedAssetCsv([QB_BIZ_HEADER, 'X,2026-03-01,100,Machinery,7,MACRS,150%'].join('\n')),
      FixedAssetError,
    );
    assert.throws(
      () => importQuickBooksFixedAssetCsv([QB_BIZ_HEADER, 'X,2026-03-01,100,Machinery,7,MACRS,-10%'].join('\n')),
      FixedAssetError,
    );
  });
});

describe('Wave 8 P2 — parenthesized accounting amounts', () => {
  it('normalizes ($0.00) to zero and rejects parenthesized negatives where cost must be non-negative', () => {
    assert.equal(parseMoneyToCents('($0.00)'), 0n);
    assert.equal(parseMoneyToCents('($1,234.56)'), -123_456n);
    const zero = importQuickBooksFixedAssetCsv(
      'Asset Name,Purchase Date,Purchase Cost,Accumulated Depreciation\nIdle,2026-01-15,($0.00),($0.00)\n',
    );
    assert.equal(zero.assets[0]?.costCents, 0n);
    assert.equal(zero.assets[0]?.priorAccumulatedCents, 0n);
    assert.throws(
      () => importQuickBooksFixedAssetCsv('Asset Name,Purchase Date,Purchase Cost\nLoss,2026-01-15,"($1,234.56)"\n'),
      FixedAssetError,
    );
  });
});

describe('Wave 8 P2 — entity profile required fields and EIN masking', () => {
  it('rejects missing legalName/entityType and malformed EINs without leaking the raw value', () => {
    assert.throws(
      () => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA, entityType: 'llc' }),
      FixedAssetError,
    );
    assert.throws(
      () => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Acme LLC' }),
      FixedAssetError,
    );
    const raw = '999991111';
    assert.throws(
      () => parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA,
        legalName: 'Acme LLC',
        entityType: 'llc',
        ein: '99-999111',
      }),
      (err: unknown) => {
        assert.ok(err instanceof FixedAssetError);
        assert.equal(err.message.includes('99-999111'), false); // data-guard: allow (synthetic malformed EIN)
        assert.equal(err.message.includes(raw), false);
        return true;
      },
    );
  });
});
