/**
 * Map QuickBooks Fixed Asset List categories and recovery labels onto MACRS
 * classes. Ambiguous labels stay importable and emit a review warning.
 */
import type { AssetCategory, Convention, PropertyClass } from '../engine/types.ts';

/** Confidence of a QuickBooks category → MACRS mapping. */
export type MappingConfidence = 'high' | 'low';

/** Result of mapping one QuickBooks asset type / category cell. */
export interface QbCategoryMapping {
  readonly category: AssetCategory;
  readonly propertyClass: PropertyClass;
  readonly convention: Convention;
  readonly confidence: MappingConfidence;
  readonly reason: string;
}

interface CategoryRule {
  readonly needles: readonly string[];
  readonly category: AssetCategory;
  readonly propertyClass: PropertyClass;
  readonly confidence: MappingConfidence;
  readonly reason: string;
}

const RULES: readonly CategoryRule[] = [
  { needles: ['computer', 'laptop', 'server', 'software'], category: 'computers', propertyClass: 5, confidence: 'high', reason: 'computers / information systems are 5-year MACRS' },
  { needles: ['automobile', 'auto', 'vehicle', 'truck', 'van', 'car'], category: 'vehicles', propertyClass: 5, confidence: 'high', reason: 'passenger autos and light trucks are 5-year MACRS' },
  { needles: ['furniture', 'fixture'], category: 'furniture-fixtures', propertyClass: 7, confidence: 'high', reason: 'furniture and fixtures are 7-year MACRS' },
  { needles: ['land improvement', 'landimprovement', 'parking', 'sidewalk'], category: 'land-improvements', propertyClass: 15, confidence: 'high', reason: 'land improvements are 15-year MACRS' },
  { needles: ['residential'], category: 'residential-building', propertyClass: 27.5, confidence: 'high', reason: 'residential rental real property is 27.5-year MACRS' },
  { needles: ['commercial', 'nonresidential', 'office building', 'warehouse'], category: 'commercial-building', propertyClass: 39, confidence: 'high', reason: 'nonresidential real property is 39-year MACRS' },
  { needles: ['leasehold'], category: 'leasehold-improvements', propertyClass: 15, confidence: 'low', reason: 'leasehold improvements may be 15-year QIP or the building life; confirm recovery period' },
  { needles: ['machinery', 'equipment'], category: 'machinery-equipment', propertyClass: 7, confidence: 'low', reason: 'machinery/equipment may be 5-year or 7-year; defaulted to 7-year pending review' },
  { needles: ['building'], category: 'commercial-building', propertyClass: 39, confidence: 'low', reason: 'generic Building may be residential 27.5-year or commercial 39-year' },
  { needles: ['land'], category: 'other', propertyClass: 39, confidence: 'low', reason: 'land is non-depreciable; confirm this row is not bare land' },
];

const MACRS_RESIDENTIAL_YEARS = 27.5;
const MACRS_COMMERCIAL_YEARS = 39;
const SUPPORTED = new Set<number>([3, 5, 7, 10, 15, 20, MACRS_RESIDENTIAL_YEARS, MACRS_COMMERCIAL_YEARS]);

/** Map a QuickBooks Asset Type / Category label, optionally overridden by Useful Life. */
export function mapQuickBooksCategory(rawType: string, usefulLifeRaw: string): QbCategoryMapping {
  const life = parseRecoveryYears(usefulLifeRaw);
  const fromType = matchCategory(rawType);
  if (life !== null && SUPPORTED.has(life)) {
    return withExplicitLife(fromType, life);
  }
  if (fromType !== null) return fromType;
  return {
    category: 'other',
    propertyClass: 5,
    convention: 'HY',
    confidence: 'low',
    reason: 'QuickBooks category and useful life were missing or unrecognized; defaulted to 5-year pending review',
  };
}

/** Map a QuickBooks Method cell onto GDS vs ADS. */
export function mapQuickBooksMethod(raw: string): { readonly taxMethod: 'macrs-gds' | 'macrs-ads'; readonly ads: boolean } {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned.includes('ads') || cleaned.includes('straight')) {
    return { taxMethod: 'macrs-ads', ads: true };
  }
  return { taxMethod: 'macrs-gds', ads: false };
}

function withExplicitLife(fromType: QbCategoryMapping | null, life: number): QbCategoryMapping {
  const propertyClass = life as PropertyClass;
  const category = fromType?.category ?? categoryFromClass(propertyClass);
  const convention: Convention = isRealPropertyClass(propertyClass) ? 'MM' : 'HY';
  return {
    category,
    propertyClass,
    convention,
    confidence: 'high',
    reason: `useful life ${life} maps to MACRS ${life}-year`,
  };
}

function matchCategory(rawType: string): QbCategoryMapping | null {
  const cleaned = rawType.trim().toLowerCase();
  if (cleaned.length === 0) return null;
  for (const rule of RULES) {
    if (rule.needles.some((n) => cleaned.includes(n))) {
      const convention: Convention = isRealPropertyClass(rule.propertyClass) ? 'MM' : 'HY';
      return {
        category: rule.category,
        propertyClass: rule.propertyClass,
        convention,
        confidence: rule.confidence,
        reason: rule.reason,
      };
    }
  }
  return null;
}

function categoryFromClass(propertyClass: PropertyClass): AssetCategory {
  if (propertyClass === MACRS_RESIDENTIAL_YEARS) return 'residential-building';
  if (propertyClass === MACRS_COMMERCIAL_YEARS) return 'commercial-building';
  if (propertyClass === 15) return 'land-improvements';
  if (propertyClass === 7) return 'furniture-fixtures';
  return 'machinery-equipment';
}

function isRealPropertyClass(propertyClass: PropertyClass): boolean {
  return propertyClass === MACRS_RESIDENTIAL_YEARS || propertyClass === MACRS_COMMERCIAL_YEARS;
}

function parseRecoveryYears(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase().replace(/years?/, '').trim();
  if (trimmed.length === 0) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}
