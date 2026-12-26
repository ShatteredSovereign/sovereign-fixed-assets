/**
 * Manual opt-in update check (sfa check-update / sfa update).
 * Never runs automatically or in the background. Performs one read-only GET to npm registry
 * only when explicitly invoked by the user.
 */
import { TOOL_VERSION } from './update-notice.ts';

/** Published npm package name. */
const HTTP_NOT_FOUND = 404;
const REGISTRY_TIMEOUT_MS = 5000;
/** Published npm package name. */
export const PACKAGE_NAME = 'sovereign-fixed-assets';

/** Result of a manual npm registry update check. */
export interface CheckUpdateResult {
  readonly package: string;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly status: 'up-to-date' | 'update-available' | 'unpublished' | 'error';
  readonly installMode: 'global' | 'local';
  readonly upgradeCommand: string;
  readonly error?: string;
}

/** Detect whether the CLI is running from a local project node_modules or a global install. */
export function detectInstallMode(execPath: string = import.meta.url): 'global' | 'local' {
  return execPath.includes('node_modules') && !execPath.includes('/lib/node_modules/') ? 'local' : 'global';
}

/** Compare two simple semver strings (major.minor.patch). Returns >0 if latest > current. */
export function compareSemver(current: string, latest: string): number {
  const c = current.split('.').map((n) => Number(n));
  const l = latest.split('.').map((n) => Number(n));
  for (let i = 0; i < 3; i += 1) {
    const diff = (l[i] ?? 0) - (c[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Run one read-only registry check (fetcher injectable for deterministic tests). */
export async function checkForUpdate(
  fetcher: typeof fetch = fetch,
  currentVersion: string = TOOL_VERSION,
): Promise<CheckUpdateResult> {
  const installMode = detectInstallMode();
  const upgradeCommand =
    installMode === 'local'
      ? `npm install ${PACKAGE_NAME}@latest`
      : `npm install -g ${PACKAGE_NAME}@latest`;

  try {
    const res = await fetcher(`https://registry.npmjs.org/${PACKAGE_NAME}/latest`, {
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
      headers: { accept: 'application/json' },
    });
    return await interpretRegistryResponse(res, currentVersion, installMode, upgradeCommand);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return errorResult(currentVersion, installMode, upgradeCommand, msg);
  }
}

async function interpretRegistryResponse(
  res: Response,
  currentVersion: string,
  installMode: 'global' | 'local',
  upgradeCommand: string,
): Promise<CheckUpdateResult> {
  if (res.status === HTTP_NOT_FOUND) {
    return {
      package: PACKAGE_NAME, currentVersion, latestVersion: null,
      updateAvailable: false, status: 'unpublished', installMode, upgradeCommand,
    };
  }
  if (!res.ok) return errorResult(currentVersion, installMode, upgradeCommand, `HTTP ${res.status}`);
  const body = (await res.json()) as { version?: unknown };
  if (typeof body.version !== 'string') {
    return errorResult(currentVersion, installMode, upgradeCommand, 'Missing version field');
  }
  const newer = compareSemver(currentVersion, body.version) > 0;
  return {
    package: PACKAGE_NAME, currentVersion, latestVersion: body.version,
    updateAvailable: newer, status: newer ? 'update-available' : 'up-to-date',
    installMode, upgradeCommand,
  };
}

function errorResult(
  currentVersion: string,
  installMode: 'global' | 'local',
  upgradeCommand: string,
  error: string,
): CheckUpdateResult {
  return {
    package: PACKAGE_NAME, currentVersion, latestVersion: null,
    updateAvailable: false, status: 'error', installMode, upgradeCommand, error,
  };
}
