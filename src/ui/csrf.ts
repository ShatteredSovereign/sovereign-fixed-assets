/**
 * Same-origin and CSRF checks for local UI mutations.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const TOKEN_BYTES = 32;

/** Creates a hex CSRF token for one UI server process. */
export function createCsrfToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  return typeof raw === 'string' ? raw : undefined;
}

function originFromUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    // intentional-fallback: a malformed Origin/Referer is treated as cross-origin.
    return undefined;
  }
}

function isConcreteOrigin(origin: string | undefined): origin is string {
  return origin !== undefined && origin !== 'null';
}

function refererMatches(req: IncomingMessage, expectedOrigin: string): boolean {
  return originFromUrl(headerValue(req, 'referer')) === expectedOrigin;
}

/**
 * True when Origin, Referer, or Sec-Fetch-Site proves a same-origin loopback request.
 * Chrome form POSTs under `Referrer-Policy: no-referrer` send `Origin: null`; those
 * are accepted when `Sec-Fetch-Site: same-origin` or a matching Referer is present.
 * Missing Origin remains allowed for same-host non-browser clients.
 */
export function isSameOriginRequest(req: IncomingMessage, expectedOrigin: string): boolean {
  const origin = headerValue(req, 'origin');
  if (isConcreteOrigin(origin)) return origin === expectedOrigin;
  if (refererMatches(req, expectedOrigin)) return true;
  if (headerValue(req, 'sec-fetch-site') === 'same-origin') return true;
  if (headerValue(req, 'sec-fetch-site') === 'cross-site') return false;
  return headerValue(req, 'referer') === undefined;
}

/** CSRF token from the dedicated header, or undefined when absent. */
export function csrfFromRequest(req: IncomingMessage): string | undefined {
  return headerValue(req, 'x-sovereign-csrf') ?? headerValue(req, 'x-csrf-token');
}

/** CSRF token from a JSON or urlencoded body field named `csrf`. */
export function csrfFromBody(raw: string, contentType: string | undefined): string | undefined {
  if ((contentType ?? '').includes('application/json')) return csrfFromJson(raw);
  const token = new URLSearchParams(raw).get('csrf');
  return token !== null && token.length > 0 ? token : undefined;
}

function csrfFromJson(raw: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    const csrf = (parsed as Record<string, unknown>)['csrf'];
    return typeof csrf === 'string' && csrf.length > 0 ? csrf : undefined;
  } catch {
    // intentional-fallback: a malformed JSON body cannot supply a CSRF token.
    return undefined;
  }
}

/** Constant-time comparison of the submitted CSRF token. */
export function csrfTokensMatch(expected: string, submitted: string | undefined): boolean {
  if (submitted === undefined) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(submitted, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Reject cross-origin or missing/invalid CSRF mutations. Returns an error message or null. */
export function mutationCsrfDenied(
  req: IncomingMessage,
  expectedOrigin: string,
  expectedToken: string,
  bodyToken?: string,
): string | null {
  if (!isSameOriginRequest(req, expectedOrigin)) return 'Forbidden: cross-origin request blocked';
  if (!csrfTokensMatch(expectedToken, csrfFromRequest(req) ?? bodyToken)) {
    return 'Forbidden: missing or invalid CSRF token';
  }
  return null;
}
