/**
 * IRS Form 4562 (Depreciation and Amortization) line-by-line workpaper generator.
 * Deterministic tie-out from PortfolioDepreciationResult (federal-tax book).
 */
import { collectDeMinimisAssetIds } from '../engine/de-minimis.ts';
import { runPortfolioDepreciation } from '../engine/portfolio.ts';
import { classifyShortTermRentalAsset } from '../engine/short-term-rental.ts';
import type { AssetRecord, AssetYearDepreciation, MidQuarterTestResult, PropertyClass } from '../engine/types.ts';
import { getAnnualTaxLimits, type TaxRegime } from '../tax-tables/statutory-limits.ts';
import { buildForm4562PartI, type Form4562PartI } from './form-4562-part-i.ts';
import { buildForm4562PartIII, type Form4562MacrsLine } from './form-4562-part-iii.ts';
import { buildForm4562PartV, type Form4562ListedRow } from './form-4562-part-v.ts';

export type { Form4562ListedRow };

/** Complete IRS Form 4562 line-by-line workpaper. */
export interface Form4562Workpaper {
  readonly form: 'IRS Form 4562';
  readonly taxYear: number;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly midQuarterTriggered: boolean;
  readonly midQuarterTest: MidQuarterTestResult;
  readonly totalDeMinimisExpenseCents: bigint;
  readonly deMinimisElectionStatement?: {
    readonly title: string;
    readonly statementText: string;
    readonly thresholdCents: bigint;
  };
  readonly partI: Form4562PartI;
  readonly partII: {
    readonly line14SpecialAllowanceBonusCents: bigint;
  };
  readonly partIII: {
    readonly line17PriorYearMacrsCents: bigint;
    readonly sectionB: readonly Form4562MacrsLine[];
    readonly sectionCAdsTotalCents: bigint;
  };
  readonly partIV: {
    readonly line21ListedPropertyCents: bigint;
    readonly line22TotalDeductionCents: bigint;
  };
  readonly partV: ReturnType<typeof buildForm4562PartV>;
}

/** Generate a complete IRS Form 4562 workpaper for a given tax year. */
export function generateForm4562(
  assets: readonly AssetRecord[],
  taxYear: number,
  options?: {
    readonly regime?: TaxRegime;
    readonly taxableIncomeLimitCents?: bigint;
    readonly priorSec179CarryforwardCents?: bigint;
    readonly clientId?: string;
    readonly engagementId?: string;
    readonly strictTy2025AcquisitionDate?: boolean;
    readonly deMinimisElection?: boolean;
    readonly hasApplicableFinancialStatement?: boolean;
    readonly taxpayerName?: string;
    readonly taxpayerTin?: string;
    readonly taxpayerAddress?: string;
    readonly bonusOptOutPropertyClasses?: readonly PropertyClass[];
  },
): Form4562Workpaper {
  const regime = options?.regime ?? 'obbba';
  const limits = getAnnualTaxLimits(taxYear, regime);
  const classified = assets.map(classifyShortTermRentalAsset);
  const run = runPortfolioDepreciation(classified, buildForm4562RunOptions(taxYear, regime, options));
  const deMinimisIds = collectDeMinimisAssetIds(classified, options ?? {});

  const assetMap = new Map<string, AssetRecord>(classified.map((a) => [a.id, a]));
  const partV = buildForm4562PartV(run.rows, assetMap);
  const partIII = buildForm4562PartIII(run.rows, assetMap, taxYear, deMinimisIds);
  const nonListedBonus = sumNonListedBonus(run.rows, assetMap);
  const partI = buildForm4562PartI(classified, taxYear, limits, options);
  const partII = { line14SpecialAllowanceBonusCents: nonListedBonus };
  const line21 = partV.line28TotalListedDepreciationCents;

  return {
    form: 'IRS Form 4562',
    taxYear,
    ...(options?.clientId !== undefined ? { clientId: options.clientId } : {}),
    ...(options?.engagementId !== undefined ? { engagementId: options.engagementId } : {}),
    midQuarterTriggered: run.midQuarterTest.midQuarterTriggered,
    midQuarterTest: run.midQuarterTest,
    totalDeMinimisExpenseCents: run.totalDeMinimisExpenseCents,
    ...form4562ElectionStatement(run.deMinimisElectionStatement),
    partI,
    partII,
    partIII,
    partIV: {
      line21ListedPropertyCents: line21,
      line22TotalDeductionCents: crossFootLine22(partI, partII, partIII, line21),
    },
    partV,
  };
}

