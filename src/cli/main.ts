/**
 * CLI router for sfa / sovereign-fixed-assets.
 * Handles --help, --version, offline >90-day build-age hint, check-update, feedback, and all commands.
 */
import { FixedAssetError } from '../core/errors.ts';
import { checkForUpdate } from './check-update.ts';
import { BILLING_HELP, SUPPORT_INFO_HELP, trySupportOrBillingCommand } from './support-info-cli.ts';
import {
  cmdAdd,
  cmdDepreciate,
  cmdDispose,
  cmdExchange1031,
  cmdForm4562,
  cmdForm4797,
  cmdGlExport,
  cmdInit,
  cmdList,
  cmdProject,
  parseFlags,
  toJson,
  type FlagMap,
} from './commands.ts';
import { closeActiveUiServer, cmdExportCsv, cmdImportCsv, cmdUi, LICENSE_HELP, runLicenseFromCli } from './workspace-commands.ts';
import { buildFeedbackDraft, formatFeedbackText } from './feedback.ts';
import { assertKnownCliFlags } from './known-flags.ts';
import { processTerminalFacts, showStarLinks, STAR_LINKS_HELP, type TerminalFacts } from './star-links.ts';
import { holdUiUntilStop } from './ui-launch.ts';
import { buildAgeHintLine, TOOL_RELEASE_DATE, TOOL_VERSION } from './update-notice.ts';

/** Injectable CLI IO streams for deterministic testing. */
export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  readonly terminal?: TerminalFacts;
  readonly isStderrTty?: boolean;
  readonly now?: Date;
  readonly holdUi?: boolean;
  readonly openUrl?: (url: string) => void | Promise<void>;
  readonly holdUntilStop?: () => Promise<void>;
  readonly readStdin?: () => Promise<string>;
}

const HELP_TEXT = `sovereign-fixed-assets (sfa) ${TOOL_VERSION} — deterministic multi-book fixed-asset & MACRS depreciation engine.

Usage:
  sfa init [--dir <path>] [--json]
  sfa add --id <id> --name <name> --date <YYYY-MM-DD> --cost <dollars> [--class 3|5|7|10|15|20|27.5|39|str-39] [--acquisition-date <YYYY-MM-DD>] [--short-term-rental] [--de-minimis] [--sec179 <dollars>] [--listed none|passenger-auto|heavy-suv|other-listed] [--dir <path>] [--json]
  sfa list [--dir <path>] [--json]
  sfa depreciate --year <YYYY> [--book federal-tax|gaap|amt|state] [--taxable-income <dollars>] [--de-minimis-election] [--afs] [--bonus-opt-out-classes 5,7] [--dir <path>] [--json]
  sfa project --start <YYYY> [--years 5] [--book federal-tax|gaap|amt|state] [--dir <path>] [--json]
  sfa dispose --id <id> --date <YYYY-MM-DD> --proceeds <dollars> [--partial-pct 100] [--dir <path>] [--json]
    GAAP book SL/DDB: full-month convention (PIS month included, disposal month excluded).
  sfa exchange-1031 --id <id> --date <YYYY-MM-DD> --fmv <dollars> [--boot-received 0] [--boot-paid 0] [--replacement-name <name>] [--replacement-category <category>] [--dir <path>] [--json]
  sfa form-4562 --year <YYYY> [--dir <path>] [--json]
  sfa form-4797 --year <YYYY> [--dir <path>] [--json]
  sfa gl-export --year <YYYY> [--book gaap|federal-tax] [--dir <path>] [--depreciation-account <code|name>] [--accum-depr-account <code|name>]
  sfa import-csv --file <path> [--format auto|sovereign|asset-keeper|fixed-assets-cs|quickbooks-csv] [--dir <path>] [--json]
  sfa export-csv [--out <path>] [--dir <path>]
  sfa ui [--host 127.0.0.1] [--port 4562] [--open] [--year <YYYY>] [--dir <path>]
${LICENSE_HELP}
  sfa check-update [--json]
  sfa update [--json]
  sfa feedback [--type bug|feature] [--title <text>] [--summary <text>] [--json]
  sfa ${SUPPORT_INFO_HELP.trim()}
  ${BILLING_HELP.trim()}
  sfa --version | --help`;

const SYNC_COMMANDS: ReadonlyMap<string, (flags: FlagMap) => string> = new Map([
  ['init', cmdInit],
  ['add', cmdAdd],
  ['list', cmdList],
  ['depreciate', cmdDepreciate],
  ['project', cmdProject],
  ['dispose', cmdDispose],
  ['exchange-1031', cmdExchange1031],
  ['form-4562', cmdForm4562],
  ['form-4797', cmdForm4797],
  ['gl-export', cmdGlExport],
  ['import-csv', cmdImportCsv],
  ['export-csv', cmdExportCsv],
]);

