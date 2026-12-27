/**
 * Fail-closed domain validation for MACRS property class and disposal dates.
 * Used at ledger write boundaries and by depreciation/report engines so a
 * corrupted stored class cannot surface as an undefined-property TypeError.
 */
import { compareIsoDates, parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import type { PropertyClass } from './types.ts';

export {
  assertAcquisitionOnOrBeforePlacedInService,
  resolvedAcquisitionDate,
} from './acquisition-date.ts';
export {
  classifyShortTermRentalAsset,
  isShortTermRentalAsset,
  STR_COMPLIANCE_NOTE,
} from './short-term-rental.ts';

/** Statutory IRS MACRS recovery classes supported by this engine. */
export const SUPPORTED_MACRS_CLASSES: readonly PropertyClass[] = [3, 5, 7, 10, 15, 20, 27.5, 39];

const SUPPORTED_MACRS_CLASS_SET: ReadonlySet<number> = new Set(SUPPORTED_MACRS_CLASSES);
const SUPPORTED_MACRS_CLASS_LIST = '3, 5, 7, 10, 15, 20, 27.5, 39';

/** True when value is a supported statutory MACRS recovery class. */
export function isSupportedMacrsClass(value: unknown): value is PropertyClass {
  return typeof value === 'number' && SUPPORTED_MACRS_CLASS_SET.has(value);
}

/** Fail closed unless value is a supported statutory MACRS class. */
export function assertSupportedMacrsClass(value: unknown, assetId?: string): PropertyClass {
  if (isSupportedMacrsClass(value)) return value;
  fail('INVALID_INPUT', `${assetLabel(assetId)}Unsupported MACRS property class ${formatClassValue(value)}. Supported classes: ${SUPPORTED_MACRS_CLASS_LIST}.`);
}

/** Parsed CLI/UI class input, including the STR `str-39` alias. */
export interface ParsedMacrsClassInput {
  readonly propertyClass: PropertyClass;
  readonly isShortTermRental: boolean;
}

/** Parse a CLI --class value into a supported MACRS property class. */
export function parseMacrsClassInput(raw: string): PropertyClass {
  return parseMacrsClassInputDetailed(raw).propertyClass;
}

/** Parse a CLI --class value, accepting `str-39` as 39-year STR nonresidential property. */
export function parseMacrsClassInputDetailed(raw: string): ParsedMacrsClassInput {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    fail('INVALID_INPUT', `MACRS property class is required. Supported classes: ${SUPPORTED_MACRS_CLASS_LIST}, str-39.`);
  }
  if (trimmed.toLowerCase() === 'str-39') {
    return { propertyClass: 39, isShortTermRental: true };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    fail('INVALID_INPUT', `Invalid MACRS property class "${raw}". Supported classes: ${SUPPORTED_MACRS_CLASS_LIST}, str-39.`);
  }
  return { propertyClass: assertSupportedMacrsClass(num), isShortTermRental: false };
}

/** Fail closed when a disposal date precedes the asset placed-in-service date. */
export function assertDisposalOnOrAfterPlacedInService(
  disposedDate: string,
  placedInServiceDate: string,
  assetId?: string,
): void {
  parseIsoDate(disposedDate);
  parseIsoDate(placedInServiceDate);
  if (compareIsoDates(disposedDate, placedInServiceDate) >= 0) return;
  fail(
    'INVALID_DATE',
    `Disposal date ${disposedDate} cannot precede placed-in-service date ${placedInServiceDate}${assetSuffix(assetId)}.`,
  );
}

function assetLabel(assetId: string | undefined): string {
  return assetId !== undefined && assetId.length > 0 ? `Asset "${assetId}": ` : '';
}

function assetSuffix(assetId: string | undefined): string {
  return assetId !== undefined && assetId.length > 0 ? ` for asset "${assetId}"` : '';
}

function formatClassValue(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return `"${value}"`;
  return String(value);
}
