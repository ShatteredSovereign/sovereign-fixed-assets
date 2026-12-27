/**
 * Shared workspace `entity-profile.json` (`sovereign.entity-profile.v1`).
 * Additive-only: unknown fields are preserved on read/write so sibling modules
 * can extend the file without this package dropping their data.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseSafeJson, readRegularFileSafe, resolveContainedPath, writeFileAtomic } from '../core/fs-atomic.ts';
import { fail } from '../core/errors.ts';

/** Canonical schema tag for the shared entity profile. */
export const ENTITY_PROFILE_SCHEMA = 'sovereign.entity-profile.v1';

/** Filename stored at the workspace root next to module folders. */
export const ENTITY_PROFILE_FILENAME = 'entity-profile.json';

const KNOWN_KEYS = new Set([
  'schemaVersion',
  'companyId',
  'legalName',
  'entityType',
  'ein',
  'address',
  'state',
  'fiscalYearStart',
  'accountingBasis',
  'stateTaxIds',
  'payrollAccountIds',
]);

const EIN_DASHED = /^\d{2}-\d{7}$/;
const EIN_DIGITS = /^\d{9}$/;

/** Cross-suite entityType tokens mapped onto hyphenated canonical forms. */
const ENTITY_TYPE_ALIASES: Readonly<Record<string, string>> = {
  llc: 'llc', 'llc-single': 'llc-single', llc_single: 'llc-single',
  'llc-multi': 'llc-multi', llc_multi: 'llc-multi', partnership: 'partnership',
  's-corp': 's-corp', s_corp: 's-corp', 'c-corp': 'c-corp', c_corp: 'c-corp',
  'sole-prop': 'sole-prop', sole_prop: 'sole-prop',
};

/** Parsed shared entity profile plus unknown fields retained for additive writes. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly companyId: string;
  readonly legalName: string;
  readonly entityType: string;
  readonly ein: string;
  readonly address: unknown;
  readonly state: string;
  readonly fiscalYearStart: string;
  readonly accountingBasis: string;
  readonly stateTaxIds: unknown;
  readonly payrollAccountIds: unknown;
  readonly extras: Readonly<Record<string, unknown>>;
}

/** Fields accepted when writing a shared entity profile. */
export interface EntityProfileWriteInput {
  readonly companyId?: string;
  readonly legalName?: string;
  readonly entityType?: string;
  readonly ein?: string;
  readonly address?: unknown;
  readonly state?: string;
  readonly fiscalYearStart?: string;
  readonly accountingBasis?: string;
  readonly stateTaxIds?: unknown;
  readonly payrollAccountIds?: unknown;
}

/** Absolute path of `entity-profile.json` inside a workspace directory. */
export function entityProfilePath(workspaceDir: string): string {
  return resolveContainedPath(resolve(workspaceDir), ENTITY_PROFILE_FILENAME);
}

/** Read the shared profile, or null when the file is absent. */
export function readEntityProfile(workspaceDir: string): EntityProfile | null {
  const path = join(resolve(workspaceDir), ENTITY_PROFILE_FILENAME);
  if (!existsSync(path)) return null;
  return parseEntityProfile(parseSafeJson(readRegularFileSafe(path)));
}

/** Parse a profile object, preserving unknown keys in `extras`. */
export function parseEntityProfile(raw: unknown): EntityProfile {
  const obj = asObject(raw);
  const schema = stringField(obj, 'schemaVersion');
  if (schema !== ENTITY_PROFILE_SCHEMA) {
    fail('STORAGE_CORRUPT', `entity-profile.json schemaVersion must be "${ENTITY_PROFILE_SCHEMA}"`);
  }
  return assertEntityProfile({
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    companyId: stringField(obj, 'companyId'),
    legalName: stringField(obj, 'legalName'),
    entityType: canonicalizeEntityType(stringField(obj, 'entityType')),
    ein: stringField(obj, 'ein'),
    address: parseAddress(obj['address']),
    state: stringField(obj, 'state'),
    fiscalYearStart: stringField(obj, 'fiscalYearStart'),
    accountingBasis: stringField(obj, 'accountingBasis'),
    stateTaxIds: obj['stateTaxIds'] ?? {},
    payrollAccountIds: obj['payrollAccountIds'] ?? {},
    extras: collectExtras(obj),
  });
}

