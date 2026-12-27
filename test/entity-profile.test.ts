import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli/main.ts';
import { FixedAssetError } from '../src/core/errors.ts';
import { createFixedAssetsModuleAdapter, createStandaloneContext } from '../src/module/contract.ts';
import {
  ENTITY_PROFILE_SCHEMA,
  formatEntityProfileSummary,
  maskEin,
  parseEntityProfile,
  readEntityProfile,
  writeEntityProfile,
} from '../src/store/entity-profile.ts';
import { applyEntityProfile, openWorkspaceContext, taxYearFromProfile } from '../src/store/workspace-context.ts';
import { renderDashboardHtml } from '../src/ui/views.ts';

function sampleProfile(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    companyId: 'co-100',
    legalName: 'Bayou Tools LLC',
    entityType: 'llc',
    ein: '000000000',
    address: { line1: '100 Main', city: 'Lafayette', postalCode: '70501' },
    state: 'LA',
    fiscalYearStart: '07-01',
    accountingBasis: 'accrual',
    stateTaxIds: { LA: 'withholding' },
    payrollAccountIds: { eftps: 'acct-1' },
    ...extra,
  };
}

describe('shared entity-profile.json', () => {
  it('reads, writes, and preserves unknown fields additively', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-profile-'));
    try {
      writeFileSync(join(dir, 'entity-profile.json'), JSON.stringify(sampleProfile({ suiteNote: 'keep-me', nested: { a: 1 } }), null, 2));
      const loaded = readEntityProfile(dir);
      assert.ok(loaded);
      assert.equal(loaded.legalName, 'Bayou Tools LLC');
      assert.equal(loaded.extras['suiteNote'], 'keep-me');

      const written = writeEntityProfile(dir, { legalName: 'Bayou Tools LLC', state: 'LA', entityType: 's-corp' });
      assert.equal(written.entityType, 's-corp');
      const roundTrip = JSON.parse(readFileSync(join(dir, 'entity-profile.json'), 'utf8')) as Record<string, unknown>;
      assert.equal(roundTrip['suiteNote'], 'keep-me');
      assert.deepEqual(roundTrip['nested'], { a: 1 });
      assert.equal(roundTrip['schemaVersion'], ENTITY_PROFILE_SCHEMA);
      assert.equal(roundTrip['companyId'], 'co-100');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on the wrong schema and missing files return null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-profile-bad-'));
    try {
      assert.equal(readEntityProfile(dir), null);
      assert.throws(() => parseEntityProfile({ schemaVersion: 'other' }), FixedAssetError);
      assert.throws(() => parseEntityProfile(['nope']), FixedAssetError);
      assert.throws(() => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 12, entityType: 'llc' }), FixedAssetError);
      assert.throws(() => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: 'Acme', entityType: '' }), FixedAssetError);
      assert.throws(() => parseEntityProfile({ schemaVersion: ENTITY_PROFILE_SCHEMA }), FixedAssetError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('auto-populates workspace context and UI from the shared profile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-profile-ui-'));
    try {
      writeEntityProfile(dir, {
        companyId: 'co-100',
        legalName: 'Bayou Tools LLC',
        entityType: 'llc',
        state: 'LA',
        fiscalYearStart: '07-01',
      });
      const ctx = openWorkspaceContext({ dataDir: dir, now: new Date('2026-08-15T00:00:00Z') });
      assert.equal(ctx.activeCompanyName, 'Bayou Tools LLC');
      assert.equal(ctx.activeCompanyId, 'co-100');
      assert.equal(ctx.entityType, 'llc');
      assert.equal(ctx.fiscalYearStart, '07-01');
      assert.equal(ctx.stateCode, 'LA');
      assert.equal(ctx.taxYear, 2026);

      const adapter = createFixedAssetsModuleAdapter(createStandaloneContext({ dataDir: dir, taxYear: 2025 }));
      assert.equal(adapter.context.activeCompanyName, 'Bayou Tools LLC');
      const html = renderDashboardHtml({
        context: adapter.context,
        storageDir: adapter.store.moduleDir,
        book: 'federal-tax',
        assets: [],
        schedule: adapter.runDepreciation(),
        form4562: adapter.form4562(),
        form4797: adapter.form4797(),
      });
      assert.ok(html.includes('Bayou Tools LLC'));
      assert.ok(html.includes('Entity: llc'));
      assert.ok(html.includes('FY start: 07-01'));
      assert.ok(html.includes('State: LA'));
      assert.ok(html.includes('Import Fixed Asset CSV'));

      let out = '';
      const code = await runCli(['init', '--dir', dir, '--json'], { stdout: (t) => { out += t; }, stderr: () => {} });
      assert.equal(code, 0);
      assert.equal((JSON.parse(out) as { companyName: string }).companyName, 'Bayou Tools LLC');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('derives fiscal tax year before and after the fiscal start date', () => {
    const profile = parseEntityProfile(sampleProfile());
    assert.equal(taxYearFromProfile(profile, new Date('2026-06-30T00:00:00Z')), 2025);
    assert.equal(taxYearFromProfile(profile, new Date('2026-07-01T00:00:00Z')), 2026);
    assert.equal(taxYearFromProfile(null, new Date('2026-01-01T00:00:00Z')), 2026);
    const iso = parseEntityProfile(sampleProfile({ fiscalYearStart: '2024-10-01' }));
    assert.equal(taxYearFromProfile(iso, new Date('2026-09-30T00:00:00Z')), 2025);
    const slash = parseEntityProfile(sampleProfile({ fiscalYearStart: '4/1' }));
    assert.equal(taxYearFromProfile(slash, new Date('2026-04-01T00:00:00Z')), 2026);
    const junk = parseEntityProfile(sampleProfile({ fiscalYearStart: 'soon' }));
    assert.equal(taxYearFromProfile(junk, new Date('2026-04-01T00:00:00Z')), 2026);
    const slashYear = parseEntityProfile(sampleProfile({ fiscalYearStart: '10/1/2024' }));
    assert.equal(taxYearFromProfile(slashYear, new Date('2026-11-01T00:00:00Z')), 2026);
    assert.equal(taxYearFromProfile(parseEntityProfile(sampleProfile({ fiscalYearStart: '' })), new Date('2026-04-01T00:00:00Z')), 2026);
  });

  it('writes a new profile and keeps caller overrides on empty identity fields', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-profile-new-'));
    try {
      const written = writeEntityProfile(dir, {
        companyId: 'co-200',
        legalName: 'New Co',
        entityType: 'c-corp',
        ein: '000000000',
        address: { line1: '1 Oak' },
        state: 'TX',
        fiscalYearStart: '01-01',
        accountingBasis: 'cash',
        stateTaxIds: { TX: 'franchise' },
        payrollAccountIds: { eftps: 'acct-2' },
      });
      assert.equal(written.legalName, 'New Co');
      const loaded = readEntityProfile(dir);
      assert.equal(loaded?.accountingBasis, 'cash');
      const parsedNulls = parseEntityProfile({
        schemaVersion: ENTITY_PROFILE_SCHEMA,
        companyId: null,
        legalName: 'Null Co',
        entityType: 'llc',
        address: null,
        stateTaxIds: null,
        payrollAccountIds: null,
      });
      assert.equal(parsedNulls.companyId, '');
      assert.equal(parsedNulls.address, '');

      const base = createStandaloneContext({ dataDir: dir, companyName: 'Override Co', taxYear: 2024 });
      const blankName = parseEntityProfile(sampleProfile({ legalName: 'Kept Co' }));
      const kept = applyEntityProfile(base, { ...blankName, legalName: '' });
      assert.equal(kept.activeCompanyName, 'Override Co');
      const opened = openWorkspaceContext({
        dataDir: dir,
        companyName: 'Caller Name',
        taxYear: 2024,
        seatName: 'Pat',
        seatRole: 'read-only',
        now: new Date('2026-03-01T00:00:00Z'),
      });
      assert.equal(opened.activeCompanyName, 'New Co');
      assert.equal(opened.activeSeatName, 'Pat');
      assert.equal(opened.activeSeatRole, 'read-only');
      assert.equal(opened.taxYear, 2024);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on missing identity, malformed EINs, and never echoes a raw EIN', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-profile-ein-'));
    try {
      assert.throws(() => writeEntityProfile(dir, { legalName: 'Solo Name' }), FixedAssetError);
      assert.throws(() => writeEntityProfile(dir, { entityType: 'llc' }), FixedAssetError);
      assert.throws(
        () => parseEntityProfile(sampleProfile({ ein: '12345' })),
        (err: unknown) => {
          assert.ok(err instanceof FixedAssetError);
          assert.equal(err.message.includes('12345'), false);
          assert.ok(err.message.includes('**-***2345'));
          return true;
        },
      );
      assert.throws(() => parseEntityProfile(sampleProfile({ ein: '12-345678' })), FixedAssetError); // data-guard: allow (synthetic malformed EIN)
      assert.throws(() => parseEntityProfile(sampleProfile({ ein: '12345678' })), FixedAssetError);
      assert.throws(() => parseEntityProfile(sampleProfile({ ein: '12-34567890' })), FixedAssetError); // data-guard: allow (synthetic malformed EIN)
      const dashed = parseEntityProfile(sampleProfile({ ein: '00-0001234' })); // data-guard: allow (synthetic EIN fixture)
      assert.equal(dashed.ein, '00-0001234'); // data-guard: allow (synthetic EIN fixture)
      const omitted = parseEntityProfile(sampleProfile({ ein: '' }));
      assert.equal(omitted.ein, '');
      const written = writeEntityProfile(dir, {
        legalName: 'Mask Co',
        entityType: 'llc',
        ein: '000001234',
      });
      const summary = formatEntityProfileSummary(written);
      assert.equal(maskEin('000001234'), '**-***1234');
      assert.equal(maskEin('00-0001234'), '**-***1234'); // data-guard: allow (synthetic EIN fixture)
      assert.equal(maskEin('12'), '**-*******');
      assert.ok(summary.includes('**-***1234'));
      assert.equal(summary.includes('000001234'), false);
      writeFileSync(join(dir, 'entity-profile.json'), JSON.stringify(sampleProfile({ ein: 'not-an-ein' })));
      assert.throws(() => readEntityProfile(dir), FixedAssetError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
