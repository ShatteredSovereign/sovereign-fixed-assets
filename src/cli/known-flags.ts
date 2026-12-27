/**
 * Per-command CLI flag allowlists. Unknown flags fail closed instead of being ignored.
 */
import { fail } from '../core/errors.ts';

type FlagMap = ReadonlyMap<string, string>;

const COMMAND_FLAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['init', flagSet(['dir', 'json'])],
  ['add', flagSet(['dir', 'json', 'id', 'name', 'date', 'acquisition-date', 'acquired-date', 'cost', 'class', 'category', 'method', 'sec179', 'bonus-opt-out', 'listed', 'biz-use', 'gaap-method', 'gaap-life', 'salvage', 'short-term-rental', 'de-minimis'])],
  ['list', flagSet(['dir', 'json'])],
  ['depreciate', flagSet(['dir', 'json', 'year', 'book', 'regime', 'taxable-income', 'de-minimis-election', 'afs', 'taxpayer-name', 'tin', 'address', 'bonus-opt-out-classes'])],
  ['project', flagSet(['dir', 'json', 'start', 'years', 'book'])],
  ['dispose', flagSet(['dir', 'json', 'id', 'date', 'proceeds', 'expenses', 'partial-pct'])],
  ['exchange-1031', flagSet(['dir', 'json', 'id', 'replacement-id', 'replacement-name', 'replacement-category', 'date', 'fmv', 'boot-received', 'boot-paid'])],
  ['form-4562', flagSet(['dir', 'json', 'year', 'de-minimis-election', 'afs', 'taxpayer-name', 'tin', 'address', 'bonus-opt-out-classes'])],
  ['form-4797', flagSet(['dir', 'json', 'year'])],
  ['gl-export', flagSet(['dir', 'year', 'book', 'depreciation-account', 'accum-depr-account'])],
  ['import-csv', flagSet(['dir', 'json', 'file', 'format'])],
  ['export-csv', flagSet(['dir', 'out'])],
  ['ui', flagSet(['dir', 'port', 'year', 'host', 'open', 'public-key-file'])],
  ['license', flagSet(['dir', 'json', 'key', 'file', 'license-file', 'stdin', 'public-key-file', 'as-of'])],
  ['check-update', flagSet(['json'])],
  ['update', flagSet(['json'])],
  ['feedback', flagSet(['json', 'type', 'title', 'summary'])],
  ['support-info', flagSet(['json', 'license-file', 'public-key-file'])],
  ['billing', flagSet(['json', 'license-file', 'public-key-file'])],
]);

function flagSet(keys: readonly string[]): ReadonlySet<string> {
  return new Set(keys);
}

/** Reject unknown --flags for a parsed command. Unknown commands are left to the router. */
export function assertKnownCliFlags(cmd: string, flags: FlagMap): void {
  const allowed = COMMAND_FLAGS.get(cmd);
  if (allowed === undefined) return;
  for (const key of flags.keys()) {
    rejectUnknownFlag(cmd, key, allowed);
  }
}

/** Reject unknown --flags in raw argv (used by support-info and billing). */
export function assertKnownArgvFlags(cmd: string, argv: readonly string[]): void {
  const allowed = COMMAND_FLAGS.get(cmd);
  if (allowed === undefined) return;
  for (const token of argv) {
    const key = flagKeyFromToken(token);
    if (key !== undefined) rejectUnknownFlag(cmd, key, allowed);
  }
}

function flagKeyFromToken(token: string): string | undefined {
  if (!token.startsWith('--') || token.length <= 2) return undefined;
  const eq = token.indexOf('=');
  return eq > 0 ? token.slice(2, eq) : token.slice(2);
}

function rejectUnknownFlag(cmd: string, key: string, allowed: ReadonlySet<string>): void {
  if (allowed.has(key)) return;
  fail('INVALID_INPUT', `Unknown flag "--${key}" for "sfa ${cmd}". Run "sfa --help" for usage.`);
}
