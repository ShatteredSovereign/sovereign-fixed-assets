/**
 * Human-readable and option parsing helpers for `sfa depreciate` / `sfa form-4562`.
 */
import { formatCents } from '../core/money.ts';
import { parseMacrsClassInputDetailed } from '../engine/asset-validation.ts';
import type { DepreciationRunOptions, PortfolioDepreciationResult, PropertyClass } from '../engine/types.ts';
import { flagTrue } from './asset-add.ts';

type FlagMap = ReadonlyMap<string, string>;

function flagStr(flags: FlagMap, key: string, fallback = ''): string {
  return flags.get(key) ?? fallback;
}

/** Parse de minimis, AFS, taxpayer, and class-level bonus opt-out flags. */
export function depreciationElectionOptions(flags: FlagMap): Partial<DepreciationRunOptions> {
  const classes = parseBonusOptOutClasses(flags.get('bonus-opt-out-classes'));
  return {
    ...(flagTrue(flags, 'de-minimis-election') ? { deMinimisElection: true } : {}),
    ...(flagTrue(flags, 'afs') ? { hasApplicableFinancialStatement: true } : {}),
    ...(flags.has('taxpayer-name') ? { taxpayerName: flagStr(flags, 'taxpayer-name') } : {}),
    ...(flags.has('tin') ? { taxpayerTin: flagStr(flags, 'tin') } : {}),
    ...(flags.has('address') ? { taxpayerAddress: flagStr(flags, 'address') } : {}),
    ...(classes !== undefined ? { bonusOptOutPropertyClasses: classes } : {}),
  };
}

/** Render the human-readable depreciation schedule, including the MQ convention audit. */
export function formatDepreciationSchedule(
  book: string,
  year: number,
  result: PortfolioDepreciationResult,
): string {
  const mq = result.midQuarterTest;
  const lines = [
    `Depreciation (${book}, FY${year}) — Total: ${formatCents(result.totalDepreciationCents)}`,
    `Mid-Quarter Test: ${mq.midQuarterTriggered ? 'MQ Triggered (>40% Q4)' : 'HY Convention'}`,
    conventionAuditLine(mq),
    ...result.complianceNotes.map((note) => `Compliance: ${note}`),
    ...deMinimisLines(result),
    ...result.rows.map((r) => `  ${r.assetId} ${r.assetName}: ${formatCents(r.totalCurrentDepreciationCents)} (End Basis: ${formatCents(r.endingAdjustedBasisCents)})`),
  ];
  return lines.join('\n');
}

function conventionAuditLine(mq: PortfolioDepreciationResult['midQuarterTest']): string {
  return `Convention audit: applied=${mq.conventionApplied} Q4 basis=${mq.q4PersonalPropertyBasisCents.toString()}c total personal=${mq.totalPersonalPropertyBasisCents.toString()}c Q4 pct=${formatBpsPercent(mq.q4PercentageBps)} excluded=${String(mq.excludedItemsCount)}`;
}

function deMinimisLines(result: PortfolioDepreciationResult): readonly string[] {
  const lines: string[] = [];
  if (result.totalDeMinimisExpenseCents > 0n) {
    lines.push(`De minimis safe harbor expense: ${formatCents(result.totalDeMinimisExpenseCents)}`);
  }
  if (result.deMinimisElectionStatement !== undefined) {
    lines.push(result.deMinimisElectionStatement.statementText);
  }
  return lines;
}

function parseBonusOptOutClasses(raw: string | undefined): readonly PropertyClass[] | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  return raw.split(',').map((token) => parseMacrsClassInputDetailed(token).propertyClass);
}

function formatBpsPercent(bps: bigint): string {
  const whole = bps / 100n;
  const frac = (bps % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}%`;
}
