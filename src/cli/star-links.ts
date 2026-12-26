/**
 * Interactive Star & Feedback links for CLI --help and feedback output.
 * Strictly suppressed in CI, pipes, or when --json / --format=json is requested.
 */

/** Canonical GitHub repository URL. */
export const REPOSITORY_URL = 'https://github.com/ShatteredSovereign/sovereign-fixed-assets';
/** Canonical GitHub issues URL. */
export const ISSUES_URL = REPOSITORY_URL + '/issues';

/** Star & feedback footer appended to interactive --help output. */
export const STAR_LINKS_HELP =
  '\n\nEnjoying sovereign-fixed-assets?\n' +
  '  Star it on GitHub: ' + REPOSITORY_URL + '\n' +
  '  Send feedback:     sfa feedback  (' + ISSUES_URL + ')';

/** Star reminder appended to interactive feedback output. */
export const STAR_LINKS_FEEDBACK =
  '\nIf sovereign-fixed-assets is useful, a star helps others find it: ' + REPOSITORY_URL + '\n';

/** Terminal and environment facts controlling interactive CLI links. */
export interface TerminalFacts {
  readonly stdoutIsTty: boolean;
  readonly stdinIsTty: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
}

const CI_VARS = ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS', 'BUILD_NUMBER', 'TF_BUILD'] as const;

function isCi(env: TerminalFacts['env']): boolean {
  return CI_VARS.some((k) => {
    const v = env[k];
    return v !== undefined && v !== '' && v.toLowerCase() !== 'false' && v !== '0';
  });
}

function wantsMachineOutput(argv: readonly string[]): boolean {
  return argv.some((arg, idx) => {
    if (arg === '--json' || arg.startsWith('--json=')) return true;
    if (arg === '--format') return (argv[idx + 1] ?? '') === 'json';
    return arg === '--format=json';
  });
}

/** True only for interactive human terminals outside CI and without JSON output. */
export function showStarLinks(facts: TerminalFacts): boolean {
  return facts.stdoutIsTty && facts.stdinIsTty && !isCi(facts.env) && !wantsMachineOutput(facts.argv);
}

/** Read terminal facts from the current Node process. */
export function processTerminalFacts(argv: readonly string[]): TerminalFacts {
  return {
    stdoutIsTty: process.stdout.isTTY ? true : false,
    stdinIsTty: process.stdin.isTTY ? true : false,
    env: process.env,
    argv,
  };
}
