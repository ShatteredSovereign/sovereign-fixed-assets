/**
 * Domain types for multi-book fixed assets, depreciation schedules,
 * Section 179/Bonus/§280F limits, disposals, recapture, and §1031 exchanges.
 */
import type { PersonalPropertyClass } from '../tax-tables/macrs-gds.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';

/** Parallel depreciation books tracked per asset. */
export type BookType = 'federal-tax' | 'gaap' | 'amt' | 'state';

/** Property recovery class for IRS MACRS. */
export type PropertyClass = PersonalPropertyClass | 27.5 | 39;

/** Depreciation convention. */
export type Convention = 'HY' | 'MQ' | 'MM';

/** Depreciation calculation method. */
export type DepreciationMethod = 'macrs-gds' | 'macrs-ads' | 'sl' | 'ddb' | 'uop';

/** Listed property classification under IRC §280F. */
export type ListedPropertyType = 'none' | 'passenger-auto' | 'heavy-suv' | 'other-listed';

/** Asset category for GL mapping and reporting. */
export type AssetCategory =
  | 'computers'
  | 'machinery-equipment'
  | 'furniture-fixtures'
  | 'vehicles'
  | 'land-improvements'
  | 'residential-building'
  | 'commercial-building'
  | 'leasehold-improvements'
  | 'other';

/** GAAP book configuration for an asset. */
export interface GaapBookConfig {
  readonly method: 'sl' | 'ddb' | 'uop';
  readonly usefulLifeYears: number;
  readonly salvageValueCents: bigint;
  /** Estimated total units over useful life (required when method === 'uop'). */
  readonly totalEstimatedUnits?: number;
  /** Map of calendar taxYear -> units produced in that year (for method === 'uop'). */
  readonly annualUnits?: Readonly<Record<string, number>>;
}

/** State book conformity overrides (handles states that decouple from federal bonus / §179). */
export interface StateBookConfig {
  readonly stateCode: string;
  readonly bonusConformity: boolean;
  readonly sec179Conformity: boolean;
  readonly sec179CapCents?: bigint;
}

/** Disposal event recorded against an asset (full or partial). */
export interface DisposalEvent {
  readonly disposedDate: string;
  readonly proceedsCents: bigint;
  readonly sellingExpensesCents: bigint;
  /** Portion disposed in basis points (10_000n = 100% full disposal). */
  readonly disposedPortionBps: bigint;
  readonly reason: 'sale' | 'retirement' | 'casualty' | 'exchange-1031';
  readonly notes?: string;
}

/** IRC §1031 like-kind exchange details (real property rollover). */
export interface Exchange1031Result {
  readonly relinquishedAssetId: string;
  readonly replacementAssetId: string;
  readonly exchangeDate: string;
  readonly relinquishedAdjustedBasisCents: bigint;
  readonly fairMarketValueReceivedCents: bigint;
  readonly bootReceivedCents: bigint;
  readonly bootPaidCents: bigint;
  readonly realizedGainCents: bigint;
  readonly recognizedGainCents: bigint;
  readonly deferredGainCents: bigint;
  readonly replacementCarryoverBasisCents: bigint;
}

