/**
 * Hardened `sfa ui` launch helpers: loopback-only bind, optional browser open,
 * and a detached hold that ignores stdin EOF.
 */
import { spawn } from 'node:child_process';
import { fail } from '../core/errors.ts';
import { assertLoopbackHost } from '../ui/server.ts';

const DEFAULT_UI_PORT = 4562;
const MAX_TCP_PORT = 65535;
const BROWSER_SPAWN_TIMEOUT_MS = 5000;

export { assertLoopbackHost };

/** Parsed `sfa ui` bind/open options. */
export interface UiLaunchOptions {
  readonly host: string;
  readonly port: number;
  readonly open: boolean;
}

/** Injectable browser opener and process-hold hooks for tests. */
export interface UiLaunchHooks {
  readonly openUrl?: (url: string) => void | Promise<void>;
  readonly holdUntilStop?: () => Promise<void>;
  readonly spawnBrowser?: (url: string) => void;
}

/** Parse --host / --port / --open from CLI flags. */
export function parseUiLaunchOptions(flags: ReadonlyMap<string, string>): UiLaunchOptions {
  const host = assertLoopbackHost(flags.get('host') ?? '127.0.0.1');
  const port = parsePort(flags.get('port') ?? String(DEFAULT_UI_PORT));
  return { host, port, open: flags.has('open') };
}

/** Open the UI URL with the platform browser helper (no extra packages). */
export async function openUiInBrowser(url: string, hooks: UiLaunchHooks = {}): Promise<void> {
  if (hooks.openUrl !== undefined) {
    await hooks.openUrl(url);
    return;
  }
  if (hooks.spawnBrowser !== undefined) {
    hooks.spawnBrowser(url);
    return;
  }
  spawnBrowser(url);
}

/** Keep the process alive without reading stdin (safe for detached / EOF launches). */
export function holdUiUntilStop(hooks: UiLaunchHooks = {}): Promise<void> {
  if (hooks.holdUntilStop !== undefined) return hooks.holdUntilStop();
  return waitForStopSignal();
}

function parsePort(raw: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > MAX_TCP_PORT) {
    fail('INVALID_INPUT', `sfa ui --port must be an integer 0-65535; got "${raw}"`);
  }
  return port;
}

function spawnBrowser(url: string): void {
  const cmd = browserCommand();
  const child = spawn(cmd.file, [...cmd.args, url], { detached: true, stdio: 'ignore', timeout: BROWSER_SPAWN_TIMEOUT_MS });
  child.on('error', () => { /* browser helper may be absent in headless environments */ });
  child.unref();
}

function browserCommand(): { readonly file: string; readonly args: readonly string[] } {
  if (process.platform === 'darwin') return { file: 'open', args: [] };
  if (process.platform === 'win32') return { file: 'cmd', args: ['/c', 'start', ''] };
  return { file: 'xdg-open', args: [] };
}

function waitForStopSignal(): Promise<void> {
  return new Promise((resolveStop) => {
    const stop = (): void => { resolveStop(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}
