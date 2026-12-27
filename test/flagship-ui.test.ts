import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { describe, it } from 'node:test';
import { createFixedAssetsModuleAdapter, createStandaloneContext, renderDashboardHtml, startFixedAssetsUiServer } from '../src/index.ts';
import { renderClientScript, THEME_BOOT_SCRIPT } from '../src/ui/client-script.ts';

function seeded(role: 'owner' | 'read-only' = 'owner') {
  const dir = mkdtempSync(join(tmpdir(), 'sfa-flagship-'));
  const context = createStandaloneContext({ dataDir: dir, companyName: 'Bayou <Assets> LLC', taxYear: 2025, seatRole: role });
  const adapter = createFixedAssetsModuleAdapter(context);
  adapter.store.init();
  return { dir, context, adapter };
}

function render(seed: ReturnType<typeof seeded>): string {
  const { context, adapter } = seed;
  return renderDashboardHtml({
    context,
    storageDir: adapter.store.moduleDir,
    book: 'federal-tax',
    assets: adapter.store.listAssets(),
    schedule: adapter.runDepreciation('federal-tax'),
    form4562: adapter.form4562(),
    form4797: adapter.form4797(),
  });
}

describe('Flagship fixed-assets UI', () => {
  it('renders crown, themes, Ctrl+K, replay tutorial, projections, book-vs-tax, and Form 4562', () => {
    const seed = seeded();
    try {
      const html = render(seed);
      for (const needle of ['sov-emblem', '/assets/crown.png', 'data-theme="dark"', 'id="theme-toggle"', 'id="cmd-palette"', 'id="replay-tutorial"', 'Replay Tutorial', 'Ctrl+K', '[data-theme="light"]', 'tabular-nums', "localStorage.getItem('sov-theme')", 'sov-fixed-assets-tutorial', 'id="projection"', 'id="book-vs-tax"', 'IRS Form 4562 Summary', 'Bayou &lt;Assets&gt; LLC']) {
        assert.ok(html.includes(needle), 'missing ' + needle);
      }
      assert.ok(html.includes(THEME_BOOT_SCRIPT));
      assert.ok(html.includes('No assets to project yet.'));
      assert.ok(html.includes('No assets to compare yet.'));
      assert.ok(!html.includes('Bayou <Assets> LLC'));
    } finally {
      rmSync(seed.dir, { recursive: true, force: true });
    }
  });

  it('compares GAAP book and federal tax depreciation for stored assets', async () => {
    const seed = seeded();
    const ui = await startFixedAssetsUiServer({ context: seed.context, port: 0 });
    try {
      const created = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: JSON.stringify({ id: 'FA-1', name: 'Press <Brake>', placedInServiceDate: '2025-03-01', cost: '25000.00', propertyClass: '7', sec179: '0' }),
      });
      assert.equal(created.status, 201);
      const home = await fetch(ui.url + '/');
      assert.equal(home.status, 200);
      assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(home.headers.get('x-frame-options'), 'DENY');
      const html = await home.text();
      assert.ok(html.includes('FA-1'));
      assert.ok(html.includes('Press &lt;Brake&gt;'));
      assert.ok(html.includes('Federal Tax (MACRS)'));
      assert.ok(html.includes('data-proj-book="gaap" hidden'));
      assert.ok(html.includes('Book − Tax'));
      assert.ok(!html.includes('No assets to compare yet.'));
      const icon = await fetch(ui.url + '/assets/crown.png');
      assert.equal(icon.status, 200);
    } finally {
      await ui.close();
      rmSync(seed.dir, { recursive: true, force: true });
    }
  });

  it('keeps the read-only register message and rejects unsafe tutorial keys', () => {
    const seed = seeded('read-only');
    try {
      assert.ok(render(seed).includes('Read-only seat'));
    } finally {
      rmSync(seed.dir, { recursive: true, force: true });
    }
    assert.throws(() => renderClientScript("x'</script>"), /Invalid tutorial storage key/);
    assert.doesNotThrow(() => new Script(renderClientScript('sov-fixed-assets-tutorial')));
  });
});
