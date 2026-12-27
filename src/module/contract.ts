/**
 * Sovereign Suite Module Contract (sovereign.module.v1) for sovereign-fixed-assets.
 * Works 100% standalone (user-chosen data folder, zero dependency on sovereign-accounting)
 * AND bolts seamlessly into sovereign-accounting's Unified Suite Shell & SuiteContextBus.
 */
import { dirname, resolve } from 'node:path';
import { FixedAssetsStore, type SeatRole } from '../store/asset-store.ts';
import { readEntityProfile } from '../store/entity-profile.ts';
import { projectPortfolioDepreciation, runPortfolioDepreciation } from '../engine/portfolio.ts';
import type { BookType, PortfolioDepreciationResult } from '../engine/types.ts';
import { generateForm4562, type Form4562Workpaper } from '../reports/form-4562.ts';
import { generateForm4797, type Form4797Workpaper } from '../reports/form-4797.ts';
import { buildGlSyncBatch, type GlSyncAccountOverrides, type GlSyncBatch } from '../reports/gl-sync.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';

/** Canonical Sovereign Suite module contract identifier. */
export const SOVEREIGN_MODULE_CONTRACT = 'sovereign.module.v1';

/** Canonical module contract tag for sovereign-fixed-assets. */
export const FIXED_ASSETS_CONTRACT_TAG = 'sovereign.fixed-assets.v1';

/** Shared top-bar context shape matching sovereign-accounting's SuiteContextState. */
export interface SuiteContextState {
  readonly activeCompanyId: string | null;
  readonly activeCompanyName: string;
  readonly activeBooksPath: string | null;
  readonly taxYear: number;
  readonly activeSeatId: string | null;
  readonly activeSeatName: string;
  readonly activeSeatRole: SeatRole;
  readonly updatedAt: string;
  readonly entityType?: string;
  readonly fiscalYearStart?: string;
  readonly stateCode?: string;
}

/** Declarative module manifest matching sovereign.module.v1. */
export interface FixedAssetsModuleManifest {
  readonly contract: typeof SOVEREIGN_MODULE_CONTRACT;
  readonly moduleContractTag: typeof FIXED_ASSETS_CONTRACT_TAG;
  readonly id: 'fixed-assets';
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly required: false;
  readonly defaultEnabled: true;
  readonly navRoutes: readonly string[];
  readonly dataTables: readonly string[];
  readonly standalone: true;
  readonly storageSubdir: 'fixed-assets';
}

/** Exported sovereign.module.v1 manifest for sovereign-fixed-assets. */
export const FIXED_ASSETS_MODULE_MANIFEST: FixedAssetsModuleManifest = {
  contract: SOVEREIGN_MODULE_CONTRACT,
  moduleContractTag: FIXED_ASSETS_CONTRACT_TAG,
  id: 'fixed-assets',
  name: 'Fixed Assets',
  version: '0.2.0',
  description:
    'Multi-book MACRS/GAAP/AMT/State depreciation schedules, Section 179, Bonus, §280F listed property, disposals, §1031 exchanges, Form 4562 & Form 4797.',
  required: false,
  defaultEnabled: true,
  navRoutes: ['/fixed-assets', '/fixed-assets/schedule', '/fixed-assets/forms'],
  dataTables: ['fixed_assets'],
  standalone: true,
  storageSubdir: 'fixed-assets',
};

