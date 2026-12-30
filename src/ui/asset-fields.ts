/**
 * Parse UI / JSON asset fields into an AssetRecord. Existing add-asset callers
 * that omit the new fields keep the previous defaults.
 */
import { fail } from '../core/errors.ts';
import { parseMoneyToCents } from '../core/money.ts';
import {
  assertAssetCategory,
  parseListedPropertyInput,
  parseMacrsClassInputDetailed,
} from '../engine/asset-validation.ts';
import type { AssetCategory, AssetRecord, PropertyClass } from '../engine/types.ts';
import { bpsToPercent, centsField, fieldOf, flagOf, parsePercentToBps, type UiFieldBag } from './field-bag.ts';

export { bpsToPercent };

const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;

/** Parse JSON or form fields into a new or edited asset record. */
export function assetFromFields(fields: UiFieldBag, existing?: AssetRecord): AssetRecord {
  const parsed = parseMacrsClassInputDetailed(fieldOf(fields, 'propertyClass', existingClass(existing)));
  const str = parsed.isShortTermRental;
  const propertyClass = str ? 39 : parsed.propertyClass;
  return {
    ...identityFromFields(fields, existing, propertyClass, str),
    ...taxFromFields(fields, existing, propertyClass),
    ...strFlags(str),
    ...acquisitionFromFields(fields),
    ...preservedOptional(existing),
  };
}

function identityFromFields(
  fields: UiFieldBag,
  existing: AssetRecord | undefined,
  propertyClass: PropertyClass,
  str: boolean,
): Pick<AssetRecord, 'id' | 'name' | 'category' | 'placedInServiceDate' | 'costCents' | 'propertyClass'> {
  return {
    id: fieldOf(fields, 'id', existing?.id ?? ''),
    name: fieldOf(fields, 'name', existing?.name ?? ''),
    category: categoryFromFields(fields, propertyClass, str, existing),
    placedInServiceDate: fieldOf(fields, 'placedInServiceDate', existing?.placedInServiceDate ?? ''),
    costCents: parseMoneyToCents(fieldOf(fields, 'cost', existingCost(existing))),
    propertyClass,
  };
}

function taxFromFields(
  fields: UiFieldBag,
  existing: AssetRecord | undefined,
  propertyClass: PropertyClass,
): Pick<AssetRecord, 'taxMethod' | 'sec179RequestedCents' | 'bonusOptOut' | 'listedProperty' | 'businessUseBps' | 'gaap'> {
  return {
    taxMethod: taxMethodFromFields(fields, existing),
    sec179RequestedCents: parseMoneyToCents(fieldOf(fields, 'sec179', existingSec179(existing))),
    bonusOptOut: bonusOptOutFromFields(fields, existing),
    listedProperty: listedFromFields(fields, existing),
    businessUseBps: parsePercentToBps(fieldOf(fields, 'businessUse', existingBizUse(existing)), 'Business-use percentage'),
    gaap: gaapFromFields(fields, propertyClass, existing),
  };
}

function strFlags(str: boolean): Partial<AssetRecord> {
  return str ? { isShortTermRental: true, assetClass: 'str-39' } : {};
}

function acquisitionFromFields(fields: UiFieldBag): Partial<AssetRecord> {
  const acquired = fieldOf(fields, 'acquisitionDate');
  return acquired.length > 0 ? { acquisitionDate: acquired } : {};
}

function existingClass(existing: AssetRecord | undefined): string {
  if (existing === undefined) return '5';
  if (existing.isShortTermRental === true || existing.assetClass === 'str-39') return 'str-39';
  return String(existing.propertyClass);
}

function existingCost(existing: AssetRecord | undefined): string {
  return existing === undefined ? '0' : centsField(existing.costCents);
}

function existingSec179(existing: AssetRecord | undefined): string {
  return existing === undefined ? '0' : centsField(existing.sec179RequestedCents);
}

function existingBizUse(existing: AssetRecord | undefined): string {
  if (existing === undefined) return '100';
  return bpsToPercent(existing.businessUseBps);
}

function categoryFromFields(
  fields: UiFieldBag,
  propertyClass: PropertyClass,
  str: boolean,
  existing: AssetRecord | undefined,
): AssetCategory {
  const raw = fieldOf(fields, 'category');
  if (raw.length > 0) return assertAssetCategory(raw);
  if (existing !== undefined) return existing.category;
  return uiCategoryForClass(propertyClass, str);
}

function uiCategoryForClass(propertyClass: PropertyClass, str: boolean): AssetCategory {
  if (str || propertyClass === NONRESIDENTIAL_CLASS) return 'commercial-building';
  if (propertyClass === RESIDENTIAL_CLASS) return 'residential-building';
  return 'machinery-equipment';
}

function taxMethodFromFields(fields: UiFieldBag, existing: AssetRecord | undefined): AssetRecord['taxMethod'] {
  const raw = fieldOf(fields, 'taxMethod', existing?.taxMethod ?? 'macrs-gds');
  return raw === 'macrs-ads' ? 'macrs-ads' : 'macrs-gds';
}

function bonusOptOutFromFields(fields: UiFieldBag, existing: AssetRecord | undefined): boolean {
  if (fields['bonusOptOut'] === undefined) return existing?.bonusOptOut ?? false;
  return flagOf(fields, 'bonusOptOut');
}

function listedFromFields(fields: UiFieldBag, existing: AssetRecord | undefined): AssetRecord['listedProperty'] {
  const raw = fieldOf(fields, 'listedProperty', existing?.listedProperty ?? 'none');
  return parseListedPropertyInput(raw.length === 0 ? 'none' : raw);
}

function gaapFromFields(
  fields: UiFieldBag,
  propertyClass: PropertyClass,
  existing: AssetRecord | undefined,
): AssetRecord['gaap'] {
  return {
    method: gaapMethodOf(fieldOf(fields, 'gaapMethod', existing?.gaap.method ?? 'sl')),
    usefulLifeYears: gaapLifeOf(fields, propertyClass, existing),
    salvageValueCents: parseMoneyToCents(fieldOf(fields, 'salvage', existingSalvage(existing))),
  };
}

function existingSalvage(existing: AssetRecord | undefined): string {
  return existing === undefined ? '0' : centsField(existing.gaap.salvageValueCents);
}

function gaapMethodOf(raw: string): AssetRecord['gaap']['method'] {
  if (raw === 'ddb' || raw === 'uop') return raw;
  return 'sl';
}

function gaapLifeOf(fields: UiFieldBag, propertyClass: PropertyClass, existing: AssetRecord | undefined): number {
  const lifeFallback = String(existing?.gaap.usefulLifeYears ?? Math.ceil(propertyClass));
  const lifeRaw = fieldOf(fields, 'gaapLife', lifeFallback);
  const usefulLifeYears = Number(lifeRaw.length === 0 ? lifeFallback : lifeRaw);
  if (!Number.isInteger(usefulLifeYears) || usefulLifeYears <= 0) {
    fail('INVALID_INPUT', 'GAAP useful life must be a whole number of years greater than zero');
  }
  return usefulLifeYears;
}

const PRESERVED_KEYS = [
  'disposal',
  'exchange1031SourceId',
  'lineageId',
  'priorAccumulatedCents',
  'clientId',
  'engagementId',
  'state',
  'description',
] as const;

function preservedOptional(existing: AssetRecord | undefined): Partial<AssetRecord> {
  if (existing === undefined) return {};
  const out: Partial<AssetRecord> = {};
  for (const key of PRESERVED_KEYS) {
    const value = existing[key];
    if (value !== undefined) Object.assign(out, { [key]: value });
  }
  return out;
}
