/**
 * Offline >90-day build-age hint on interactive TTY stderr only (zero network calls).
 */
import { parseIsoDate } from '../core/dates.ts';

/** Current CLI package version. */
export const TOOL_VERSION = '0.2.0';
/** Release date baked into this build for offline age hints. */
export const TOOL_RELEASE_DATE = '2026-12-25';
/** Age threshold in whole days before showing the offline stderr hint. */
export const BUILD_AGE_HINT_DAYS = 90;

const MS_PER_DAY = 86_400_000;
const CI_VARS = ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS', 'BUILD_NUMBER', 'TF_BUILD'] as const;
const SUPPRESS_ARGS = new Set(['--json', '--quiet', '--format=json', 'check-update', 'update']);

/** Inputs for evaluating whether to emit the offline build-age hint. */
export interface BuildAgeHintInput {
  readonly toolName: string;
  readonly version: string;
  readonly releaseDate: string;
  readonly now: Date;
  readonly isStderrTty: boolean;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Compute whole days elapsed between releaseDate (YYYY-MM-DD) and now, or null if invalid. */
export function buildAgeDays(releaseDate: string, now: Date): number | null {
  if (!Number.isFinite(now.getTime())) return null;
  let parsed;
  try {
    parsed = parseIsoDate(releaseDate);
  } catch {
    return null; // intentional-fallback: invalid releaseDate suppresses hint safely
  }
  const relMs = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
  return Math.floor((now.getTime() - relMs) / MS_PER_DAY);
}

/** Return a single neutral stderr line when build is >90 days old in an interactive terminal, else null. */
export function buildAgeHintLine(input: BuildAgeHintInput): string | null {
  if (!input.isStderrTty || isSuppressed(input.argv, input.env)) return null;
  const days = buildAgeDays(input.releaseDate, input.now);
  if (days === null || days <= BUILD_AGE_HINT_DAYS) return null;
  return `Note: ${input.toolName} ${input.version} was built ${days} days ago. Run "${input.toolName} check-update" to check for a newer release.`;
}

function isTruthyCiFlag(value: string | undefined): boolean {
  return value !== undefined && value !== '' && value.toLowerCase() !== 'false' && value !== '0';
}

function isSuppressed(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): boolean {
  if (isTruthyCiFlag(env.NO_UPDATE_NOTIFIER)) return true;
  if (CI_VARS.some((k) => isTruthyCiFlag(env[k]))) return true;
  return argv.some((a) => SUPPRESS_ARGS.has(a));
}
