/**
 * Request routing for the local Fixed Assets UI: dashboard, workpapers, JSON API, and mutations.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { FixedAssetError } from '../core/errors.ts';
import type { BookType } from '../engine/types.ts';
import { FIXED_ASSETS_MODULE_MANIFEST } from '../module/contract.ts';
import { getActiveLicenseStatus } from '../support/license-store.ts';
import { glAccountsFromQuery } from './gl-sync-query.ts';
import { handleImportCsvPost, sendIcon, sendJson, type UiAdapter, type UiMutationContext } from './http-io.ts';
import { handleLicenseDelete, handleLicenseGet, handleLicensePost, type LicenseRouteContext } from './license-routes.ts';
import {
  handleAddAssetPost,
  handleDisposePost,
  handleExchange1031Post,
  handleRemoveAssetPost,
  handleUpdateAssetPost,
} from './mutations.ts';
import { renderDashboardHtml } from './views.ts';
import { renderForm4562Html, renderForm4797Html, renderGlHtml, renderWorkpaperPage } from './workpapers.ts';

const VALID_BOOKS = new Set<BookType>(['federal-tax', 'gaap', 'amt', 'state']);
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_SEE_OTHER = 303;
const HTTP_INTERNAL_ERROR = 500;

/** Per-process UI runtime shared by request handlers. */
export interface UiRuntime {
  readonly csrfToken: string;
  readonly licensePublicKey: string | null;
  readonly dataDir: string;
  origin: string;
}

/** Adapter, icon, and runtime bound to one UI server. */
export interface UiServeContext {
  readonly adapter: UiAdapter;
  readonly iconBytes: Buffer | null;
  readonly runtime: UiRuntime;
}

type PostHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
) => Promise<void>;

const GET_API_HANDLERS: ReadonlyMap<string, (url: URL, adapter: UiAdapter) => unknown> = new Map<string, (url: URL, adapter: UiAdapter) => unknown>([
  ['/api/health', () => ({ ok: true, contract: FIXED_ASSETS_MODULE_MANIFEST.moduleContractTag })],
  ['/api/manifest', () => FIXED_ASSETS_MODULE_MANIFEST],
  ['/api/assets', (_u, a) => ({ assets: a.store.listAssets() })],
  ['/api/depreciate', (u, a) => a.runDepreciation(parseBookParam(u))],
  ['/api/form-4562', (_u, a) => a.form4562()],
  ['/api/form-4797', (_u, a) => a.form4797()],
  ['/api/gl-sync', (u, a) => a.exportGlBatch('gaap', 'obbba', glAccountsFromQuery(u))],
]);

const POST_API_HANDLERS: ReadonlyMap<string, PostHandler> = new Map<string, PostHandler>([
  ['/api/assets', handleAddAssetPost],
  ['/api/assets/update', handleUpdateAssetPost],
  ['/api/assets/remove', handleRemoveAssetPost],
  ['/api/dispose', handleDisposePost],
  ['/api/exchange-1031', handleExchange1031Post],
  ['/api/import-csv', handleImportCsvPost],
]);

/** Dispatch one HTTP request, converting domain errors into JSON or a form redirect. */
export async function handleUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UiServeContext,
): Promise<void> {
  try {
    await dispatchHttp(req, res, ctx);
  } catch (err) {
    sendRequestError(req, res, err);
  }
}

async function dispatchHttp(req: IncomingMessage, res: ServerResponse, ctx: UiServeContext): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const method = req.method ?? 'GET';
  if (method === 'GET' && routeGet(url, res, ctx)) return;
  await routeApi(req, res, url, ctx);
}

function routeGet(url: URL, res: ServerResponse, ctx: UiServeContext): boolean {
  if (url.pathname === '/assets/crown.png') {
    sendIcon(res, ctx.iconBytes);
    return true;
  }
  if (url.pathname === '/') {
    renderHome(url, res, ctx);
    return true;
  }
  return renderWorkpaper(url, res, ctx);
}

function sendRequestError(req: IncomingMessage, res: ServerResponse, err: unknown): void {
  const status = err instanceof FixedAssetError ? HTTP_BAD_REQUEST : HTTP_INTERNAL_ERROR;
  const message = err instanceof Error ? err.message : String(err);
  const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
  if ((req.method ?? 'GET') === 'POST' && contentType.includes('application/x-www-form-urlencoded')) {
    res.writeHead(HTTP_SEE_OTHER, { location: '/?error=' + encodeURIComponent(message.slice(0, 300)) });
    res.end();
    return;
  }
  sendJson(res, status, { error: message });
}

function renderHome(url: URL, res: ServerResponse, ctx: UiServeContext): void {
  const book = parseBookParam(url);
  sendHtml(res, renderDashboardHtml({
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
    view: {
      viewId: url.searchParams.get('view') ?? '',
      editId: url.searchParams.get('edit') ?? '',
      disposeId: url.searchParams.get('dispose') ?? '',
      error: url.searchParams.get('error') ?? '',
    },
  }));
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(HTTP_OK, {
    'content-type': 'text/html; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  });
  res.end(html);
}

function renderWorkpaper(url: URL, res: ServerResponse, ctx: UiServeContext): boolean {
  if (url.pathname === '/forms/4562') {
    sendHtml(res, renderWorkpaperPage('Form 4562 workpaper', renderForm4562Html(ctx.adapter.form4562())));
    return true;
  }
  if (url.pathname === '/forms/4797') {
    sendHtml(res, renderWorkpaperPage('Form 4797 workpaper', renderForm4797Html(ctx.adapter.form4797())));
    return true;
  }
  if (url.pathname === '/forms/gl') {
    const batch = ctx.adapter.exportGlBatch('gaap', 'obbba', glAccountsFromQuery(url));
    sendHtml(res, renderWorkpaperPage('General ledger workpaper', renderGlHtml(batch)));
    return true;
  }
  return false;
}

async function routeLicense(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  runtime: UiRuntime,
): Promise<boolean> {
  const license = licenseCtx(runtime);
  if (method === 'GET') {
    handleLicenseGet(res, license);
    return true;
  }
  if (method === 'POST') {
    await handleLicensePost(req, res, license);
    return true;
  }
  if (method === 'DELETE') {
    await handleLicenseDelete(req, res, license);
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

async function routePostApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: UiServeContext,
): Promise<boolean> {
  const handler = POST_API_HANDLERS.get(url.pathname);
  if (handler === undefined) return false;
  await handler(req, res, ctx.adapter, mutationCtx(ctx.runtime));
  return true;
}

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

function parseBookParam(url: URL): BookType {
  const raw = url.searchParams.get('book') ?? 'federal-tax';
  return VALID_BOOKS.has(raw as BookType) ? (raw as BookType) : 'federal-tax';
}
