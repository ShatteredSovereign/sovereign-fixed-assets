/**
 * Open a standalone workspace, auto-populating company identity from the shared
 * `entity-profile.json` so users never re-type legal name, entity type, fiscal
 * year start, or state.
 */
import { resolve } from 'node:path';
import { createStandaloneContext, type SuiteContextState } from '../module/contract.ts';
import type { SeatRole } from './asset-store.ts';
import { readEntityProfile, type EntityProfile } from './entity-profile.ts';

/** Options for opening a standalone fixed-assets workspace. */
export interface OpenWorkspaceOptions {
  readonly dataDir: string;
  readonly companyName?: string;
  readonly taxYear?: number;
  readonly seatName?: string;
  readonly seatRole?: SeatRole;
  readonly now?: Date;
}

/** Load the shared profile (if present) and build a SuiteContextState. */
export function openWorkspaceContext(options: OpenWorkspaceOptions): SuiteContextState {
  const dataDir = resolve(options.dataDir);
  const profile = readEntityProfile(dataDir);
  const taxYear = options.taxYear ?? taxYearFromProfile(profile, options.now ?? new Date());
  const ctx = createStandaloneContext({
    dataDir,
    taxYear,
    ...(options.companyName !== undefined ? { companyName: options.companyName } : {}),
    ...(options.seatName !== undefined ? { seatName: options.seatName } : {}),
    ...(options.seatRole !== undefined ? { seatRole: options.seatRole } : {}),
  });
  return applyEntityProfile(ctx, profile);
}

/** Overlay shared profile identity onto an existing suite context. */
export function applyEntityProfile(ctx: SuiteContextState, profile: EntityProfile | null): SuiteContextState {
  if (profile === null) return ctx;
  return {
    ...ctx,
    activeCompanyId: profile.companyId.length > 0 ? profile.companyId : ctx.activeCompanyId,
    activeCompanyName: profile.legalName.length > 0 ? profile.legalName : ctx.activeCompanyName,
    ...(profile.entityType.length > 0 ? { entityType: profile.entityType } : {}),
    ...(profile.fiscalYearStart.length > 0 ? { fiscalYearStart: profile.fiscalYearStart } : {}),
    ...(profile.state.length > 0 ? { stateCode: profile.state } : {}),
  };
}

/** Derive the tax year from fiscalYearStart when the caller omitted --year. */
export function taxYearFromProfile(profile: EntityProfile | null, now: Date): number {
  const year = now.getUTCFullYear();
  if (profile === null || profile.fiscalYearStart.length === 0) return year;
  const md = parseFiscalMonthDay(profile.fiscalYearStart);
  if (md === null) return year;
  return fiscalYearForDate({ year, month: now.getUTCMonth() + 1, day: now.getUTCDate(), fyMonth: md.month, fyDay: md.day });
}

function fiscalYearForDate(parts: {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly fyMonth: number;
  readonly fyDay: number;
}): number {
  if (parts.month > parts.fyMonth) return parts.year;
  if (parts.month < parts.fyMonth) return parts.year - 1;
  return parts.day >= parts.fyDay ? parts.year : parts.year - 1;
}

function parseFiscalMonthDay(raw: string): { readonly month: number; readonly day: number } | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso !== null) return { month: Number(iso[2]), day: Number(iso[3]) };
  const md = /^(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (md !== null) return { month: Number(md[1]), day: Number(md[2]) };
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/\d{4})?$/.exec(raw);
  if (slash !== null) return { month: Number(slash[1]), day: Number(slash[2]) };
  return null;
}
