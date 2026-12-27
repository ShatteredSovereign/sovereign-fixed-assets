/**
 * Clean Alpha launch polish: 0% QuickBooks business-use import and cross-suite
 * entity-profile.json aliases. CPA REVIEW ITEM before taxpayer filing.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import { runPortfolioDepreciation } from '../src/engine/portfolio.ts';
import { importQuickBooksFixedAssetCsv } from '../src/reports/quickbooks-csv.ts';
import { parseBusinessUseBps } from '../src/reports/quickbooks-parse.ts';
import {
  ENTITY_PROFILE_SCHEMA,
  formatEntityProfileSummary,
  maskEin,
  parseEntityProfile,
} from '../src/store/entity-profile.ts';

const QB_BIZ_HEADER =
  'Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method,Business Use %';

const ENTITY_TYPE_ALIASES: readonly (readonly [string, string])[] = [
  ['llc', 'llc'],
  ['llc-single', 'llc-single'],
  ['llc_single', 'llc-single'],
  ['llc-multi', 'llc-multi'],
  ['llc_multi', 'llc-multi'],
  ['s-corp', 's-corp'],
  ['s_corp', 's-corp'],
  ['c-corp', 'c-corp'],
  ['c_corp', 'c-corp'],
  ['sole-prop', 'sole-prop'],
  ['sole_prop', 'sole-prop'],
  ['partnership', 'partnership'],
];

describe('Alpha polish — 0% QuickBooks business-use import', () => {
  it('imports 0% rows beside valid rows with $0.00 basis and a row warning', () => {
    const result = importQuickBooksFixedAssetCsv([
      QB_BIZ_HEADER,
      'Shop Lathe,2026-03-01,10000.00,Machinery,7,MACRS,80%',
      'Personal Camera,2026-03-01,2500.00,Machinery,7,MACRS,0%',
      'Office Desk,2026-04-01,1200.00,Furniture,7,MACRS,0.8',
    ].join('\n'));

    assert.equal(result.assets.length, 3);
    assert.equal(result.assets[0]?.businessUseBps, 8_000n);
    assert.equal(result.assets[1]?.name, 'Personal Camera');
    assert.equal(result.assets[1]?.businessUseBps, 0n);
    assert.equal(result.assets[2]?.businessUseBps, 8_000n);

    const zeroWarn = result.warnings.filter((w) => w.code === 'ZERO_BUSINESS_USE');
    assert.equal(zeroWarn.length, 1);
    assert.equal(zeroWarn[0]?.assetId, result.assets[1]?.id);
    assert.ok(zeroWarn[0]?.message.includes('$0.00'));
    assert.ok(zeroWarn[0]?.message.includes('non-business personal asset'));

    const camera = result.assets[1];
    assert.ok(camera);
    const run = runPortfolioDepreciation([camera], { taxYear: 2026, book: 'federal-tax', regime: 'obbba' });
    assert.equal(run.rows[0]?.businessBasisCents, 0n);
    assert.equal(run.rows[0]?.totalCurrentDepreciationCents, 0n);
  });

  it('rejects <0% and >100% without importing neighboring valid rows', () => {
    assert.equal(parseBusinessUseBps('80', 0), 8_000n);
    assert.throws(
      () => importQuickBooksFixedAssetCsv([
        QB_BIZ_HEADER,
        'Good Lathe,2026-03-01,10000.00,Machinery,7,MACRS,80%',
        'Bad Neg,2026-03-01,100.00,Machinery,7,MACRS,-10%',
      ].join('\n')),
      FixedAssetError,
    );
    assert.throws(
      () => importQuickBooksFixedAssetCsv([
        QB_BIZ_HEADER,
        'Good Lathe,2026-03-01,10000.00,Machinery,7,MACRS,80',
        'Bad High,2026-03-01,100.00,Machinery,7,MACRS,150%',
      ].join('\n')),
      FixedAssetError,
    );
  });

  it('keeps the $60k 80% truck first-year §280F cap at $16,160.00 for TY2025', () => {
    const truck = importQuickBooksFixedAssetCsv([
      'Asset Name,Purchase Date,Purchase Cost,Asset Type,Useful Life,Method,Business Use %',
      'Work Truck,2025-03-01,60000.00,Automobile,5,MACRS,80%',
    ].join('\n')).assets[0];
    assert.ok(truck);
    assert.equal(truck.businessUseBps, 8_000n);
    const run = runPortfolioDepreciation([truck], { taxYear: 2025, book: 'federal-tax', regime: 'obbba' });
    assert.equal(run.rows[0]?.totalCurrentDepreciationCents, 1_616_000n);
  });
});

describe('Alpha polish — cross-suite entity-profile.json aliases', () => {
  it('accepts string or object address, optional companyId, aliases, and extras', () => {
    for (const [alias, canonical] of ENTITY_TYPE_ALIASES) {
      const parsed = parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA,
        legalName: 'Bayou Tools LLC',
        entityType: alias,
        address: '100 Main St, Lafayette, LA 70501',
        suiteNote: 'keep-me',
        nested: { a: 1 },
      });
      assert.equal(parsed.entityType, canonical);
      assert.equal(parsed.companyId, '');
      assert.equal(parsed.address, '100 Main St, Lafayette, LA 70501');
      assert.equal(parsed.extras['suiteNote'], 'keep-me');
      assert.deepEqual(parsed.extras['nested'], { a: 1 });
    }

    const structured = parseEntityProfile({
      schemaVersion: ENTITY_PROFILE_SCHEMA,
      companyId: 'co-100',
      legalName: 'Bayou Tools LLC',
      entityType: 'llc_single',
      ein: '000000000',
      address: { line1: '100 Main', city: 'Lafayette', postalCode: '70501' },
    });
    assert.equal(structured.companyId, 'co-100');
    assert.deepEqual(structured.address, { line1: '100 Main', city: 'Lafayette', postalCode: '70501' });
    const summary = formatEntityProfileSummary(structured);
    assert.equal(maskEin('000000000'), '**-***0000');
    assert.ok(summary.includes('**-***0000'));
    assert.equal(summary.includes('000000000'), false);
  });

  it('fails closed on missing identity, malformed EIN, and invalid address types', () => {
    assert.throws(
      () => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA, entityType: 'llc' }),
      FixedAssetError,
    );
    assert.throws(
      () => parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA,
        legalName: 'Acme LLC',
        entityType: 'llc',
        ein: '12345',
      }),
      (err: unknown) => {
        assert.ok(err instanceof FixedAssetError);
        assert.equal(err.message.includes('12345'), false);
        assert.ok(err.message.includes('**-***2345'));
        return true;
      },
    );
    assert.throws(
      () => parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA,
        legalName: 'Acme LLC',
        entityType: 'llc',
        address: ['100 Main'],
      }),
      FixedAssetError,
    );
  });
});
