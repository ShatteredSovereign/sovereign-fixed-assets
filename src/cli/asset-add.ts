/**
 * CLI helpers that build an AssetRecord from `sfa add` flags.
 */
import { parseMoneyToCents } from '../core/money.ts';
import { parseListedPropertyInput, parseMacrsClassInputDetailed } from '../engine/asset-validation.ts';
import type { AssetCategory, AssetRecord, PropertyClass } from '../engine/types.ts';

type FlagMap = ReadonlyMap<string, string>;

const RESIDENTIAL_CLASS = 27.5;
const NONRESIDENTIAL_CLASS = 39;

function flagStr(flags: FlagMap, key: string, fallback = ''): string {
  return flags.get(key) ?? fallback;
}

/** Build an asset register record from parsed `sfa add` flags. */
export function buildAssetFromAddFlags(flags: FlagMap): AssetRecord {
  const parsed = parseMacrsClassInputDetailed(flagStr(flags, 'class', '5'));
  const str = parsed.isShortTermRental || flagTrue(flags, 'short-term-rental');
  const propertyClass = str ? 39 : parsed.propertyClass;
  return {
    ...addAssetIdentity(flags, propertyClass, str),
    ...addAssetTaxFlags(flags, propertyClass, str),
    gaap: addAssetGaap(flags, propertyClass),
  };
}

function addAssetIdentity(
  flags: FlagMap,
  propertyClass: PropertyClass,
  str: boolean,
): Pick<AssetRecord, 'id' | 'name' | 'category' | 'placedInServiceDate' | 'costCents'> & Partial<AssetRecord> {
  const acquired = acquisitionDateFromFlags(flags);
  return {
    id: flagStr(flags, 'id'),
    name: flagStr(flags, 'name'),
    category: flagStr(flags, 'category', defaultCategoryForClass(propertyClass, str)) as AssetCategory,
    placedInServiceDate: flagStr(flags, 'date'),
    costCents: parseMoneyToCents(flagStr(flags, 'cost', '0')),
    ...(acquired !== undefined ? { acquisitionDate: acquired } : {}),
  };
}

function addAssetTaxFlags(
  flags: FlagMap,
  propertyClass: PropertyClass,
  str: boolean,
): Pick<AssetRecord, 'propertyClass' | 'taxMethod' | 'sec179RequestedCents' | 'bonusOptOut' | 'listedProperty' | 'businessUseBps'> & Partial<AssetRecord> {
  return {
    propertyClass,
    taxMethod: flagStr(flags, 'method') === 'macrs-ads' ? 'macrs-ads' : 'macrs-gds',
    sec179RequestedCents: parseMoneyToCents(flagStr(flags, 'sec179', '0')),
    bonusOptOut: flagTrue(flags, 'bonus-opt-out'),
    listedProperty: parseListedPropertyInput(flagStr(flags, 'listed', 'none')),
    businessUseBps: parseMoneyToCents(flagStr(flags, 'biz-use', '100')),
    ...(str ? { isShortTermRental: true, assetClass: 'str-39' as const } : {}),
    ...(flagTrue(flags, 'de-minimis') ? { deMinimisSafeHarbor: true } : {}),
  };
}

function addAssetGaap(flags: FlagMap, propertyClass: PropertyClass): AssetRecord['gaap'] {
  return {
    method: flagStr(flags, 'gaap-method', 'sl') as 'sl' | 'ddb' | 'uop',
    usefulLifeYears: Number(flagStr(flags, 'gaap-life', String(Math.ceil(propertyClass)))),
    salvageValueCents: parseMoneyToCents(flagStr(flags, 'salvage', '0')),
  };
}

function defaultCategoryForClass(propertyClass: PropertyClass, str: boolean): AssetCategory {
  if (str || propertyClass === NONRESIDENTIAL_CLASS) return 'commercial-building';
  if (propertyClass === RESIDENTIAL_CLASS) return 'residential-building';
  return 'machinery-equipment';
}

function acquisitionDateFromFlags(flags: FlagMap): string | undefined {
  if (flags.has('acquisition-date')) return flagStr(flags, 'acquisition-date');
  if (flags.has('acquired-date')) return flagStr(flags, 'acquired-date');
  return undefined;
}

/** True when a CLI flag is present and not explicitly false. */
export function flagTrue(flags: FlagMap, key: string): boolean {
  if (!flags.has(key)) return false;
  const value = flagStr(flags, key, 'true');
  return value === 'true' || value === '';
}
