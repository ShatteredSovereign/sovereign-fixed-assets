/**
 * Local Web UI routes for offline license status and CSRF-protected activation.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fail, FixedAssetError } from '../core/errors.ts';
import { parseSafeJson } from '../core/fs-atomic.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  type ActiveLicenseStatus,
} from '../support/license-store.ts';
import { csrfFromRequest, csrfTokensMatch, isSameOriginRequest } from './csrf.ts';
import { readBody, sendJson } from './http-io.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const MAX_LICENSE_BODY_BYTES = 16 * 1024;

/** Per-server license route context. */
export interface LicenseRouteContext {
  readonly csrfToken: string;
  readonly origin: string;
  readonly licensePublicKey: string | null;
  readonly dataDir: string;
}

interface LicenseActivateBody {
  readonly licenseKey?: string;
  readonly csrf?: string;
}

function bodyOf(raw: string): LicenseActivateBody {
  if (raw.trim() === '') return {};
  if (Buffer.byteLength(raw, 'utf8') > MAX_LICENSE_BODY_BYTES) {
    fail('INVALID_INPUT', 'License payload exceeds max size');
  }
  const parsed: unknown = parseSafeJson(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const rec = parsed as Record<string, unknown>;
  return {
    ...(typeof rec['licenseKey'] === 'string' ? { licenseKey: rec['licenseKey'] } : {}),
    ...(typeof rec['csrf'] === 'string' ? { csrf: rec['csrf'] } : {}),
  };
}

function submittedCsrf(req: IncomingMessage, body: LicenseActivateBody): string | undefined {
  return csrfFromRequest(req) ?? body.csrf;
}

function rejectCsrf(req: IncomingMessage, ctx: LicenseRouteContext, body: LicenseActivateBody): string | null {
  if (!isSameOriginRequest(req, ctx.origin)) return 'Forbidden: cross-origin request blocked';
  if (!csrfTokensMatch(ctx.csrfToken, submittedCsrf(req, body))) return 'Forbidden: missing or invalid CSRF token';
  return null;
}

/** GET `/api/license`: current PII-free activation status. */
export function handleLicenseGet(res: ServerResponse, ctx: LicenseRouteContext): void {
  sendJson(res, HTTP_OK, getActiveLicenseStatus(ctx.dataDir, ctx.licensePublicKey));
}

async function mutateLicense(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: LicenseRouteContext,
  apply: (body: LicenseActivateBody) => ActiveLicenseStatus,
): Promise<void> {
  try {
    const body = bodyOf(await readBody(req));
    const denied = rejectCsrf(req, ctx, body);
    if (denied !== null) {
      sendJson(res, HTTP_FORBIDDEN, { error: denied });
      return;
    }
    sendJson(res, HTTP_OK, apply(body));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'License request failed';
    sendJson(res, HTTP_BAD_REQUEST, { error: message });
  }
}

/** POST `/api/license`: verify and persist a SOV1 key offline. */
export async function handleLicensePost(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: LicenseRouteContext,
): Promise<void> {
  await mutateLicense(req, res, ctx, (body) => {
    if (ctx.licensePublicKey === null) {
      throw new FixedAssetError('INVALID_INPUT', 'Ed25519 license public key is not configured.');
    }
    return activateLicenseKey(ctx.dataDir, body.licenseKey ?? '', ctx.licensePublicKey);
  });
}

/** DELETE `/api/license`: clear the local activation record. */
export async function handleLicenseDelete(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: LicenseRouteContext,
): Promise<void> {
  await mutateLicense(req, res, ctx, () => deactivateLicenseKey(ctx.dataDir));
}