/** Create a standalone SuiteContextState pointing at any user-chosen local data folder. */
export function createStandaloneContext(options: {
  readonly dataDir: string;
  readonly companyName?: string;
  readonly taxYear?: number;
  readonly seatName?: string;
  readonly seatRole?: SeatRole;
}): SuiteContextState {
  return {
    activeCompanyId: 'standalone',
    activeCompanyName: options.companyName ?? 'Standalone Fixed Assets',
    activeBooksPath: resolve(options.dataDir),
    taxYear: options.taxYear ?? new Date().getUTCFullYear(),
    activeSeatId: 'local-owner',
    activeSeatName: options.seatName ?? 'Local Owner',
    activeSeatRole: options.seatRole ?? 'owner',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Resolve the non-destructive base directory from a SuiteContextState.
 * If activeBooksPath points to a SQLite file, uses its parent folder; otherwise uses the folder directly.
 * Data is always stored under <baseDir>/fixed-assets/ so toggling the module OFF never deletes data.
 */
export function resolveFixedAssetsBaseDir(ctx: SuiteContextState, fallbackDir = process.cwd()): string {
  if (ctx.activeBooksPath === null || ctx.activeBooksPath.trim().length === 0) {
    return resolve(fallbackDir);
  }
  const normalized = resolve(ctx.activeBooksPath);
  if (/\.(sqlite|sqlite3|db)$/i.test(normalized)) {
    return dirname(normalized);
  }
  return normalized;
}

/** Live bolted-in (or standalone) adapter bound to a SuiteContextState. */
export interface FixedAssetsModuleAdapter {
  readonly manifest: FixedAssetsModuleManifest;
  readonly context: SuiteContextState;
  readonly store: FixedAssetsStore;
  runDepreciation(book?: BookType, regime?: TaxRegime): PortfolioDepreciationResult;
  project(years?: number, book?: BookType): readonly PortfolioDepreciationResult[];
  form4562(regime?: TaxRegime): Form4562Workpaper;
  form4797(regime?: TaxRegime): Form4797Workpaper;
  exportGlBatch(book?: BookType, regime?: TaxRegime, accounts?: GlSyncAccountOverrides): GlSyncBatch;
}

/** Mount sovereign-fixed-assets against either a sovereign-accounting SuiteContextState or standalone context. */
export function createFixedAssetsModuleAdapter(
  context: SuiteContextState,
  fallbackDir?: string,
): FixedAssetsModuleAdapter {
  const baseDir = resolveFixedAssetsBaseDir(context, fallbackDir);
  const store = new FixedAssetsStore(baseDir);
  const hydrated = hydrateFromProfile(context, baseDir);

  return {
    manifest: FIXED_ASSETS_MODULE_MANIFEST,
    context: hydrated,
    store,
    runDepreciation(book: BookType = 'federal-tax', regime: TaxRegime = 'obbba') {
      return runPortfolioDepreciation(store.listAssets(), {
        taxYear: hydrated.taxYear,
        book,
        regime,
      });
    },
    project(years = 5, book: BookType = 'federal-tax') {
      return projectPortfolioDepreciation(store.listAssets(), hydrated.taxYear, years, book);
    },
    form4562(regime: TaxRegime = 'obbba') {
      return generateForm4562(store.listAssets(), hydrated.taxYear, { regime });
    },
    form4797(regime: TaxRegime = 'obbba') {
      return generateForm4797(store.listAssets(), hydrated.taxYear, regime);
    },
    exportGlBatch(book: BookType = 'gaap', regime: TaxRegime = 'obbba', accounts?: GlSyncAccountOverrides) {
      return buildGlSyncBatch(store.listAssets(), hydrated.taxYear, book, { regime, ...accounts });
    },
  };
}

function hydrateFromProfile(context: SuiteContextState, baseDir: string): SuiteContextState {
  const profile = readEntityProfile(baseDir);
  if (profile === null) return context;
  return {
    ...context,
    activeCompanyId: profile.companyId.length > 0 ? profile.companyId : context.activeCompanyId,
    activeCompanyName: profile.legalName.length > 0 ? profile.legalName : context.activeCompanyName,
    ...(profile.entityType.length > 0 ? { entityType: profile.entityType } : {}),
    ...(profile.fiscalYearStart.length > 0 ? { fiscalYearStart: profile.fiscalYearStart } : {}),
    ...(profile.state.length > 0 ? { stateCode: profile.state } : {}),
  };
}
