/**
 * De Minimis Safe Harbor election under Treas. Reg. §1.263(a)-1(f).
 * $2,500 per item/invoice without an AFS; $5,000 with an applicable financial statement.
 * Qualifying tagged items are expensed immediately and excluded from MACRS / MQ / Form 4562.
 *
 * CPA REVIEW ITEM: confirm the annual election, AFS status, and per-item/invoice amounts
 * before taxpayer filing.
 */
import { formatCents } from '../core/money.ts';
import { fail } from '../core/errors.ts';
import type { AssetRecord } from './types.ts';

/** $2,500.00 per item/invoice when the taxpayer has no applicable financial statement. */
export const DE_MINIMIS_THRESHOLD_NO_AFS_CENTS = 250_000n;

/** $5,000.00 per item/invoice when the taxpayer has an applicable financial statement. */
export const DE_MINIMIS_THRESHOLD_AFS_CENTS = 500_000n;

/** Annual de minimis election inputs for a depreciation / Form 4562 run. */
export interface DeMinimisElectionOptions {
  readonly deMinimisElection?: boolean;
  readonly hasApplicableFinancialStatement?: boolean;
  readonly taxpayerName?: string;
  readonly taxpayerTin?: string;
  readonly taxpayerAddress?: string;
}

/** JSON + human-readable Treas. Reg. §1.263(a)-1(f) election statement. */
export interface DeMinimisElectionStatement {
  readonly title: 'Section 1.263(a)-1(f) de minimis safe harbor election';
  readonly taxpayerName: string;
  readonly taxpayerTin: string;
  readonly taxpayerAddress: string;
  readonly taxYear: number;
  readonly hasApplicableFinancialStatement: boolean;
  readonly thresholdCents: bigint;
  readonly thresholdDisplay: string;
  readonly statementText: string;
}

/** Per-item/invoice threshold in cents for the taxpayer's AFS status. */
export function deMinimisThresholdCents(hasApplicableFinancialStatement: boolean): bigint {
  return hasApplicableFinancialStatement
    ? DE_MINIMIS_THRESHOLD_AFS_CENTS
    : DE_MINIMIS_THRESHOLD_NO_AFS_CENTS;
}

/** True when the annual election is on and the tagged item is at or under the threshold. */
export function isDeMinimisExpensedAsset(
  asset: AssetRecord,
  options: DeMinimisElectionOptions,
): boolean {
  if (options.deMinimisElection !== true) return false;
  if (asset.deMinimisSafeHarbor !== true) return false;
  return asset.costCents <= deMinimisThresholdCents(options.hasApplicableFinancialStatement === true);
}

/** Fail closed when an asset is tagged de minimis but exceeds the elected threshold. */
export function assertDeMinimisWithinThreshold(
  asset: AssetRecord,
  options: DeMinimisElectionOptions,
): void {
  if (options.deMinimisElection !== true) return;
  if (asset.deMinimisSafeHarbor !== true) return;
  const threshold = deMinimisThresholdCents(options.hasApplicableFinancialStatement === true);
  if (asset.costCents <= threshold) return;
  fail(
    'INVALID_INPUT',
    `Asset "${asset.id}" cost ${formatCents(asset.costCents)} exceeds the de minimis threshold ${formatCents(threshold)}.`,
  );
}

/** Collect asset IDs that qualify for immediate de minimis expensing this run. */
export function collectDeMinimisAssetIds(
  assets: readonly AssetRecord[],
  options: DeMinimisElectionOptions,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const asset of assets) {
    assertDeMinimisWithinThreshold(asset, options);
    if (isDeMinimisExpensedAsset(asset, options)) ids.add(asset.id);
  }
  return ids;
}

/** Build the Treas. Reg. §1.263(a)-1(f) annual election statement. */
export function buildDeMinimisElectionStatement(
  taxYear: number,
  options: DeMinimisElectionOptions,
): DeMinimisElectionStatement | undefined {
  if (options.deMinimisElection !== true) return undefined;
  const hasAfs = options.hasApplicableFinancialStatement === true;
  const thresholdCents = deMinimisThresholdCents(hasAfs);
  const taxpayerName = blankToPlaceholder(options.taxpayerName, '[Taxpayer name]');
  const taxpayerTin = blankToPlaceholder(options.taxpayerTin, '[TIN]');
  const taxpayerAddress = blankToPlaceholder(options.taxpayerAddress, '[Address]');
  const thresholdDisplay = formatCents(thresholdCents);
  const afsClause = hasAfs
    ? 'The taxpayer has an applicable financial statement.'
    : 'The taxpayer does not have an applicable financial statement.';
  const statementText = [
    'Section 1.263(a)-1(f) de minimis safe harbor election',
    `Taxpayer name: ${taxpayerName}`,
    `TIN: ${taxpayerTin}`,
    `Address: ${taxpayerAddress}`,
    `Tax year: ${String(taxYear)}`,
    'The taxpayer is making the de minimis safe harbor election under Treas. Reg. §1.263(a)-1(f).',
    afsClause,
    `Per-item or per-invoice threshold: ${thresholdDisplay}.`,
  ].join('\n');
  return {
    title: 'Section 1.263(a)-1(f) de minimis safe harbor election',
    taxpayerName,
    taxpayerTin,
    taxpayerAddress,
    taxYear,
    hasApplicableFinancialStatement: hasAfs,
    thresholdCents,
    thresholdDisplay,
    statementText,
  };
}

function blankToPlaceholder(value: string | undefined, placeholder: string): string {
  if (value === undefined) return placeholder;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : placeholder;
}
