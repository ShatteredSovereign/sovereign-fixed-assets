/**
 * Local loopback HTTP server (127.0.0.1 only) for Sovereign Fixed Assets UI & JSON API.
 * Zero telemetry, zero external network calls, RBAC-aware via SuiteContextState.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fail, FixedAssetError } from '../core/errors.ts';
import type { BookType } from '../engine/types.ts';
import {
  createFixedAssetsModuleAdapter,
  FIXED_ASSETS_MODULE_MANIFEST,
  resolveFixedAssetsBaseDir,
  type SuiteContextState,
} from '../module/contract.ts';
import { getActiveLicenseStatus } from '../support/license-store.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { createCsrfToken } from './csrf.ts';
import { glAccountsFromQuery } from './gl-sync-query.ts';
import { handleAddAssetPost, handleImportCsvPost, loadCrownIcon, sendIcon, sendJson, type UiAdapter, type UiMutationContext } from './http-io.ts';
import { handleLicenseDelete, handleLicenseGet, handleLicensePost, type LicenseRouteContext } from './license-routes.ts';
import { renderDashboardHtml } from './views.ts';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

const VALID_BOOKS = new Set<BookType>(['federal-tax', 'gaap', 'amt', 'state']);
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_INTERNAL_ERROR = 500;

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
    void handleRequest(req, res, ctx);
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

interface UiRuntime {
  readonly csrfToken: string;
  readonly licensePublicKey: string | null;
  readonly dataDir: string;
  origin: string;
}

interface UiServeContext {
  readonly adapter: UiAdapter;
  readonly iconBytes: Buffer | null;
  readonly runtime: UiRuntime;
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

function parseBookParam(url: URL): BookType {
  const raw = url.searchParams.get('book') ?? 'federal-tax';
  return VALID_BOOKS.has(raw as BookType) ? (raw as BookType) : 'federal-tax';
}

const GET_API_HANDLERS: ReadonlyMap<string, (url: URL, adapter: UiAdapter) => unknown> = new Map<string, (url: URL, adapter: UiAdapter) => unknown>([
  ['/api/health', () => ({ ok: true, contract: FIXED_ASSETS_MODULE_MANIFEST.moduleContractTag })],
  ['/api/manifest', () => FIXED_ASSETS_MODULE_MANIFEST],
  ['/api/assets', (_u, a) => ({ assets: a.store.listAssets() })],
  ['/api/depreciate', (u, a) => a.runDepreciation(parseBookParam(u))],
  ['/api/form-4562', (_u, a) => a.form4562()],
  ['/api/form-4797', (_u, a) => a.form4797()],
  ['/api/gl-sync', (u, a) => a.exportGlBatch('gaap', 'obbba', glAccountsFromQuery(u))],
]);

function mutationCtx(runtime: UiRuntime): UiMutationContext {
  return { csrfToken: runtime.csrfToken, origin: runtime.origin };
}

function licenseCtx(runtime: UiRuntime): LicenseRouteContext {
  return {
    csrfToken: runtime.csrfToken,
    origin: runtime.origin,
    licensePublicKey: runtime.licensePublicKey,
    dataDir: runtime.dataDir,
  };
}

async function dispatchHttp(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UiServeContext,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const method = req.method ?? 'GET';
  if (method === 'GET' && url.pathname === '/assets/crown.png') {
    sendIcon(res, ctx.iconBytes);
    return;
  }
  if (method === 'GET' && url.pathname === '/') {
    renderHome(url, res, ctx);
    return;
  }
  await routeApi(req, res, url, ctx);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UiServeContext,
): Promise<void> {
  try {
    await dispatchHttp(req, res, ctx);
  } catch (err) {
    const status = err instanceof FixedAssetError ? HTTP_BAD_REQUEST : HTTP_INTERNAL_ERROR;
    sendJson(res, status, { error: err instanceof Error ? err.message : String(err) });
  }
}

function renderHome(url: URL, res: ServerResponse, ctx: UiServeContext): void {
  const book = parseBookParam(url);
  const html = renderDashboardHtml({
    context: ctx.adapter.context,
    storageDir: ctx.adapter.store.moduleDir,
    book,
    assets: ctx.adapter.store.listAssets(),
    schedule: ctx.adapter.runDepreciation(book),
    form4562: ctx.adapter.form4562(),
    form4797: ctx.adapter.form4797(),
    license: {
      status: getActiveLicenseStatus(ctx.runtime.dataDir, ctx.runtime.licensePublicKey),
      csrf: ctx.runtime.csrfToken,
    },
  });
  res.writeHead(HTTP_OK, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
  res.end(html);
}

async function routeLicense(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  runtime: UiRuntime,
): Promise<boolean> {
  if (method === 'GET') {
    handleLicenseGet(res, licenseCtx(runtime));
    return true;
  }
  if (method === 'POST') {
    await handleLicensePost(req, res, licenseCtx(runtime));
    return true;
  }
  if (method === 'DELETE') {
    await handleLicenseDelete(req, res, licenseCtx(runtime));
    return true;
  }
  return false;
}

async function routePostApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: UiServeContext,
): Promise<boolean> {
  if (url.pathname === '/api/assets') {
    await handleAddAssetPost(req, res, ctx.adapter, mutationCtx(ctx.runtime));
    return true;
  }
  if (url.pathname === '/api/import-csv') {
    await handleImportCsvPost(req, res, ctx.adapter, mutationCtx(ctx.runtime));
    return true;
  }
  return false;
}

async function routeApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: UiServeContext,
): Promise<void> {
  const method = req.method ?? 'GET';
  if (url.pathname === '/api/license' && await routeLicense(req, res, method, ctx.runtime)) return;
  if (method === 'POST' && await routePostApi(req, res, url, ctx)) return;
  const handler = method === 'GET' ? GET_API_HANDLERS.get(url.pathname) : undefined;
  if (handler !== undefined) {
    sendJson(res, HTTP_OK, handler(url, ctx.adapter));
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: `Not found: ${url.pathname}` });
}
