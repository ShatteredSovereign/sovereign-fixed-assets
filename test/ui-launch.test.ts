import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli/main.ts';
import { closeActiveUiServer, cmdExportCsv, cmdImportCsv } from '../src/cli/workspace-commands.ts';
import { assertLoopbackHost, holdUiUntilStop, openUiInBrowser, parseUiLaunchOptions } from '../src/cli/ui-launch.ts';
import { FixedAssetError } from '../src/core/errors.ts';
import { startFixedAssetsUiServer } from '../src/ui/server.ts';
import { createStandaloneContext } from '../src/module/contract.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('sfa ui launcher hardening', () => {
  it('accepts loopback --host and fails closed on non-loopback binds', async () => {
    assert.equal(assertLoopbackHost('127.0.0.1'), '127.0.0.1');
    assert.equal(assertLoopbackHost('localhost'), '127.0.0.1');
    assert.equal(assertLoopbackHost('::1'), '::1');
    assert.throws(() => assertLoopbackHost('0.0.0.0'), FixedAssetError);
    assert.throws(() => parseUiLaunchOptions(new Map([['host', '192.168.1.10']])), FixedAssetError);
    assert.throws(() => parseUiLaunchOptions(new Map([['port', '99999']])), FixedAssetError);
    assert.throws(() => parseUiLaunchOptions(new Map([['port', 'abc']])), FixedAssetError);
    assert.equal(parseUiLaunchOptions(new Map()).host, '127.0.0.1');
    assert.equal(parseUiLaunchOptions(new Map()).port, 4562);
    await holdUiUntilStop({ holdUntilStop: () => Promise.resolve() });
    const spawned: string[] = [];
    await openUiInBrowser('http://127.0.0.1:4562', { spawnBrowser: (url) => { spawned.push(url); } });
    assert.deepEqual(spawned, ['http://127.0.0.1:4562']);
    await openUiInBrowser('http://127.0.0.1:4562');
    const pending = holdUiUntilStop();
    process.emit('SIGTERM');
    await pending;
    await closeActiveUiServer();

    const dir = mkdtempSync(join(tmpdir(), 'sfa-ui-host-'));
    try {
      const ui = await startFixedAssetsUiServer({
        context: createStandaloneContext({ dataDir: dir, taxYear: 2025 }),
        port: 0,
        host: '127.0.0.1',
      });
      try {
        assert.ok(ui.url.startsWith('http://127.0.0.1:'));
        assert.equal((await fetch(ui.url + '/api/health')).status, 200);
      } finally {
        await ui.close();
      }
      await assert.rejects(
        () => startFixedAssetsUiServer({
          context: createStandaloneContext({ dataDir: dir, taxYear: 2025 }),
          port: 0,
          host: '0.0.0.0',
        }),
        FixedAssetError,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('honors --open through the injectable opener and --host/--port flags', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-ui-open-'));
    const opened: string[] = [];
    try {
      let stdout = '';
      const code = await runCli(['ui', '--dir', dir, '--host', '127.0.0.1', '--port', '0', '--open'], {
        stdout: (t) => { stdout += t; },
        stderr: () => {},
        holdUi: true,
        openUrl: (url) => { opened.push(url); },
        holdUntilStop: async () => {
          const health = await fetch((opened[0] ?? '') + '/api/health');
          assert.equal(health.status, 200);
        },
      });
      assert.equal(code, 0);
      assert.equal(opened.length, 1);
      assert.ok(opened[0]?.startsWith('http://127.0.0.1:'));
      assert.ok(stdout.includes('Sovereign Fixed Assets UI running'));

      let noOpenOut = '';
      const noOpen = await runCli(['ui', '--dir', dir, '--host', 'localhost', '--port', '0', '--year', '2025'], {
        stdout: (t) => { noOpenOut += t; },
        stderr: () => {},
        holdUi: true,
        holdUntilStop: () => Promise.resolve(),
      });
      assert.equal(noOpen, 0);
      assert.ok(noOpenOut.includes('http://127.0.0.1:'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exports CSV with and without --out and imports with text status', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-csv-cmd-'));
    try {
      const csvPath = join(dir, 'in.csv');
      writeFileSync(csvPath, 'name,placed_in_service,cost\nLamp,2025-02-01,250\n');
      const imported = cmdImportCsv(new Map([['dir', dir], ['file', csvPath]]));
      assert.ok(imported.includes('Imported 1'));
      const exported = cmdExportCsv(new Map([['dir', dir]]));
      assert.ok(exported.includes('Lamp'));
      const outPath = join(dir, 'out.csv');
      const wrote = cmdExportCsv(new Map([['dir', dir], ['out', outPath]]));
      assert.ok(wrote.includes(outPath));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stays running when launched detached without a TTY and stdin EOF', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sfa-ui-detach-'));
    const child = spawn(process.execPath, ['--experimental-strip-types', join(root, 'src/cli/bin.ts'), 'ui', '--dir', dir, '--host', '127.0.0.1', '--port', '0'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      const url = await readUiUrl(child, child.stdout);
      assert.equal(child.exitCode, null);
      const health = await fetch(url + '/api/health');
      assert.equal(health.status, 200);
    } finally {
      child.kill('SIGTERM');
      await onceExit(child);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unknown ui hosts through the CLI', async () => {
    let stderr = '';
    const code = await runCli(['ui', '--host', '0.0.0.0', '--port', '0'], {
      stdout: () => {},
      stderr: (t) => { stderr += t; },
    });
    assert.equal(code, 1);
    assert.ok(stderr.includes('loopback-only'));
  });
});

function onceExit(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolveExit) => {
    if (child.exitCode !== null) {
      resolveExit();
      return;
    }
    child.once('exit', () => { resolveExit(); });
  });
}

function readUiUrl(child: ReturnType<typeof spawn>, stdout: NodeJS.ReadableStream | null): Promise<string> {
  return new Promise((resolveUrl, rejectUrl) => {
    if (stdout === null) {
      rejectUrl(new Error('missing stdout'));
      return;
    }
    let buf = '';
    child.once('exit', () => { rejectUrl(new Error('UI exited before URL: ' + buf)); });
    stdout.on('data', (chunk: Buffer | string) => {
      buf += String(chunk);
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(buf);
      if (match !== null) resolveUrl(match[0]);
    });
  });
}