/** Complete fixed-asset record stored in the register. */
export interface AssetRecord {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly category: AssetCategory;
  readonly placedInServiceDate: string;
  /**
   * Optional ISO acquisition date (`YYYY-MM-DD`). TY2025 omitted dates default to 40% TCJA bonus.
   * CPA REVIEW ITEM: P.L. 119-21 §70301 / IRS Notice 2026-11 acquisition-date split.
   */
  readonly acquisitionDate?: string;
  /**
   * Alias of `acquisitionDate` accepted from JSON/CLI callers.
   * When both are present they must match.
   */
  readonly acquiredDate?: string;
  readonly costCents: bigint;
  readonly propertyClass: PropertyClass;
  /** Optional class token; `str-39` classifies a short-term rental as 39-year nonresidential. */
  readonly assetClass?: 'str-39';
  /** When true, classify the building as 39-year STR nonresidential real property. */
  readonly isShortTermRental?: boolean;
  /** When true and the annual de minimis election is on, expense the item immediately. */
  readonly deMinimisSafeHarbor?: boolean;
  readonly taxMethod: 'macrs-gds' | 'macrs-ads';
  readonly adsRecoveryYears?: number;
  /** Optional explicit convention override; when omitted, auto-computed (MM for real, HY/MQ via 40% test). */
  readonly conventionOverride?: Convention;
  /** Requested Section 179 election in cents (0n if none). */
  readonly sec179RequestedCents: bigint;
  /** Whether to elect out of Section 168(k) Bonus Depreciation for this asset. */
  readonly bonusOptOut: boolean;
  /** Listed property category (§280F). */
  readonly listedProperty: ListedPropertyType;
  /** Business-use percentage in basis points (10_000n = 100.00%). */
  readonly businessUseBps: bigint;
  /** Optional prior-year business-use bps for §280F recapture detection. */
  readonly priorBusinessUseBps?: bigint;
  /** GAAP book settings. */
  readonly gaap: GaapBookConfig;
  /** Optional state conformity settings. */
  readonly state?: StateBookConfig;
  /** Optional disposal event. */
  readonly disposal?: DisposalEvent;
  /** Optional §1031 carryover basis note. */
  readonly exchange1031SourceId?: string;
  readonly lineageId?: string;
  readonly priorAccumulatedCents?: bigint;
  readonly clientId?: string;
  readonly engagementId?: string;
}

/** Structured depreciation warning emitted by the portfolio runner. */
export interface DepreciationWarning {
  readonly code:
    | 'MISSING_TY2025_ACQUISITION_DATE'
    | 'MISSING_ACQUISITION_DATE'
    | 'SHORT_TERM_RENTAL_39_YEAR';
  readonly assetId: string;
  readonly message: string;
}

/** One annual depreciation row for a single asset and book. */
export interface AssetYearDepreciation {
  readonly assetId: string;
  readonly assetName: string;
  readonly category: AssetCategory;
  readonly book: BookType;
  readonly taxYear: number;
  readonly recoveryYear: number;
  readonly propertyClass: PropertyClass;
  readonly method: DepreciationMethod;
  readonly convention: Convention;
  readonly originalCostCents: bigint;
  readonly businessBasisCents: bigint;
  readonly sec179AllowedCents: bigint;
  readonly sec179CarryforwardCents: bigint;
  readonly bonusDepreciationCents: bigint;
  readonly regularDepreciationCents: bigint;
  readonly totalCurrentDepreciationCents: bigint;
  readonly priorAccumulatedCents: bigint;
  readonly endingAccumulatedCents: bigint;
  readonly endingAdjustedBasisCents: bigint;
  readonly section280FCapApplied: boolean;
  readonly section280FRecaptureFlag: boolean;
  /** Business-use-prorated §280F passenger-auto ceiling in cents (`0n` if not a passenger auto). */
  readonly sec280fCapCents: bigint;
  /** Immediate Treas. Reg. §1.263(a)-1(f) expense in cents (`0n` when the item is depreciated). */
  readonly deMinimisExpenseCents: bigint;
}

/** Result of the IRS 40% Mid-Quarter test for a tax year. */
export interface MidQuarterTestResult {
  readonly taxYear: number;
  readonly totalPersonalPropertyBasisCents: bigint;
  readonly q4PersonalPropertyBasisCents: bigint;
  readonly q4PercentageBps: bigint;
  readonly midQuarterTriggered: boolean;
  /** Convention applied to current-year personal property after the 40% test. */
  readonly conventionApplied: 'HY' | 'MQ';
  /** Count of current-year items excluded from the Q4 numerator and denominator. */
  readonly excludedItemsCount: number;
}

