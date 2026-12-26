/**
 * sovereign-fixed-assets — Deterministic multi-book fixed-asset & IRS MACRS depreciation engine.
 * Works 100% standalone or bolted into sovereign-accounting via sovereign.module.v1.
 */
export { FixedAssetError, assertFiniteNumber, fail, type FixedAssetErrorCode } from './core/errors.ts';
export {
  BPS_ONE_HUNDRED,
  PPM_ONE_HUNDRED,
  assertNonNegativeCents,
  centsToDecimalString,
  clampNonNegative,
  formatCents,
  maxBig,
  minBig,
  mulBps,
  mulDivHalfUp,
  mulPpm,
  parseMoneyToCents,
} from './core/money.ts';
export {
  compareIsoDates,
  isLongTermHolding,
  monthOfDate,
  parseIsoDate,
  quarterOfDate,
  type CalendarDate,
} from './core/dates.ts';
export { escapeCsvCell, parseCsv, sanitizeCellText, serializeCsv } from './core/csv.ts';
export {
  parseSafeJson,
  readRegularFileSafe,
  resolveContainedPath,
  sha256Hex,
  writeFileAtomic,
} from './core/fs-atomic.ts';
export {
  disposalProrationFraction,
  getMacrsGdsPersonalRates,
  type PersonalPropertyClass,
  type Quarter,
} from './tax-tables/macrs-gds.ts';
export { getMacrsNonresidential39Rates, getMacrsResidential275Rates } from './tax-tables/macrs-real.ts';
export { getAmt150DbRates, getMacrsAdsRates } from './tax-tables/macrs-ads.ts';
export {
  getAnnualTaxLimits,
  getAnnualTaxLimitsForAsset,
  luxuryAutoCapForRecoveryYear,
  resolveBonusRateBps,
  type AnnualTaxLimits,
  type LuxuryAutoCaps,
  type TaxRegime,
} from './tax-tables/statutory-limits.ts';
export type {
  AssetCategory,
  AssetRecord,
  AssetYearDepreciation,
  BookType,
  Convention,
  DepreciationMethod,
  DepreciationRunOptions,
  DisposalCalculation,
  DisposalEvent,
  Exchange1031Result,
  GaapBookConfig,
  ListedPropertyType,
  MidQuarterTestResult,
  PortfolioDepreciationResult,
  PropertyClass,
  StateBookConfig,
} from './engine/types.ts';
export { evaluateMidQuarterTest, isRealPropertyClass, resolveEffectiveConvention } from './engine/mid-quarter.ts';
export { computeGaapYear } from './engine/book-gaap.ts';
export { computeTaxBookYear, type TaxBookYearInput } from './engine/book-tax.ts';
export {
  projectPortfolioDepreciation,
  runPortfolioDepreciation,
  sumSec179ElectedCostCents,
  sumSec179EligibleCostCents,
} from './engine/portfolio.ts';
export { calculateDisposal, computeExchange1031, type Exchange1031Input } from './engine/disposals.ts';
export {
  generateForm4562,
  type Form4562ListedRow,
  type Form4562MacrsLine,
  type Form4562Workpaper,
} from './reports/form-4562.ts';
export { buildForm4562PartI, type Form4562PartI, type Form4562PartIOptions } from './reports/form-4562-part-i.ts';
export { generateForm4797, type Form4797Workpaper } from './reports/form-4797.ts';
export {
  buildGlSyncBatch,
  type GlJournalEntry,
  type GlJournalLine,
  type GlSyncBatch,
} from './reports/gl-sync.ts';
export { exportAssetsToCsv, importAssetsFromCsv, type CsvImportFormat } from './reports/csv-migration.ts';
export { FixedAssetsStore, type SeatRole } from './store/asset-store.ts';
export {
  FIXED_ASSETS_CONTRACT_TAG,
  FIXED_ASSETS_MODULE_MANIFEST,
  SOVEREIGN_MODULE_CONTRACT,
  createFixedAssetsModuleAdapter,
  createStandaloneContext,
  resolveFixedAssetsBaseDir,
  type FixedAssetsModuleAdapter,
  type FixedAssetsModuleManifest,
  type SuiteContextState,
} from './module/contract.ts';
export { escapeHtml, renderDashboardHtml, type DashboardRenderInput } from './ui/views.ts';
export { startFixedAssetsUiServer, type FixedAssetsUiServer } from './ui/server.ts';