function emitAgeHint(argv: readonly string[], facts: TerminalFacts, io: CliIo): void {
  const ageHint = buildAgeHintLine({
    toolName: 'sfa',
    version: TOOL_VERSION,
    releaseDate: TOOL_RELEASE_DATE,
    now: io.now ?? new Date(),
    isStderrTty: io.isStderrTty ?? (process.stderr.isTTY ? true : false),
    argv,
    env: facts.env,
  });
  if (ageHint !== null) io.stderr(ageHint + '\n');
}

function isHelpRequest(cmd: string | undefined): boolean {
  return cmd === undefined || cmd === '--help' || cmd === '-h';
}

/** Run the CLI with explicit argv and IO streams (returns exit code). */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    return await runCliInner(argv, io);
  } catch (err) {
    return emitCliError(err, io);
  }
}

async function runCliInner(argv: readonly string[], io: CliIo): Promise<number> {
  const facts = io.terminal ?? processTerminalFacts(argv);
  emitAgeHint(argv, facts, io);

  const cmd = argv[0];
  if (cmd === undefined || isHelpRequest(cmd)) {
    io.stdout(HELP_TEXT + (showStarLinks(facts) ? STAR_LINKS_HELP : '') + '\n');
    return 0;
  }
  const metaOut = trySupportOrBillingCommand(argv, { appSlug: 'fixed-assets', taxPackVersion: '2026.1', env: facts.env });
  if (metaOut !== null) {
    io.stdout(`${metaOut}\n`);
    return 0;
  }
  if (cmd === '--version' || cmd === '-v') {
    io.stdout(`sovereign-fixed-assets ${TOOL_VERSION}\n`);
    return 0;
  }
  return dispatchCommand(cmd, parseFlags(argv.slice(1)), facts, io);
}

async function runUpdateCommand(flags: FlagMap, io: CliIo): Promise<number> {
  const res = await checkForUpdate();
  io.stdout((flags.has('json') ? toJson(res) : formatUpdateText(res)) + '\n');
  return res.status === 'error' ? 2 : 0;
}

function runFeedbackCommand(flags: FlagMap, facts: TerminalFacts, io: CliIo): number {
  const draft = buildFeedbackDraft({
    ...(flags.has('type') ? { type: flags.get('type') ?? '' } : {}),
    ...(flags.has('title') ? { title: flags.get('title') ?? '' } : {}),
    ...(flags.has('summary') ? { summary: flags.get('summary') ?? '' } : {}),
  });
  const text = flags.has('json') ? toJson(draft) : formatFeedbackText(draft, showStarLinks(facts));
  io.stdout(text + '\n');
  return 0;
}

async function executeCommand(
  cmd: string,
  flags: FlagMap,
  facts: TerminalFacts,
  io: CliIo,
): Promise<number> {
  if (cmd === 'check-update' || cmd === 'update') return await runUpdateCommand(flags, io);
  if (cmd === 'feedback') return runFeedbackCommand(flags, facts, io);
  if (cmd === 'ui') {
    io.stdout((await cmdUi(flags, io)) + '\n');
    if (io.holdUi === true) {
      await holdUiUntilStop(io);
      await closeActiveUiServer();
    }
    return 0;
  }
  const handler = SYNC_COMMANDS.get(cmd);
  if (handler === undefined) {
    io.stderr(`Unknown command: "${cmd}". Run "sfa --help" for usage.\n`);
    return 2;
  }
  io.stdout(handler(flags) + '\n');
  return 0;
}

async function dispatchCommand(
  cmd: string,
  flags: FlagMap,
  facts: TerminalFacts,
  io: CliIo,
): Promise<number> {
  assertKnownCliFlags(cmd, flags);
  if (cmd === 'license') return await runLicenseFromCli(flags, facts, io);
  return await executeCommand(cmd, flags, facts, io);
}

function emitCliError(err: unknown, io: CliIo): number {
  const code = err instanceof FixedAssetError ? err.code : 'ERROR';
  const msg = err instanceof Error ? err.message : String(err);
  io.stderr(`[${code}] ${msg}\n`);
  return 1;
}

/** Format a CheckUpdateResult for human terminal output. */
export function formatUpdateText(res: Awaited<ReturnType<typeof checkForUpdate>>): string {
  if (res.status === 'update-available') {
    return `Update available: ${res.currentVersion} -> ${res.latestVersion}. Run: ${res.upgradeCommand}`;
  }
  if (res.status === 'up-to-date') return `sovereign-fixed-assets ${res.currentVersion} is up to date.`;
  if (res.status === 'unpublished') return `sovereign-fixed-assets ${res.currentVersion} is not published on npm yet.`;
  return `Update check failed: ${res.error ?? 'unknown error'}`;
}
