/**
 * Local loopback HTTP server (127.0.0.1 only) for Sovereign Fixed Assets UI & JSON API.
 * Zero telemetry, zero external network calls, RBAC-aware via SuiteContextState.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FixedAssetError } from '../core/errors.ts';
import { parseMoneyToCents } from '../core/money.ts';
import type { AssetRecord, BookType, PropertyClass } from '../engine/types.ts';
import {
  createFixedAssetsModuleAdapter,
  FIXED_ASSETS_MODULE_MANIFEST,
  type SuiteContextState,
} from '../module/contract.ts';
import { renderDashboardHtml } from './views.ts';

const VALID_BOOKS = new Set<BookType>(['federal-tax', 'gaap', 'amt', 'state']);
const MAX_BODY_BYTES = 1024 * 1024;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_SEE_OTHER = 303;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_INTERNAL_ERROR = 500;

/** Running local UI server handle. */
export interface FixedAssetsUiServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

/** Start the local Sovereign Fixed Assets Web UI bound strictly to 127.0.0.1. */
export async function startFixedAssetsUiServer(options: {
  readonly context: SuiteContextState;
  readonly port?: number;
}): Promise<FixedAssetsUiServer> {
  const adapter = createFixedAssetsModuleAdapter(options.context);
  adapter.store.init();
  const iconBytes = loadCrownIcon();

  const server: Server = createServer((req, res) => {
    void handleRequest(req, res, adapter, iconBytes);
  });

  const requestedPort = options.port ?? 0;
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, '127.0.0.1', () => { resolveListen(); });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr !== null ? addr.port : requestedPort;
  return {
    url: `http://127.0.0.1:${actualPort}`,
    port: actualPort,
    close: () => new Promise<void>((done, failClose) => {
      server.close((err) => { if (err) failClose(err); else done(); });
    }),
  };
}

function parseBookParam(url: URL): BookType {
  const raw = url.searchParams.get('book') ?? 'federal-tax';
  return VALID_BOOKS.has(raw as BookType) ? (raw as BookType) : 'federal-tax';
}

type Adapter = ReturnType<typeof createFixedAssetsModuleAdapter>;

const GET_API_HANDLERS: ReadonlyMap<string, (url: URL, adapter: Adapter) => unknown> = new Map<string, (url: URL, adapter: Adapter) => unknown>([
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
  adapter: Adapter,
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
  adapter: Adapter,
  iconBytes: Buffer | null,
): Promise<void> {
  try {
    await dispatchHttp(req, res, adapter, iconBytes);
  } catch (err) {
    const status = err instanceof FixedAssetError ? HTTP_BAD_REQUEST : HTTP_INTERNAL_ERROR;
    sendJson(res, status, { error: err instanceof Error ? err.message : String(err) });
  }
}

function renderHome(url: URL, res: ServerResponse, adapter: Adapter): void {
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
  adapter: Adapter,
): Promise<void> {
  const method = req.method ?? 'GET';
  if (method === 'POST' && url.pathname === '/api/assets') {
    await handleAddAssetPost(req, res, adapter);
    return;
  }
  const handler = method === 'GET' ? GET_API_HANDLERS.get(url.pathname) : undefined;
  if (handler !== undefined) {
    sendJson(res, HTTP_OK, handler(url, adapter));
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: `Not found: ${url.pathname}` });
}

function fieldOf(fields: Readonly<Record<string, string>>, key: string, fallback = ''): string {
  return (fields[key] ?? fallback).trim();
}

async function handleAddAssetPost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: Adapter,
): Promise<void> {
  const raw = await readBody(req);
  const isJson = (req.headers['content-type'] ?? '').includes('application/json');
  const fields = isJson
    ? (JSON.parse(raw) as Record<string, string>)
    : Object.fromEntries(new URLSearchParams(raw).entries());

  const cls = Number(fieldOf(fields, 'propertyClass', '5')) as PropertyClass;
  const record: AssetRecord = {
    id: fieldOf(fields, 'id'),
    name: fieldOf(fields, 'name'),
    category: 'machinery-equipment',
    placedInServiceDate: fieldOf(fields, 'placedInServiceDate'),
    costCents: parseMoneyToCents(fieldOf(fields, 'cost', '0')),
    propertyClass: cls,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: parseMoneyToCents(fieldOf(fields, 'sec179', '0')),
    bonusOptOut: false,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: Math.ceil(cls), salvageValueCents: 0n },
  };
  adapter.store.addAsset(record, adapter.context.activeSeatRole);
  if (isJson) {
    sendJson(res, HTTP_CREATED, { created: record });
    return;
  }
  res.writeHead(HTTP_SEE_OTHER, { location: '/' });
  res.end();
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new FixedAssetError('INVALID_INPUT', 'Request body exceeds 1 MiB limit'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { resolveBody(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', rejectBody);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const json = JSON.stringify(payload, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
  res.end(json + '\n');
}

function sendIcon(res: ServerResponse, iconBytes: Buffer | null): void {
  if (iconBytes === null) {
    res.writeHead(HTTP_NOT_FOUND);
    res.end();
    return;
  }
  res.writeHead(HTTP_OK, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' });
  res.end(iconBytes);
}

function loadCrownIcon(): Buffer | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', '..', 'media', 'icon.png'),
    join(process.cwd(), 'media', 'icon.png'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return readFileSync(p);
  }
  return null;
}