/** Write known fields while preserving unknown keys already on disk. */
export function writeEntityProfile(workspaceDir: string, input: EntityProfileWriteInput): EntityProfile {
  const existing = readEntityProfile(workspaceDir);
  const merged = assertEntityProfile(mergeProfile(existing, input));
  const payload = serializeProfile(merged);
  writeFileAtomic(entityProfilePath(workspaceDir), JSON.stringify(payload, null, 2) + '\n');
  return merged;
}

/** Last-4 EIN mask (`**-***XXXX`). Never returns the raw EIN. */
export function maskEin(ein: string): string {
  const digits = ein.replaceAll(/\D/g, '');
  if (digits.length < 4) return '**-*******';
  return `**-***${digits.slice(-4)}`;
}

/** Human-readable profile summary with the EIN masked to last-4. */
export function formatEntityProfileSummary(profile: EntityProfile): string {
  const einPart = profile.ein.length === 0 ? 'EIN none' : `EIN ${maskEin(profile.ein)}`;
  return `${profile.legalName} [${profile.entityType}] ${einPart}`;
}

function assertEntityProfile(profile: EntityProfile): EntityProfile {
  if (profile.legalName.length === 0) fail('STORAGE_CORRUPT', 'entity-profile.json legalName is required');
  const entityType = canonicalizeEntityType(profile.entityType);
  if (entityType.length === 0) fail('STORAGE_CORRUPT', 'entity-profile.json entityType is required');
  return { ...profile, entityType, address: parseAddress(profile.address), ein: assertEin(profile.ein) };
}

function canonicalizeEntityType(raw: string): string {
  if (raw.length === 0) return '';
  return ENTITY_TYPE_ALIASES[raw.toLowerCase()] ?? raw;
}

function parseAddress(value: unknown): unknown {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  fail('STORAGE_CORRUPT', 'entity-profile.json address must be a string or object');
}

function assertEin(ein: string): string {
  if (ein.length === 0) return '';
  if (EIN_DASHED.test(ein) || EIN_DIGITS.test(ein)) return ein;
  fail('STORAGE_CORRUPT', `entity-profile.json EIN is malformed (expected XX-XXXXXXX or 9 digits; ${maskEin(ein)})`);
}

function mergeProfile(existing: EntityProfile | null, input: EntityProfileWriteInput): EntityProfile {
  const base = existing ?? emptyProfile();
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    companyId: pickString(input.companyId, base.companyId),
    legalName: pickString(input.legalName, base.legalName),
    entityType: canonicalizeEntityType(pickString(input.entityType, base.entityType)),
    ein: pickString(input.ein, base.ein),
    address: input.address !== undefined ? input.address : base.address,
    state: pickString(input.state, base.state),
    fiscalYearStart: pickString(input.fiscalYearStart, base.fiscalYearStart),
    accountingBasis: pickString(input.accountingBasis, base.accountingBasis),
    stateTaxIds: input.stateTaxIds !== undefined ? input.stateTaxIds : base.stateTaxIds,
    payrollAccountIds: input.payrollAccountIds !== undefined ? input.payrollAccountIds : base.payrollAccountIds,
    extras: base.extras,
  };
}

function serializeProfile(profile: EntityProfile): Record<string, unknown> {
  return {
    ...profile.extras,
    schemaVersion: profile.schemaVersion,
    companyId: profile.companyId,
    legalName: profile.legalName,
    entityType: profile.entityType,
    ein: profile.ein,
    address: profile.address,
    state: profile.state,
    fiscalYearStart: profile.fiscalYearStart,
    accountingBasis: profile.accountingBasis,
    stateTaxIds: profile.stateTaxIds,
    payrollAccountIds: profile.payrollAccountIds,
  };
}

function emptyProfile(): EntityProfile {
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    companyId: '',
    legalName: '',
    entityType: '',
    ein: '',
    address: '',
    state: '',
    fiscalYearStart: '',
    accountingBasis: '',
    stateTaxIds: {},
    payrollAccountIds: {},
    extras: {},
  };
}

function asObject(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('STORAGE_CORRUPT', 'entity-profile.json must be a JSON object');
  }
  return raw as Record<string, unknown>;
}

function stringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail('STORAGE_CORRUPT', `entity-profile.json field "${key}" must be a string`);
  return value.trim();
}

function collectExtras(obj: Record<string, unknown>): Record<string, unknown> {
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!KNOWN_KEYS.has(key)) extras[key] = value;
  }
  return extras;
}

function pickString(next: string | undefined, fallback: string): string {
  return next !== undefined ? next.trim() : fallback;
}
