/**
 * Branch coverage for UI field parsing, labels, form posts, workpapers, and store edits.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import { createFixedAssetsModuleAdapter, createStandaloneContext } from '../src/module/contract.ts';
import { assetFromFields } from '../src/ui/asset-fields.ts';
import { fieldOf, flagOf, parsePercentToBps } from '../src/ui/field-bag.ts';
import { labeledCheckbox, labeledInput } from '../src/ui/form-fields.ts';
import {
  classConventionLabel,
  conventionLabel,
  disposalReasonLabel,
  listedPropertyLabel,
  methodLabel,
} from '../src/ui/labels.ts';
import { loadCrownIcon, sendIcon } from '../src/ui/http-io.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';
import { createServer } from 'node:http';
import { renderForm4562Html, renderForm4797Html, renderGlHtml } from '../src/ui/workpapers.ts';
import { generateForm4562 } from '../src/reports/form-4562.ts';
import { generateForm4797 } from '../src/reports/form-4797.ts';
import { buildGlSyncBatch } from '../src/reports/gl-sync.ts';

describe('UI field parsing and labels', () => {
  it('covers field fallbacks, percents, GAAP methods, and unknown labels', () => {
    assert.equal(fieldOf({ cost: 12 }, 'cost'), '12');
    assert.equal(fieldOf({ flag: true }, 'flag'), 'true');
    assert.equal(fieldOf({ n: 1n }, 'n'), '1');
    assert.equal(fieldOf({ obj: { a: 1 } }, 'obj', 'x'), 'x');
    assert.equal(fieldOf({}, 'missing', 'z'), 'z');
    assert.equal(flagOf({ bonusOptOut: true }, 'bonusOptOut'), true);
    assert.equal(flagOf({ bonusOptOut: 'on' }, 'bonusOptOut'), true);
    assert.equal(flagOf({ bonusOptOut: 1 }, 'bonusOptOut'), false);
    assert.equal(parsePercentToBps('', 'Business-use percentage'), 10_000n);
    assert.equal(parsePercentToBps('80.5%', 'Business-use percentage'), 8_050n);
    assert.throws(() => parsePercentToBps('nope', 'Business-use percentage'), FixedAssetError);
    assert.throws(() => parsePercentToBps('101', 'Business-use percentage'), FixedAssetError);

    const ads = assetFromFields({
      id: 'A1', name: 'Press', placedInServiceDate: '2026-02-01', cost: '1000',
      propertyClass: 'str-39', taxMethod: 'macrs-ads', gaapMethod: 'ddb', gaapLife: '10',
      listedProperty: '', bonusOptOut: 'yes', businessUse: '75',
    });
    assert.equal(ads.propertyClass, 39);
    assert.equal(ads.taxMethod, 'macrs-ads');
    assert.equal(ads.gaap.method, 'ddb');
    assert.equal(ads.listedProperty, 'none');
    const uop = assetFromFields({
      id: 'A2', name: 'Well', placedInServiceDate: '2026-02-01', cost: '1000',
      propertyClass: '7', gaapMethod: 'uop', category: 'other', acquisitionDate: '2026-01-20',
    });
    assert.equal(uop.gaap.method, 'uop');
    assert.equal(uop.category, 'other');
    assert.throws(() => assetFromFields({
      id: 'A3', name: 'Bad', placedInServiceDate: '2026-02-01', cost: '1000', gaapLife: '0',
    }), FixedAssetError);

    assert.equal(methodLabel('macrs-gds'), 'MACRS (general)');
    assert.equal(methodLabel('custom'), 'custom');
    assert.equal(conventionLabel('HY'), 'Half-year');
    assert.equal(conventionLabel('XX'), 'XX');
    assert.equal(listedPropertyLabel('heavy-suv'), 'Heavy SUV');
    assert.equal(disposalReasonLabel('casualty'), 'Casualty or theft');
    assert.equal(classConventionLabel(5, 'MQ'), '5-year · Mid-quarter');
    assert.equal(classConventionLabel(39, 'MM', 'gaap'), '39-year · Full-month');
    assert.ok(labeledInput({ id: 'x', name: 'x', label: 'X', required: true, hint: 'h', inputMode: 'decimal', readOnly: true }).includes('readonly'));
    assert.ok(labeledCheckbox({ id: 'c', name: 'c', label: 'C', checked: true }).includes('checked'));
  });
});

describe('UI form posts, workpapers, and store edits', () => {
  it('posts HTML forms, shows details, and covers empty workpapers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-ui-br-'));
    const context = createStandaloneContext({ dataDir: dir, taxYear: 2026 });
    const ui = await startFixedAssetsUiServer({ context, port: 0 });
    try {
      const empty4562 = await (await fetch(ui.url + '/forms/4562')).text();
      assert.ok(empty4562.includes('No current-year MACRS property.'));
      assert.ok(empty4562.includes('No listed property this year.'));
      const empty4797 = await (await fetch(ui.url + '/forms/4797')).text();
      assert.ok(empty4797.includes('No dispositions this year.'));
      const emptyGl = await (await fetch(ui.url + '/forms/gl')).text();
      assert.ok(emptyGl.includes('No journal entries for this year.'));
      const emptyHome = await (await fetch(ui.url + '/')).text();
      assert.ok(emptyHome.includes('Add an asset that is still in service'));
      assert.ok(emptyHome.includes('Like-kind exchanges apply'));

      const added = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: ui.url,
        },
        body: `csrf=${ui.csrfToken}&id=STR-1&name=Cabin&placedInServiceDate=2026-03-01&cost=150000&propertyClass=str-39&sec179=0&businessUse=100`,
        redirect: 'manual',
      });
      assert.equal(added.status, 303);

      const badForm = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: ui.url,
        },
        body: `csrf=${ui.csrfToken}&id=&name=&placedInServiceDate=bad&cost=0`,
        redirect: 'manual',
      });
      assert.equal(badForm.status, 303);
      assert.ok((badForm.headers.get('location') ?? '').includes('error='));
      const errHtml = await (await fetch(ui.url + (badForm.headers.get('location') ?? '/'))).text();
      assert.ok(errHtml.includes('role="alert"'));

      const view = await (await fetch(ui.url + '/?view=STR-1')).text();
      assert.ok(view.includes('Asset details'));
      assert.ok(view.includes('STR 39-year'));
      const edit = await (await fetch(ui.url + '/?edit=STR-1')).text();
      assert.ok(edit.includes('Save changes'));
      const missingEdit = await (await fetch(ui.url + '/?edit=NOPE')).text();
      assert.ok(missingEdit.includes('That asset is not in the register.'));
      const disposePick = await (await fetch(ui.url + '/?dispose=STR-1')).text();
      assert.ok(disposePick.includes('Record disposal'));

      const updated = await fetch(ui.url + '/api/assets/update', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ui.url },
        body: `csrf=${ui.csrfToken}&id=STR-1&name=Lake Cabin&placedInServiceDate=2026-03-01&cost=150000&propertyClass=str-39&bonusOptOut=true`,
        redirect: 'manual',
      });
      assert.equal(updated.status, 303);

      const disposed = await fetch(ui.url + '/api/dispose', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: JSON.stringify({
          id: 'STR-1', disposedDate: '2026-08-01', proceeds: '160000', sellingExpenses: '1000',
          portion: '100', reason: 'sale', notes: 'sold to neighbor',
        }),
      });
      assert.equal(disposed.status, 200);
      const disposedView = await (await fetch(ui.url + '/?view=STR-1')).text();
      assert.ok(disposedView.includes('sold to neighbor') || disposedView.includes('Sale on 2026-08-01'));

      const arrayBody = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: JSON.stringify(['nope']),
      });
      assert.equal(arrayBody.status, 400);

      const badReason = await fetch(ui.url + '/api/dispose', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: JSON.stringify({ id: 'STR-1', disposedDate: '2026-09-01', reason: 'gift' }),
      });
      assert.equal(badReason.status, 400);

      const missingUpdate = await fetch(ui.url + '/api/assets/update', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: JSON.stringify({ id: 'MISSING', name: 'X', placedInServiceDate: '2026-01-01', cost: '1' }),
      });
      assert.equal(missingUpdate.status, 400);

      assert.equal((await fetch(ui.url + '/api/unknown-mutation', { method: 'POST' })).status, 404);

      const adapter = createFixedAssetsModuleAdapter(context);
      adapter.store.addAsset(assetFromFields({
        id: 'RE-9', name: 'Shop', placedInServiceDate: '2019-05-01', cost: '180000', propertyClass: '39',
      }));
      adapter.store.recordExchange1031({
        relinquishedAssetId: 'RE-9', replacementAssetId: 'RE-10', replacementName: 'New Shop',
        exchangeDate: '2026-04-01', fairMarketValueReceivedCents: 20_000_000n, bootReceivedCents: 0n, bootPaidCents: 0n,
      });
      const afterEx = await (await fetch(ui.url + '/')).text();
      assert.ok(afterEx.includes('Recorded exchanges:'));

      const readOnly = await startFixedAssetsUiServer({
        context: createStandaloneContext({ dataDir: dir, taxYear: 2026, seatRole: 'read-only' }),
        port: 0,
      });
      try {
        const ro = await (await fetch(readOnly.url + '/')).text();
        assert.ok(ro.includes('disposals and exchanges are disabled'));
      } finally {
        await readOnly.close();
      }

      const assets = adapter.store.listAssets();
      assert.ok(renderForm4562Html(generateForm4562(assets, 2026)).includes('Part V listed property'));
      assert.ok(renderForm4797Html(generateForm4797(assets, 2026)).includes('Form 4797'));
      assert.ok(renderGlHtml(buildGlSyncBatch(assets, 2026, 'gaap')).includes('General ledger export'));

      assert.throws(() => adapter.store.updateAsset('RE-10', { ...adapter.store.getAsset('RE-10')!, id: 'OTHER' }), FixedAssetError);
      assert.throws(() => adapter.store.updateAsset('NOPE', adapter.store.getAsset('RE-10')!), FixedAssetError);
      assert.throws(() => adapter.store.removeAsset('NOPE'), FixedAssetError);
      adapter.store.addAsset(assetFromFields({
        id: 'P-1', name: 'Pump', placedInServiceDate: '2024-01-01', cost: '5000', propertyClass: '5',
      }));
      assert.throws(() => adapter.store.recordDisposal('P-1', {
        disposedDate: '2026-01-01', proceedsCents: 0n, sellingExpensesCents: 0n, disposedPortionBps: 0n, reason: 'sale',
      }), FixedAssetError);

      const iconStatus = await new Promise<number>((resolveStatus) => {
        const server = createServer((_req, res) => { sendIcon(res, null); });
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
          void fetch('http://127.0.0.1:' + String(port) + '/').then((r) => {
            server.close();
            resolveStatus(r.status);
          });
        });
      });
      assert.equal(iconStatus, 404);
      assert.equal(loadCrownIcon() !== null, true);

      const huge = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: 'x'.repeat(1024 * 1024 + 10),
      });
      assert.equal(huge.status, 400);

      const csvDenied = await fetch(ui.url + '/api/import-csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv: 'name,cost\nA,1\n' }),
      });
      assert.equal(csvDenied.status, 403);
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
