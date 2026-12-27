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
  isMissingTy2025AcquisitionDate,
  isMissingPostTy2025AcquisitionDate,
  tcjaPhaseDownBonusBps,
  TY2025_CONSERVATIVE_BONUS_BPS,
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
  DepreciationWarning,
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
export { evaluateMidQuarterTest, isRealPropertyClass, resolveEffectiveConvention, type MidQuarterTestOptions } from './engine/mid-quarter.ts';
export {
  resolvedAcquisitionDate,
  assertAcquisitionOnOrBeforePlacedInService,
} from './engine/acquisition-date.ts';
export {
  classifyShortTermRentalAsset,
  isShortTermRentalAsset,
  STR_CLASS_TOKEN,
  STR_COMPLIANCE_NOTE,
} from './engine/short-term-rental.ts';
export {
  assertDeMinimisWithinThreshold,
  buildDeMinimisElectionStatement,
  collectDeMinimisAssetIds,
  deMinimisThresholdCents,
  isDeMinimisExpensedAsset,
  DE_MINIMIS_THRESHOLD_AFS_CENTS,
  DE_MINIMIS_THRESHOLD_NO_AFS_CENTS,
  type DeMinimisElectionOptions,
  type DeMinimisElectionStatement,
} from './engine/de-minimis.ts';
export { computeGaapYear } from './engine/book-gaap.ts';
export { computeTaxBookYear, type TaxBookYearInput } from './engine/book-tax.ts';
export { applySec280fCeiling, passengerAutoBusinessUseCapCents } from './engine/sec280f.ts';
export {
  assertTy2025AcquisitionDates,
  collectTy2025AcquisitionDateWarnings,
  isTy2025BonusEligibleAsset,
  MISSING_TY2025_ACQUISITION_DATE,
  MISSING_ACQUISITION_DATE,
} from './engine/ty2025-bonus-guard.ts';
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
  type Form4562Workpaper,
} from './reports/form-4562.ts';
export { type Form4562MacrsLine } from './reports/form-4562-part-iii.ts';
export { buildForm4562PartI, type Form4562PartI, type Form4562PartIOptions } from './reports/form-4562-part-i.ts';
export { generateForm4797, type Form4797Workpaper } from './reports/form-4797.ts';
export {
  buildGlSyncBatch,
  DEFAULT_ACCUM_DEPRECIATION,
  DEFAULT_DEPRECIATION_EXPENSE,
  resolveGlAccount,
  type GlAccountRef,
  type GlJournalEntry,
  type GlJournalLine,
  type GlSyncAccountOverrides,
  type GlSyncBatch,
  type GlSyncBatchOptions,
} from './reports/gl-sync.ts';
export { exportAssetsToCsv, importAssetsFromCsv, importAssetsFromCsvDetailed, type CsvImportDetailedResult, type CsvImportFormat } from './reports/csv-migration.ts';
export { importQuickBooksFixedAssetCsv, type QuickBooksImportResult, type QuickBooksImportWarning } from './reports/quickbooks-csv.ts';
export {
  ENTITY_PROFILE_FILENAME,
  ENTITY_PROFILE_SCHEMA,
  formatEntityProfileSummary,
  maskEin,
  parseEntityProfile,
  readEntityProfile,
  writeEntityProfile,
  type EntityProfile,
  type EntityProfileWriteInput,
} from './store/entity-profile.ts';
export { openWorkspaceContext, type OpenWorkspaceOptions } from './store/workspace-context.ts';
export { canonicalEquals, canonicalJson, canonicalSha256, parseCanonicalJson, toCanonicalValue } from './core/fs-atomic.ts';
export { FixedAssetsStore, type SeatRole } from './store/asset-store.ts';
export { migrateLedgerDocument, type LedgerDocument } from './store/ledger-schema.ts';
export {
  getClientAssetBook,
  listClientAssetBooks,
  listClientForm4562Schedules,
  listClientYears,
  setLedgerClientContext,
  snapshotClientYear,
  type ClientAssetBook,
  type SnapshotClientYearInput,
} from './store/client-books.ts';
export {
  rolloverAssetBook,
  rolloverClientYear,
  type RolloverClientYearInput,
  type RolloverClientYearResult,
  type RolloverSummary,
} from './store/client-rollover.ts';
export {
  CLIENT_ARCHIVE_SCHEMA,
  exportClientArchive,
  verifyClientArchive,
  type ClientArchiveManifest,
} from './reports/client-archive.ts';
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
export { assertLoopbackHost, startFixedAssetsUiServer, type FixedAssetsUiServer } from './ui/server.ts';
export {
  EMBEDDED_LICENSE_PUBLIC_KEY,
  embeddedLicensePublicKeyBytes,
  embeddedLicensePublicKeySha256,
  rawEd25519PublicKeyToSpki,
  resolveLicensePublicKey,
} from './support/license-public-key.ts';
export {
  fixedAssetsGateFailure,
  issuedAtIsoDate,
  readVerifiedLicenseMeta,
  skuCoversFixedAssets,
  updateWindowThrough,
  type ProductGateFailure,
  type VerifiedLicenseMeta,
} from './support/product-entitlement.ts';
export {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  licenseKeyFingerprint,
  LICENSE_PERPETUAL_NOTICE,
  readActivatedLicenseKey,
  type ActiveLicenseStatus,
} from './support/license-store.ts';
export { loadLicensePublicKey, verifyLicenseEntitlement } from './support/licensing.ts';