/** Portfolio-level depreciation run options. */
export interface DepreciationRunOptions {
  readonly taxYear: number;
  readonly book: BookType;
  readonly regime?: TaxRegime;
  /** Taxable income limit for Section 179 (undefined = unlimited). */
  readonly taxableIncomeLimitCents?: bigint;
  /** Prior-year Section 179 carryforward entering this tax year. */
  readonly priorSec179CarryforwardCents?: bigint;
  /** When true, fail closed if a TY2025 bonus-eligible asset omits `acquisitionDate`. */
  readonly strictTy2025AcquisitionDate?: boolean;
  /** Optional client identifier copied onto the run result when present. */
  readonly clientId?: string;
  /** Optional engagement identifier copied onto the run result when present. */
  readonly engagementId?: string;
  /** Elect out of §168(k) bonus for every asset in these MACRS classes. */
  readonly bonusOptOutPropertyClasses?: readonly PropertyClass[];
  /** Annual Treas. Reg. §1.263(a)-1(f) de minimis safe harbor election. */
  readonly deMinimisElection?: boolean;
  /** When true, the de minimis threshold is $5,000; otherwise $2,500. */
  readonly hasApplicableFinancialStatement?: boolean;
  readonly taxpayerName?: string;
  readonly taxpayerTin?: string;
  readonly taxpayerAddress?: string;
}

/** Portfolio-level depreciation run result. */
export interface PortfolioDepreciationResult {
  readonly taxYear: number;
  readonly book: BookType;
  readonly midQuarterTest: MidQuarterTestResult;
  readonly sec179DollarLimitCents: bigint;
  readonly sec179PhaseoutReductionCents: bigint;
  readonly sec179TotalAllowedCents: bigint;
  readonly sec179CarryforwardOutCents: bigint;
  readonly totalBonusCents: bigint;
  readonly totalRegularDepreciationCents: bigint;
  readonly totalDepreciationCents: bigint;
  readonly rows: readonly AssetYearDepreciation[];
  /** Structured warnings (empty when none). */
  readonly warnings: readonly DepreciationWarning[];
  /** STR / other statutory compliance notes for the schedule. */
  readonly complianceNotes: readonly string[];
  /** Immediate de minimis safe-harbor expense for the tax year. */
  readonly totalDeMinimisExpenseCents: bigint;
  /** Treas. Reg. §1.263(a)-1(f) election statement when the annual election is on. */
  readonly deMinimisElectionStatement?: {
    readonly title: string;
    readonly taxpayerName: string;
    readonly taxpayerTin: string;
    readonly taxpayerAddress: string;
    readonly taxYear: number;
    readonly hasApplicableFinancialStatement: boolean;
    readonly thresholdCents: bigint;
    readonly thresholdDisplay: string;
    readonly statementText: string;
  };
  readonly clientId?: string;
  readonly engagementId?: string;
}

/** Calculated gain/loss and IRC §1245 / §1250 recapture for a disposal. */
export interface DisposalCalculation {
  readonly assetId: string;
  readonly assetName: string;
  readonly placedInServiceDate: string;
  readonly disposedDate: string;
  readonly isRealProperty: boolean;
  readonly isLongTerm: boolean;
  readonly disposedPortionBps: bigint;
  readonly allocatedCostCents: bigint;
  readonly allocatedAccumulatedDeprCents: bigint;
  readonly adjustedBasisCents: bigint;
  readonly netProceedsCents: bigint;
  readonly realizedGainLossCents: bigint;
  readonly section1245OrdinaryRecaptureCents: bigint;
  readonly section1250UnrecapturedGainCents: bigint;
  /** Alias of `section1250UnrecapturedGainCents` for Spec D / Form 4797 unrecaptured §1250 gain. */
  readonly unrecapturedSec1250GainCents: bigint;
  /** Ordinary §1250 recapture. $0 for post-1986 straight-line MACRS real property (CPA REVIEW ITEM). */
  readonly section1250OrdinaryRecaptureCents: bigint;
  readonly sec1250OrdinaryRecaptureCents: bigint;
  readonly section1231GainLossCents: bigint;
  readonly sec1231GainCents: bigint;
  readonly ordinaryGainLossCents: bigint;
  /** GAAP book accumulated depreciation allocated to the disposed portion. */
  readonly gaapAccumulatedDeprCents: bigint;
  /** GAAP book adjusted basis of the disposed portion. */
  readonly gaapAdjustedBasisCents: bigint;
  /**
   * GAAP book realized gain (positive) or loss (negative) on disposal.
   * Book depreciation uses the full-month convention: PIS month included,
   * disposal month excluded.
   */
  readonly gaapRealizedGainLossCents: bigint;
}
