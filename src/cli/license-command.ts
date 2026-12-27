/**
 * `sfa license status|activate|deactivate`: offline Ed25519, zero phone-home.
 * Status output reports the key fingerprint only and never prints email or the raw key.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fail } from '../core/errors.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  type ActiveLicenseStatus,
} from '../support/license-store.ts';
import { readLicenseKeyFile } from '../support/support-info.ts';
import { flagStr, toJson, type FlagMap } from './commands.ts';

const LICENSE_ACTIONS: ReadonlySet<string> = new Set(['status', 'activate', 'deactivate']);
const EXIT_TAMPERED = 1;

/** I/O used by the license command, including optional stdin for `--stdin`. */
export interface LicenseCliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly readStdin?: () => Promise<string>;
}

function licenseDir(flags: FlagMap): string {
  return resolve(flagStr(flags, 'dir', process.cwd()));
}

function publicKeyOf(flags: FlagMap, env: LicenseCliIo['env']): string | null {
  return resolveLicensePublicKey(flags.get('public-key-file'), env?.['SOVEREIGN_LICENSE_PUBLIC_KEY']);
}

function requirePublicKey(flags: FlagMap, env: LicenseCliIo['env']): string {
  const key = publicKeyOf(flags, env);
  if (key === null) fail('INVALID_INPUT', 'Ed25519 license public key is required.');
  return key;
}

function looksLikeKeyPath(value: string): boolean {
  return !value.startsWith('SOV1.') && existsSync(value);
}

function keyFromFileFlag(flags: FlagMap): string | undefined {
  const path = flags.get('file') ?? flags.get('license-file');
  if (path === undefined) return undefined;
  const text = readLicenseKeyFile(path);
  if (text === undefined) fail('INVALID_INPUT', 'License key file is missing or unreadable.');
  return text;
}

function keyFromNamedValue(raw: string | undefined): string | undefined {
  const value = raw?.trim() ?? '';
  if (value === '') return undefined;
  if (!looksLikeKeyPath(value)) return value;
  const fromPath = readLicenseKeyFile(value);
  if (fromPath === undefined) fail('INVALID_INPUT', 'License key file is missing or unreadable.');
  return fromPath;
}

async function readStdinKey(io: LicenseCliIo): Promise<string | undefined> {
  if (io.readStdin !== undefined) {
    const text = (await io.readStdin()).trim();
    return text === '' ? undefined : text;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text === '' ? undefined : text;
}

async function licenseKeyFromFlags(flags: FlagMap, argv: readonly string[], io: LicenseCliIo): Promise<string> {
  const positional = argv[1] !== undefined && !argv[1].startsWith('--') ? argv[1] : undefined;
  const key = keyFromNamedValue(flags.get('key')) ?? keyFromNamedValue(positional) ?? keyFromFileFlag(flags)
    ?? (flags.get('stdin') === 'true' ? await readStdinKey(io) : undefined);
  if (key !== undefined) return key;
  fail('INVALID_INPUT', 'Usage: sfa license activate <key-or-file> [--key <key>] [--file <path>] [--license-file <path>] [--stdin]');
}

function licenseAction(argv: readonly string[]): string {
  const action = argv[0] ?? 'status';
  if (!LICENSE_ACTIONS.has(action)) {
    fail('INVALID_INPUT', 'Usage: sfa license status | sfa license activate <key-or-file> | sfa license deactivate');
  }
  return action;
}

function statusText(status: ActiveLicenseStatus): string {
  return [
    `status: ${status.status}`,
    `tier: ${status.tier}`,
    `seats: ${status.seats ?? 'null'}`,
    `modules: ${status.modules.join(',') || 'null'}`,
    `licenseType: ${status.licenseType}`,
    `updatesUntil: ${status.updatesUntil ?? 'null'}`,
    `issuedAt: ${status.issuedAt ?? 'null'}`,
    `productSku: ${status.productSku ?? 'null'}`,
    `keyFingerprint: ${status.keyFingerprint ?? 'null'}`,
    `activatedAt: ${status.activatedAt ?? 'null'}`,
    `perpetualFallbackGuaranteed: ${String(status.perpetualFallbackGuaranteed)}`,
    `notice: ${status.notice}`,
  ].join('\n');
}

function printStatus(flags: FlagMap, io: LicenseCliIo, status: ActiveLicenseStatus): number {
  io.stdout((flags.has('json') ? toJson(status) : statusText(status)) + '\n');
  return status.status === 'tampered' ? EXIT_TAMPERED : 0;
}

async function runActivate(flags: FlagMap, argv: readonly string[], io: LicenseCliIo): Promise<number> {
  const licenseKey = await licenseKeyFromFlags(flags, argv, io);
  return printStatus(flags, io, activateLicenseKey(licenseDir(flags), licenseKey, requirePublicKey(flags, io.env)));
}

/** CLI facts needed to run `sfa license` without extra router parameters. */
export interface LicenseCliFacts {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
}

/** CLI IO plus optional stdin for `sfa license activate --stdin`. */
export interface LicenseCliStreams {
  stdout(text: string): void;
  stderr(text: string): void;
  readonly readStdin?: () => Promise<string>;
}

/** Runs `sfa license` from the top-level CLI router. */
export async function runLicenseFromCli(flags: FlagMap, facts: LicenseCliFacts, io: LicenseCliStreams): Promise<number> {
  return await runLicenseCommand(facts.argv.slice(1), flags, {
    stdout: (text) => { io.stdout(text); },
    stderr: (text) => { io.stderr(text); },
    env: facts.env,
    ...(io.readStdin === undefined ? {} : { readStdin: io.readStdin }),
  });
}

/** Dispatches `sfa license status`, `activate`, and `deactivate`. */
export async function runLicenseCommand(argv: readonly string[], flags: FlagMap, io: LicenseCliIo): Promise<number> {
  const action = licenseAction(argv);
  const dir = licenseDir(flags);
  if (action === 'status') {
    return printStatus(flags, io, getActiveLicenseStatus(dir, publicKeyOf(flags, io.env), flags.get('as-of')));
  }
  if (action === 'deactivate') return printStatus(flags, io, deactivateLicenseKey(dir));
  return await runActivate(flags, argv, io);
}

export const LICENSE_HELP =
  '  sfa license status [--dir <path>] [--public-key-file <path>] [--as-of YYYY-MM-DD] [--json]\n' +
  '  sfa license activate <key-or-file> [--dir <path>] [--key <SOV1>] [--file <path>] [--license-file <path>] [--stdin] [--public-key-file <path>] [--json]\n' +
  '  sfa license deactivate [--dir <path>] [--json]';
