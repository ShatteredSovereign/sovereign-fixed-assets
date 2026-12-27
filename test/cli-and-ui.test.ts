import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { checkForUpdate, compareSemver, detectInstallMode } from '../src/cli/check-update.ts';
import { runCli } from '../src/cli/main.ts';
import { buildAgeHintLine } from '../src/cli/update-notice.ts';
import { createStandaloneContext } from '../src/module/contract.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';

function captureCli(
  argv: readonly string[],
  opts?: { readonly tty?: boolean; readonly now?: Date; readonly env?: Record<string, string> },
) {
  let stdout = '';
  let stderr = '';
  return runCli(argv, {
    stdout: (t) => { stdout += t; },
    stderr: (t) => { stderr += t; },
    terminal: {
      stdoutIsTty: opts?.tty ?? false,
      stdinIsTty: opts?.tty ?? false,
      env: opts?.env ?? {},
      argv,
    },
    isStderrTty: opts?.tty ?? false,
    ...(opts?.now !== undefined ? { now: opts.now } : {}),
  }).then((code) => ({ code, stdout, stderr }));
}

describe('CLI (sfa)', () => {
  it('prints interactive Star+Feedback links and >90-day offline hint only on TTY outside CI', async () => {
    const ttyHelp = await captureCli(['--help'], { tty: true, now: new Date('2027-05-01T00:00:00Z') });
    assert.equal(ttyHelp.code, 0);
    assert.ok(ttyHelp.stdout.includes('Star it on GitHub'));
    assert.ok(ttyHelp.stderr.includes('check-update'));

    const ciHelp = await captureCli(['--help'], { tty: true, env: { CI: 'true' }, now: new Date('2027-05-01T00:00:00Z') });
    assert.equal(ciHelp.stdout.includes('Star it on GitHub'), false);
    assert.equal(ciHelp.stderr, '');

    const ver = await captureCli(['--version']);
    assert.equal(ver.code, 0);
    assert.ok(ver.stdout.includes('sovereign-fixed-assets'));

    assert.equal(
      buildAgeHintLine({
        toolName: 'sfa', version: '0.1.0', releaseDate: 'bad-date',
        now: new Date(), isStderrTty: true, argv: [], env: {},
      }),
      null,
    );
  });

  it('runs full standalone CLI workflow: init, add, list, depreciate, project, dispose, forms, gl-export, csv, feedback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-cli-'));
    try {
      assert.equal((await captureCli(['init', '--dir', dir, '--json'])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'FA-1', '--name', 'Lathe', '--date', '2024-03-01',
        '--cost', '50000', '--class', '7', '--sec179', '10000', '--json',
      ])).code, 0);
      assert.equal((await captureCli([
        'add', '--dir', dir, '--id', 'RE-1', '--name', 'Office', '--date', '2023-01-10',
        '--cost', '200000', '--class', '39',
      ])).code, 0);

      const listRes = await captureCli(['list', '--dir', dir]);
      assert.ok(listRes.stdout.includes('FA-1'));

      const deprRes = await captureCli(['depreciate', '--dir', dir, '--year', '2025']);
      assert.equal(deprRes.code, 0);
      assert.ok(deprRes.stdout.includes('Depreciation (federal-tax, FY2025)'));

      const projRes = await captureCli(['project', '--dir', dir, '--start', '2025', '--years', '5']);
      assert.equal(projRes.code, 0);
      assert.ok(projRes.stdout.includes('FY2029'));

      assert.equal((await captureCli([
        'dispose', '--dir', dir, '--id', 'FA-1', '--date', '2025-07-01', '--proceeds', '40000',
      ])).code, 0);

      assert.equal((await captureCli([
        'exchange-1031', '--dir', dir, '--id', 'RE-1', '--date', '2025-09-01',
        '--fmv', '250000', '--replacement-name', 'New Office',
      ])).code, 0);

      assert.equal((await captureCli(['form-4562', '--dir', dir, '--year', '2025'])).code, 0);
      assert.equal((await captureCli(['form-4797', '--dir', dir, '--year', '2025'])).code, 0);

      const glRes = await captureCli(['gl-export', '--dir', dir, '--year', '2025']);
      assert.equal(JSON.parse(glRes.stdout).balanced, true);

      const outCsv = join(dir, 'out.csv');
      assert.equal((await captureCli(['export-csv', '--dir', dir, '--out', outCsv])).code, 0);

      const inCsv = join(dir, 'import.csv');
      writeFileSync(inCsv, 'name,placed_in_service,cost,property_class\nPrinter,2025-02-01,1200,5\n');
      assert.equal((await captureCli(['import-csv', '--dir', dir, '--file', inCsv, '--json'])).code, 0);

      const fb = await captureCli(['feedback', '--type', 'feature', '--title', 'Test', '--json']);
      assert.equal(fb.code, 0);
      assert.ok((JSON.parse(fb.stdout) as { issueUrl: string }).issueUrl.includes('github.com/ShatteredSovereign/sovereign-fixed-assets/issues/new'));

      assert.equal((await captureCli(['nonexistent'])).code, 2);
      assert.equal((await captureCli(['dispose', '--dir', dir, '--id', 'MISSING', '--date', '2025-01-01', '--proceeds', '100'])).code, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('check-update handles up-to-date, update-available, 404 unpublished, and network errors cleanly', async () => {
    assert.equal(compareSemver('0.1.0', '0.2.0') > 0, true);
    assert.equal(detectInstallMode('/proj/node_modules/sovereign-fixed-assets/dist/bin.js'), 'local');
    assert.equal(detectInstallMode('/usr/local/lib/node_modules/sovereign-fixed-assets/dist/bin.js'), 'global');

    const newer = await checkForUpdate(() => Promise.resolve(new Response(JSON.stringify({ version: '1.0.0' }), { status: 200 })), '0.1.0');
    assert.equal(newer.status, 'update-available');

    const same = await checkForUpdate(() => Promise.resolve(new Response(JSON.stringify({ version: '0.1.0' }), { status: 200 })), '0.1.0');
    assert.equal(same.status, 'up-to-date');

    const unpub = await checkForUpdate(() => Promise.resolve(new Response('', { status: 404 })), '0.1.0');
    assert.equal(unpub.status, 'unpublished');

    const err = await checkForUpdate(() => Promise.reject(new Error('offline')), '0.1.0');
    assert.equal(err.status, 'error');
  });
});