function form4562ElectionStatement(
  statement: { readonly title: string; readonly statementText: string; readonly thresholdCents: bigint } | undefined,
): Pick<Form4562Workpaper, 'deMinimisElectionStatement'> | Record<string, never> {
  if (statement === undefined) return {};
  return {
    deMinimisElectionStatement: {
      title: statement.title,
      statementText: statement.statementText,
      thresholdCents: statement.thresholdCents,
    },
  };
}

function crossFootLine22(
  partI: Form4562PartI,
  partII: Form4562Workpaper['partII'],
  partIII: Form4562Workpaper['partIII'],
  line21: bigint,
): bigint {
  let sectionB = 0n;
  for (const line of partIII.sectionB) sectionB += line.depreciationCents;
  return partI.line12Sec179ExpenseDeductionCents
    + partII.line14SpecialAllowanceBonusCents
    + partIII.line17PriorYearMacrsCents
    + sectionB
    + partIII.sectionCAdsTotalCents
    + line21;
}

function sumNonListedBonus(
  rows: readonly AssetYearDepreciation[],
  assetMap: ReadonlyMap<string, AssetRecord>,
): bigint {
  let sum = 0n;
  for (const r of rows) {
    const a = assetMap.get(r.assetId);
    if (a?.listedProperty === 'none') sum += r.bonusDepreciationCents;
  }
  return sum;
}

function buildForm4562RunOptions(
  taxYear: number,
  regime: TaxRegime,
  options?: {
    readonly taxableIncomeLimitCents?: bigint;
    readonly priorSec179CarryforwardCents?: bigint;
    readonly clientId?: string;
    readonly engagementId?: string;
    readonly strictTy2025AcquisitionDate?: boolean;
    readonly deMinimisElection?: boolean;
    readonly hasApplicableFinancialStatement?: boolean;
    readonly taxpayerName?: string;
    readonly taxpayerTin?: string;
    readonly taxpayerAddress?: string;
    readonly bonusOptOutPropertyClasses?: readonly PropertyClass[];
  },
) {
  return {
    taxYear,
    book: 'federal-tax' as const,
    regime,
    ...copyDefinedOptions(options),
  };
}

function copyDefinedOptions(
  options: {
    readonly taxableIncomeLimitCents?: bigint;
    readonly priorSec179CarryforwardCents?: bigint;
    readonly clientId?: string;
    readonly engagementId?: string;
    readonly strictTy2025AcquisitionDate?: boolean;
    readonly deMinimisElection?: boolean;
    readonly hasApplicableFinancialStatement?: boolean;
    readonly taxpayerName?: string;
    readonly taxpayerTin?: string;
    readonly taxpayerAddress?: string;
    readonly bonusOptOutPropertyClasses?: readonly PropertyClass[];
  } | undefined,
) {
  if (options === undefined) return {};
  return {
    ...definedField('taxableIncomeLimitCents', options.taxableIncomeLimitCents),
    ...definedField('priorSec179CarryforwardCents', options.priorSec179CarryforwardCents),
    ...definedField('clientId', options.clientId),
    ...definedField('engagementId', options.engagementId),
    ...definedField('strictTy2025AcquisitionDate', options.strictTy2025AcquisitionDate),
    ...definedField('deMinimisElection', options.deMinimisElection),
    ...definedField('hasApplicableFinancialStatement', options.hasApplicableFinancialStatement),
    ...definedField('taxpayerName', options.taxpayerName),
    ...definedField('taxpayerTin', options.taxpayerTin),
    ...definedField('taxpayerAddress', options.taxpayerAddress),
    ...definedField('bonusOptOutPropertyClasses', options.bonusOptOutPropertyClasses),
  };
}

function definedField<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  if (value === undefined) return {};
  return { [key]: value } as Partial<Record<K, V>>;
}
