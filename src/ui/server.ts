/**
 * Local loopback HTTP server (127.0.0.1 only) for Sovereign Fixed Assets UI & JSON API.
 * Zero telemetry, zero external network calls, RBAC-aware via SuiteContextState.
 */
import { createServer, type Server } from 'node:http';
import { fail } from '../core/errors.ts';
import {
  createFixedAssetsModuleAdapter,
  resolveFixedAssetsBaseDir,
  type SuiteContextState,
} from '../module/contract.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { createCsrfToken } from './csrf.ts';
import { handleUiRequest, type UiRuntime, type UiServeContext } from './http-dispatch.ts';
import { loadCrownIcon } from './http-io.ts';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

/** Running local UI server handle. */
export interface FixedAssetsUiServer {
  readonly url: string;
  readonly port: number;
  readonly csrfToken: string;
  close(): Promise<void>;
}

/** Fail closed unless host is a loopback address. localhost maps to 127.0.0.1. */
export function assertLoopbackHost(host: string): string {
  const trimmed = host.trim().toLowerCase();
  if (LOOPBACK_HOSTS.has(trimmed)) return trimmed === 'localhost' ? '127.0.0.1' : trimmed;
  fail('INVALID_INPUT', `UI host must be loopback-only (127.0.0.1); refused "${host}"`);
}

/** Start the local Sovereign Fixed Assets Web UI bound strictly to a loopback host. */
export async function startFixedAssetsUiServer(options: {
  readonly context: SuiteContextState;
  readonly port?: number;
  readonly host?: string;
  readonly licensePublicKey?: string | null;
}): Promise<FixedAssetsUiServer> {
  const adapter = createFixedAssetsModuleAdapter(options.context);
  adapter.store.init();
  const iconBytes = loadCrownIcon();
  const host = assertLoopbackHost(options.host ?? '127.0.0.1');
  const csrfToken = createCsrfToken();
  const licensePublicKey = options.licensePublicKey === undefined
    ? resolveLicensePublicKey()
    : options.licensePublicKey;
  const dataDir = resolveFixedAssetsBaseDir(options.context);
  const runtime: UiRuntime = { csrfToken, licensePublicKey, dataDir, origin: '' };
  const ctx: UiServeContext = { adapter, iconBytes, runtime };
  const server: Server = createServer((req, res) => {
    void handleUiRequest(req, res, ctx);
  });
  const requestedPort = options.port ?? 0;
  await listenLoopback(server, requestedPort, host);
  const port = boundPort(server, requestedPort);
  runtime.origin = originFor(host, port);
  return uiServerHandle(server, host, port, csrfToken);
}

function listenLoopback(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => { resolveListen(); });
  });
}

function boundPort(server: Server, requestedPort: number): number {
  const addr = server.address();
  return typeof addr === 'object' && addr !== null ? addr.port : requestedPort;
}

function originFor(host: string, port: number): string {
  const urlHost = host === '::1' ? '[::1]' : host;
  return `http://${urlHost}:${String(port)}`;
}

function uiServerHandle(server: Server, host: string, port: number, csrfToken: string): FixedAssetsUiServer {
  return {
    url: originFor(host, port),
    port,
    csrfToken,
    close: () => new Promise<void>((done, failClose) => {
      server.close((err) => { if (err) failClose(err); else done(); });
    }),
  };
}
