/**
 * HTTP body, JSON, icon, and asset-create helpers for the local Fixed Assets UI.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FixedAssetError } from '../core/errors.ts';
import { parseMoneyToCents } from '../core/money.ts';
import { parseMacrsClassInputDetailed } from '../engine/asset-validation.ts';
import type { AssetCategory, AssetRecord, PropertyClass } from '../engine/types.ts';
import type { createFixedAssetsModuleAdapter } from '../module/contract.ts';
import { csrfFromBody, mutationCsrfDenied } from './csrf.ts';
import { importCsvFromUiBody } from './import-api.ts';

/** Shared adapter type for UI request handlers. */
export type UiAdapter = ReturnType<typeof createFixedAssetsModuleAdapter>;

const MAX_BODY_BYTES = 1024 * 1024;
const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_SEE_OTHER = 303;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const ICON_CACHE_SECONDS = 3600;

/** CSRF and origin context for local UI mutations. */
export interface UiMutationContext {
  readonly csrfToken: string;
  readonly origin: string;
}

/** Read a request body, failing closed above the 1 MiB cap. */
export function readBody(req: IncomingMessage): Promise<string> {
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

/** Write a JSON response, serializing bigint values as decimal strings. */
export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const json = JSON.stringify(payload, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
  res.end(json + '\n');
}

/** Serve the crown PNG or 404 when the asset is missing. */
export function sendIcon(res: ServerResponse, iconBytes: Buffer | null): void {
  if (iconBytes === null) {
    res.writeHead(HTTP_NOT_FOUND);
    res.end();
    return;
  }
  res.writeHead(HTTP_OK, { 'content-type': 'image/png', 'cache-control': `public, max-age=${String(ICON_CACHE_SECONDS)}` });
  res.end(iconBytes);
}

/** Read media/icon.png from dist-relative or cwd locations. */
export function loadCrownIcon(): Buffer | null {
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

/** Create an asset from a JSON or form POST body. */
export async function handleAddAssetPost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  const raw = await readBody(req);
  const denied = mutationCsrfDenied(req, mutation.origin, mutation.csrfToken, csrfFromBody(raw, req.headers['content-type']));
  if (denied !== null) {
    sendJson(res, HTTP_FORBIDDEN, { error: denied });
    return;
  }
  const isJson = (req.headers['content-type'] ?? '').includes('application/json');
  const fields = isJson
    ? (JSON.parse(raw) as Record<string, string>)
    : Object.fromEntries(new URLSearchParams(raw).entries());
  const record = assetFromFields(fields);
  adapter.store.addAsset(record, adapter.context.activeSeatRole);
  if (isJson) {
    sendJson(res, HTTP_CREATED, { created: record });
    return;
  }
  res.writeHead(HTTP_SEE_OTHER, { location: '/' });
  res.end();
}

function assetFromFields(fields: Readonly<Record<string, string>>): AssetRecord {
  const parsed = parseMacrsClassInputDetailed(fieldOf(fields, 'propertyClass', '5'));
  const str = parsed.isShortTermRental;
  return {
    id: fieldOf(fields, 'id'),
    name: fieldOf(fields, 'name'),
    category: uiCategoryForClass(parsed.propertyClass, str),
    placedInServiceDate: fieldOf(fields, 'placedInServiceDate'),
    costCents: parseMoneyToCents(fieldOf(fields, 'cost', '0')),
    propertyClass: parsed.propertyClass,
    ...(str ? { isShortTermRental: true, assetClass: 'str-39' as const } : {}),
    taxMethod: 'macrs-gds',
    sec179RequestedCents: parseMoneyToCents(fieldOf(fields, 'sec179', '0')),
    bonusOptOut: false,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: Math.ceil(parsed.propertyClass), salvageValueCents: 0n },
  };
}

function uiCategoryForClass(propertyClass: PropertyClass, str: boolean): AssetCategory {
  if (str || propertyClass === NONRESIDENTIAL_CLASS) return 'commercial-building';
  if (propertyClass === RESIDENTIAL_CLASS) return 'residential-building';
  return 'machinery-equipment';
}

function fieldOf(fields: Readonly<Record<string, string>>, key: string, fallback = ''): string {
  return (fields[key] ?? fallback).trim();
}

/** Import a CSV payload after CSRF and same-origin checks. */
export async function handleImportCsvPost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  const raw = await readBody(req);
  const denied = mutationCsrfDenied(req, mutation.origin, mutation.csrfToken, csrfFromBody(raw, req.headers['content-type']));
  if (denied !== null) {
    sendJson(res, HTTP_FORBIDDEN, { error: denied });
    return;
  }
  sendJson(res, HTTP_CREATED, importCsvFromUiBody(raw, adapter.store, adapter.context));
}
