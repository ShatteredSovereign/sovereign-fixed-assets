/**
 * Parse optional GL account overrides from `/api/gl-sync` query parameters.
 */
import type { GlSyncAccountOverrides } from '../reports/gl-sync.ts';

function queryAccount(url: URL, camel: string, kebab: string): string | undefined {
  const raw = url.searchParams.get(camel) ?? url.searchParams.get(kebab);
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Read depreciation and accum-depr overrides from camelCase or kebab-case query keys. */
export function glAccountsFromQuery(url: URL): GlSyncAccountOverrides {
  const depreciationAccount = queryAccount(url, 'depreciationAccount', 'depreciation-account');
  const accumDeprAccount = queryAccount(url, 'accumDeprAccount', 'accum-depr-account');
  return {
    ...(depreciationAccount !== undefined ? { depreciationAccount } : {}),
    ...(accumDeprAccount !== undefined ? { accumDeprAccount } : {}),
  };
}
