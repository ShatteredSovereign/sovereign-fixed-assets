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
  type SuiteContextState,
} from '../module/contract.ts';
import { handleAddAssetPost, loadCrownIcon, readBody, sendIcon, sendJson, type UiAdapter } from './http-io.ts';
import { importCsvFromUiBody } from './import-api.ts';
import { renderDashboardHtml } from './views.ts';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

const VALID_BOOKS = new Set<BookType>(['federal-tax', 'gaap', 'amt', 'state']);
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_INTERNAL_ERROR = 500;

/** Running local UI server handle. */
export interface FixedAssetsUiServer {
  readonly url: string;
  readonly port: number;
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
}): Promise<FixedAssetsUiServer> {
  const adapter = createFixedAssetsModuleAdapter(options.context);
  adapter.store.init();
  const iconBytes = loadCrownIcon();
  const host = assertLoopbackHost(options.host ?? '127.0.0.1');
  const server: Server = createServer((req, res) => {
    void handleRequest(req, res, adapter, iconBytes);
  });
  const requestedPort = options.port ?? 0;
  await listenLoopback(server, requestedPort, host);
  return uiServerHandle(server, host, boundPort(server, requestedPort));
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

function uiServerHandle(server: Server, host: string, port: number): FixedAssetsUiServer {
  const urlHost = host === '::1' ? '[::1]' : host;
  return {
    url: `http://${urlHost}:${String(port)}`,
    port,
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
  ['/api/gl-sync', (_u, a) => a.exportGlBatch('gaap')],
]);

async function dispatchHttp(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  iconBytes: Buffer | null,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const method = req.method ?? 'GET';
  if (method === 'GET' && url.pathname === '/assets/crown.png') {
    sendIcon(res, iconBytes);
    return;
  }
  if (method === 'GET' && url.pathname === '/') {
    renderHome(url, res, adapter);
    return;
  }
  await routeApi(req, res, url, adapter);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  iconBytes: Buffer | null,
): Promise<void> {
  try {
    await dispatchHttp(req, res, adapter, iconBytes);
  } catch (err) {
    const status = err instanceof FixedAssetError ? HTTP_BAD_REQUEST : HTTP_INTERNAL_ERROR;
    sendJson(res, status, { error: err instanceof Error ? err.message : String(err) });
  }
}

function renderHome(url: URL, res: ServerResponse, adapter: UiAdapter): void {
  const book = parseBookParam(url);
  const html = renderDashboardHtml({
    context: adapter.context,
    storageDir: adapter.store.moduleDir,
    book,
    assets: adapter.store.listAssets(),
    schedule: adapter.runDepreciation(book),
    form4562: adapter.form4562(),
    form4797: adapter.form4797(),
  });
  res.writeHead(HTTP_OK, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
  res.end(html);
}

async function routeApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  adapter: UiAdapter,
): Promise<void> {
  const method = req.method ?? 'GET';
  if (method === 'POST' && url.pathname === '/api/assets') {
    await handleAddAssetPost(req, res, adapter);
    return;
  }
  if (method === 'POST' && url.pathname === '/api/import-csv') {
    const raw = await readBody(req);
    sendJson(res, HTTP_CREATED, importCsvFromUiBody(raw, adapter.store, adapter.context));
    return;
  }
  const handler = method === 'GET' ? GET_API_HANDLERS.get(url.pathname) : undefined;
  if (handler !== undefined) {
    sendJson(res, HTTP_OK, handler(url, adapter));
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: `Not found: ${url.pathname}` });
}
