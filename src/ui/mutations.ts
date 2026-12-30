/**
 * CSRF-protected UI mutations: add, edit, remove, dispose, and Section 1031 exchange.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fail } from '../core/errors.ts';
import { parseMoneyToCents } from '../core/money.ts';
import type { DisposalEvent } from '../engine/types.ts';
import { csrfFromBody, mutationCsrfDenied } from './csrf.ts';
import { assetFromFields } from './asset-fields.ts';
import { fieldOf, parsePercentToBps, type UiFieldBag } from './field-bag.ts';
import {
  readBody,
  sendJson,
  type UiAdapter,
  type UiMutationContext,
} from './http-io.ts';

const HTTP_CREATED = 201;
const HTTP_OK = 200;
const HTTP_SEE_OTHER = 303;
const HTTP_FORBIDDEN = 403;
const DISPOSAL_REASONS = new Set(['sale', 'retirement', 'casualty']);

/** Handle POST /api/assets (JSON keeps 201; forms redirect home). */
export async function handleAddAssetPost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  await withMutation(req, res, mutation, (fields, isJson) => {
    const record = assetFromFields(fields);
    adapter.store.addAsset(record, adapter.context.activeSeatRole);
    finishMutation({ res, isJson, jsonStatus: HTTP_CREATED, payload: { created: record }, location: '/' });
  });
}

/** Handle POST /api/assets/update. */
export async function handleUpdateAssetPost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  await withMutation(req, res, mutation, (fields, isJson) => {
    const id = fieldOf(fields, 'id');
    const existing = adapter.store.getAsset(id);
    if (existing === null) fail('ASSET_NOT_FOUND', `Asset not found: "${id}"`);
    const record = adapter.store.updateAsset(id, assetFromFields(fields, existing), adapter.context.activeSeatRole);
    finishMutation({ res, isJson, jsonStatus: HTTP_OK, payload: { updated: record }, location: '/?view=' + encodeURIComponent(id) });
  });
}

/** Handle POST /api/assets/remove. */
export async function handleRemoveAssetPost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  await withMutation(req, res, mutation, (fields, isJson) => {
    const id = fieldOf(fields, 'id');
    adapter.store.removeAsset(id, adapter.context.activeSeatRole);
    finishMutation({ res, isJson, jsonStatus: HTTP_OK, payload: { removed: id }, location: '/' });
  });
}

/** Handle POST /api/dispose for full or partial dispositions. */
export async function handleDisposePost(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  await withMutation(req, res, mutation, (fields, isJson) => {
    const id = fieldOf(fields, 'id');
    const updated = adapter.store.recordDisposal(id, disposalFromFields(fields), adapter.context.activeSeatRole);
    finishMutation({ res, isJson, jsonStatus: HTTP_OK, payload: { disposed: updated }, location: '/#forms' });
  });
}

/** Handle POST /api/exchange-1031. */
export async function handleExchange1031Post(
  req: IncomingMessage,
  res: ServerResponse,
  adapter: UiAdapter,
  mutation: UiMutationContext,
): Promise<void> {
  await withMutation(req, res, mutation, (fields, isJson) => {
    const result = adapter.store.recordExchange1031(exchangeFromFields(fields), 'obbba', adapter.context.activeSeatRole);
    finishMutation({ res, isJson, jsonStatus: HTTP_OK, payload: result, location: '/#exchange-1031' });
  });
}

async function withMutation(
  req: IncomingMessage,
  res: ServerResponse,
  mutation: UiMutationContext,
  run: (fields: UiFieldBag, isJson: boolean) => void,
): Promise<void> {
  const raw = await readBody(req);
  const denied = mutationCsrfDenied(req, mutation.origin, mutation.csrfToken, csrfFromBody(raw, req.headers['content-type']));
  if (denied !== null) {
    sendJson(res, HTTP_FORBIDDEN, { error: denied });
    return;
  }
  const isJson = (req.headers['content-type'] ?? '').includes('application/json');
  run(withFormCheckboxDefaults(parseFields(raw, isJson), isJson), isJson);
}

function withFormCheckboxDefaults(fields: UiFieldBag, isJson: boolean): UiFieldBag {
  if (isJson) return fields;
  return { ...fields, bonusOptOut: fields['bonusOptOut'] ?? 'false' };
}

function parseFields(raw: string, isJson: boolean): UiFieldBag {
  if (!isJson) return Object.fromEntries(new URLSearchParams(raw).entries());
  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('INVALID_INPUT', 'JSON body must be an object');
  }
  return parsed as UiFieldBag;
}

function finishMutation(opts: {
  readonly res: ServerResponse;
  readonly isJson: boolean;
  readonly jsonStatus: number;
  readonly payload: unknown;
  readonly location: string;
}): void {
  if (opts.isJson) {
    sendJson(opts.res, opts.jsonStatus, opts.payload);
    return;
  }
  opts.res.writeHead(HTTP_SEE_OTHER, { location: opts.location });
  opts.res.end();
}

function disposalFromFields(fields: UiFieldBag): DisposalEvent {
  const reasonRaw = fieldOf(fields, 'reason', 'sale');
  if (!DISPOSAL_REASONS.has(reasonRaw)) fail('INVALID_INPUT', 'Disposal reason must be sale, retirement, or casualty');
  const notes = fieldOf(fields, 'notes');
  return {
    disposedDate: fieldOf(fields, 'disposedDate'),
    proceedsCents: parseMoneyToCents(fieldOf(fields, 'proceeds', '0')),
    sellingExpensesCents: parseMoneyToCents(fieldOf(fields, 'sellingExpenses', '0')),
    disposedPortionBps: parsePercentToBps(fieldOf(fields, 'portion', '100'), 'Portion disposed'),
    reason: reasonRaw as DisposalEvent['reason'],
    ...(notes.length > 0 ? { notes } : {}),
  };
}

function exchangeFromFields(fields: UiFieldBag): {
  readonly relinquishedAssetId: string;
  readonly replacementAssetId: string;
  readonly replacementName: string;
  readonly exchangeDate: string;
  readonly fairMarketValueReceivedCents: bigint;
  readonly bootReceivedCents: bigint;
  readonly bootPaidCents: bigint;
} {
  return {
    relinquishedAssetId: fieldOf(fields, 'relinquishedAssetId'),
    replacementAssetId: fieldOf(fields, 'replacementAssetId'),
    replacementName: fieldOf(fields, 'replacementName'),
    exchangeDate: fieldOf(fields, 'exchangeDate'),
    fairMarketValueReceivedCents: parseMoneyToCents(fieldOf(fields, 'fmv', '0')),
    bootReceivedCents: parseMoneyToCents(fieldOf(fields, 'bootReceived', '0')),
    bootPaidCents: parseMoneyToCents(fieldOf(fields, 'bootPaid', '0')),
  };
}
