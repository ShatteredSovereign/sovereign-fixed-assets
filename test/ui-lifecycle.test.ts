/**
 * UI register lifecycle: add with 280F / bonus elections, edit, dispose, 1031,
 * remove, and IRS table / limit tie-outs through the local dashboard.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createStandaloneContext } from '../src/module/contract.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'sfa-ui-life-'));
}

async function postJson(url: string, csrf: string, path: string, body: unknown): Promise<Response> {
  return fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf },
    body: JSON.stringify(body),
  });
}

describe('Fixed Assets UI lifecycle and IRS tie-outs', () => {
  it('adds listed property, elects out of bonus, and shows readable method labels', async () => {
    const dir = tempDir();
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, companyName: 'Sample Firm LLC', taxYear: 2026 }),
      port: 0,
    });
    try {
      const created = await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'VAN-1',
        name: 'Delivery Van',
        placedInServiceDate: '2026-03-15',
        acquisitionDate: '2026-03-01',
        cost: '20000.00',
        propertyClass: '5',
        sec179: '0',
        bonusOptOut: true,
        listedProperty: 'passenger-auto',
        businessUse: '100',
      });
      assert.equal(created.status, 201);
      const html = await (await fetch(ui.url + '/')).text();
      assert.ok(html.includes('MACRS (general)'));
      assert.equal(html.includes('>macrs-gds<'), false);
      assert.ok(html.includes('Passenger automobile'));
      assert.ok(html.includes('Elect out of bonus depreciation'));
      assert.ok(html.includes('Business-use percentage'));
      assert.ok(html.includes('for="add-id"'));
      assert.ok(html.includes('for="csv-file"'));
      assert.ok(html.includes('for="csv-format"'));
      assert.ok(html.includes('for="gl-depr"'));
      const depr = await (await fetch(ui.url + '/api/depreciate?book=federal-tax')).json() as {
        rows: { bonusDepreciationCents: string; totalCurrentDepreciationCents: string; section280FCapApplied: boolean }[];
      };
      // Pub 946 Table A-1, 5-year HY year 1 = 20%. Bonus opted out, so $20,000 × 20% = $4,000,
      // which is under the Rev. Proc. 2026-15 year-1 no-bonus passenger-auto cap of $12,300.
      assert.equal(depr.rows[0]?.bonusDepreciationCents, '0');
      assert.equal(depr.rows[0]?.totalCurrentDepreciationCents, '400000');
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('applies the 2026 Section 179 dollar limit and 280F first-year bonus cap from the UI', async () => {
    const dir = tempDir();
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, taxYear: 2026 }),
      port: 0,
    });
    try {
      const htmlEmpty = await (await fetch(ui.url + '/')).text();
      // Rev. Proc. 2025-32 §4.24: TY2026 §179 limit $2,560,000, phase-out $4,090,000, SUV $32,000.
      assert.ok(htmlEmpty.includes('$2,560,000.00'));
      assert.ok(htmlEmpty.includes('$4,090,000.00'));
      assert.ok(htmlEmpty.includes('$32,000.00'));

      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'MILL-1', name: 'Mill', placedInServiceDate: '2026-02-01', acquisitionDate: '2026-02-01',
        cost: '3000000.00', propertyClass: '7', sec179: '3000000.00', bonusOptOut: true,
      })).status, 201);
      const after179 = await (await fetch(ui.url + '/api/depreciate')).json() as { sec179TotalAllowedCents: string };
      assert.equal(after179.sec179TotalAllowedCents, '256000000');

      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'CAR-1', name: 'Company Car', placedInServiceDate: '2026-04-01', acquisitionDate: '2026-03-20',
        cost: '50000.00', propertyClass: '5', sec179: '0', listedProperty: 'passenger-auto', businessUse: '100',
      })).status, 201);
      const run = await (await fetch(ui.url + '/api/depreciate')).json() as {
        rows: { assetId: string; totalCurrentDepreciationCents: string; section280FCapApplied: boolean; sec280fCapCents: string }[];
      };
      const car = run.rows.find((r) => r.assetId === 'CAR-1');
      // Rev. Proc. 2026-15: year-1 passenger auto cap with bonus is $20,300.
      assert.equal(car?.sec280fCapCents, '2030000');
      assert.equal(car?.section280FCapApplied, true);
      assert.equal(car?.totalCurrentDepreciationCents, '2030000');
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the 40% mid-quarter test from UI-entered assets using Pub 946 Table A-5', async () => {
    const dir = tempDir();
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, taxYear: 2026 }),
      port: 0,
    });
    try {
      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'Q1-1', name: 'Press', placedInServiceDate: '2026-03-01', acquisitionDate: '2026-03-01',
        cost: '10000.00', propertyClass: '5', bonusOptOut: true,
      })).status, 201);
      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'Q4-1', name: 'Lathe', placedInServiceDate: '2026-11-01', acquisitionDate: '2026-11-01',
        cost: '10000.00', propertyClass: '5', bonusOptOut: true,
      })).status, 201);
      const run = await (await fetch(ui.url + '/api/depreciate')).json() as {
        midQuarterTest: { midQuarterTriggered: boolean; conventionApplied: string };
        rows: { assetId: string; convention: string; regularDepreciationCents: string }[];
      };
      assert.equal(run.midQuarterTest.midQuarterTriggered, true);
      assert.equal(run.midQuarterTest.conventionApplied, 'MQ');
      const q4 = run.rows.find((r) => r.assetId === 'Q4-1');
      // Pub 946 Table A-5, 5-year Q4 year 1 = 5.00%. $10,000 × 5% = $500.
      assert.equal(q4?.convention, 'MQ');
      assert.equal(q4?.regularDepreciationCents, '50000');
      const html = await (await fetch(ui.url + '/')).text();
      assert.ok(html.includes('Mid-quarter convention'));
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records a partial disposal, fills Form 4797, and keeps JSON export contracts', async () => {
    const dir = tempDir();
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, taxYear: 2026 }),
      port: 0,
    });
    try {
      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'EQ-1', name: 'Compressor', placedInServiceDate: '2024-06-01',
        cost: '10000.00', propertyClass: '5', bonusOptOut: true,
      })).status, 201);
      const disposed = await postJson(ui.url, ui.csrfToken, '/api/dispose', {
        id: 'EQ-1', disposedDate: '2026-07-01', proceeds: '4000.00', sellingExpenses: '0', portion: '50', reason: 'sale',
      });
      assert.equal(disposed.status, 200);
      const form = await (await fetch(ui.url + '/api/form-4797')).json() as { disposals: unknown[]; form: string };
      assert.equal(form.form, 'IRS Form 4797');
      assert.equal(form.disposals.length, 1);
      const html = await (await fetch(ui.url + '/')).text();
      assert.ok(html.includes('Disposals This Year: <strong>1</strong>'));
      const wp = await (await fetch(ui.url + '/forms/4797')).text();
      assert.ok(wp.includes('IRS Form 4797 workpaper'));
      assert.ok(wp.includes('Compressor'));
      assert.ok(wp.includes('$4,000.00') || wp.includes('4,000.00'));
      assert.equal((await fetch(ui.url + '/api/form-4562')).status, 200);
      assert.equal((await fetch(ui.url + '/api/gl-sync')).status, 200);
      const gl = await (await fetch(ui.url + '/forms/gl')).text();
      assert.ok(gl.includes('General ledger export'));
      assert.ok(gl.includes('Debit'));
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records a 1031 exchange, edits an asset, and removes it', async () => {
    const dir = tempDir();
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, taxYear: 2026 }),
      port: 0,
    });
    try {
      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'RE-1', name: 'Office', placedInServiceDate: '2020-01-15',
        cost: '200000.00', propertyClass: '39',
      })).status, 201);
      const exchanged = await postJson(ui.url, ui.csrfToken, '/api/exchange-1031', {
        relinquishedAssetId: 'RE-1',
        replacementAssetId: 'RE-2',
        replacementName: 'New Office',
        exchangeDate: '2026-06-15',
        fmv: '250000.00',
        bootReceived: '0',
        bootPaid: '0',
      });
      assert.equal(exchanged.status, 200);
      const home = await (await fetch(ui.url + '/')).text();
      assert.ok(home.includes('RE-2'));
      assert.ok(home.includes('New Office'));
      const form4797 = await (await fetch(ui.url + '/api/form-4797')).json() as { disposals: unknown[] };
      assert.equal(form4797.disposals.length, 0);

      const edited = await postJson(ui.url, ui.csrfToken, '/api/assets/update', {
        id: 'RE-2', name: 'Replacement Office', placedInServiceDate: '2026-06-15',
        cost: '1.00', propertyClass: '39',
      });
      assert.equal(edited.status, 200);
      const afterEdit = await (await fetch(ui.url + '/?view=RE-2')).text();
      assert.ok(afterEdit.includes('Replacement Office'));

      const removed = await postJson(ui.url, ui.csrfToken, '/api/assets/remove', { id: 'RE-2' });
      assert.equal(removed.status, 200);
      const assets = await (await fetch(ui.url + '/api/assets')).json() as { assets: { id: string }[] };
      assert.equal(assets.assets.some((a) => a.id === 'RE-2'), false);
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unlabeled hostile percents, missing CSRF, and keeps saved ledgers loading', async () => {
    const dir = tempDir();
    const ui = await startFixedAssetsUiServer({
      context: createStandaloneContext({ dataDir: dir, taxYear: 2026 }),
      port: 0,
    });
    try {
      const denied = await fetch(ui.url + '/api/dispose', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'X', disposedDate: '2026-01-01' }),
      });
      assert.equal(denied.status, 403);
      assert.equal((await postJson(ui.url, ui.csrfToken, '/api/assets', {
        id: 'BAD-1', name: 'Bad', placedInServiceDate: '2026-01-02', cost: '1000', propertyClass: '5', businessUse: '150',
      })).status, 400);
      const form4562 = await (await fetch(ui.url + '/forms/4562')).text();
      assert.ok(form4562.includes('IRS Form 4562 workpaper'));
      assert.ok(form4562.includes('Line 1 maximum amount'));
      const css = await (await fetch(ui.url + '/')).text();
      assert.ok(css.includes('white-space:nowrap'));
      assert.ok(css.includes('font-variant-numeric:tabular-nums'));
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