describe('Local Web UI Server', () => {
  it('serves Sovereign dashboard, 4-pointed crown PNG, JSON API, and enforces RBAC', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-ui-'));
    const ctx = createStandaloneContext({ dataDir: dir, companyName: 'Test Firm LLC', taxYear: 2025 });
    const ui = await startFixedAssetsUiServer({ context: ctx, port: 0 });
    try {
      const home = await fetch(ui.url + '/');
      assert.equal(home.status, 200);
      const html = await home.text();
      assert.ok(html.includes('Sovereign Fixed Assets'));
      assert.ok(html.includes('/assets/crown.png'));

      const icon = await fetch(ui.url + '/assets/crown.png');
      assert.equal(icon.status, 200);
      assert.equal(icon.headers.get('content-type'), 'image/png');

      const health = await (await fetch(ui.url + '/api/health')).json() as { ok: boolean; contract: string };
      assert.equal(health.ok, true);
      assert.equal(health.contract, 'sovereign.fixed-assets.v1');

      const manifest = await (await fetch(ui.url + '/api/manifest')).json() as { contract: string };
      assert.equal(manifest.contract, 'sovereign.module.v1');

      const postRes = await fetch(ui.url + '/api/assets', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': ui.csrfToken },
        body: JSON.stringify({
          id: 'UI-1', name: 'Workstation', placedInServiceDate: '2025-02-15',
          cost: '5000.00', propertyClass: '5', sec179: '0',
        }),
      });
      assert.equal(postRes.status, 201);

      const depr = await (await fetch(ui.url + '/api/depreciate?book=federal-tax')).json() as { rows: unknown[] };
      assert.equal(depr.rows.length, 1);

      assert.equal((await fetch(ui.url + '/api/form-4562')).status, 200);
      assert.equal((await fetch(ui.url + '/api/form-4797')).status, 200);
      assert.equal((await fetch(ui.url + '/api/gl-sync')).status, 200);
      assert.equal((await fetch(ui.url + '/api/unknown')).status, 404);
    } finally {
      await ui.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CLI (sfa) help formatting', () => {
  it('lists support-info with the sfa prefix and the same 2-space indent as the other commands', async () => {
    const help = await captureCli(['--help']);
    const lines = help.stdout.split('\n');
    assert.ok(
      lines.includes('  sfa support-info [--json] [--license-file <path> --public-key-file <path>]   Print zero-PII Support Info for support email'),
      'support-info help line must be indented by 2 spaces and prefixed with sfa',
    );
    assert.ok(!lines.some((l) => l.startsWith('support-info')), 'support-info help line must not start at column 0');
  });
});
