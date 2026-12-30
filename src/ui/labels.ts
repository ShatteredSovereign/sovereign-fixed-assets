/**
 * Plain-language labels for depreciation methods, conventions, listed property,
 * and disposal reasons shown on the Fixed Assets screens.
 */
import type {
  Convention,
  DepreciationMethod,
  DisposalEvent,
  ListedPropertyType,
} from '../engine/types.ts';

const METHOD_LABELS: ReadonlyMap<DepreciationMethod, string> = new Map([
  ['macrs-gds', 'MACRS (general)'],
  ['macrs-ads', 'MACRS (alternative)'],
  ['sl', 'Straight-line'],
  ['ddb', 'Double-declining balance'],
  ['uop', 'Units of production'],
]);

const CONVENTION_LABELS: ReadonlyMap<Convention, string> = new Map([
  ['HY', 'Half-year'],
  ['MQ', 'Mid-quarter'],
  ['MM', 'Mid-month'],
]);

const LISTED_LABELS: ReadonlyMap<ListedPropertyType, string> = new Map([
  ['none', 'Not listed property'],
  ['passenger-auto', 'Passenger automobile'],
  ['heavy-suv', 'Heavy SUV'],
  ['other-listed', 'Other listed property'],
]);

const DISPOSAL_REASON_LABELS: ReadonlyMap<DisposalEvent['reason'], string> = new Map([
  ['sale', 'Sale'],
  ['retirement', 'Retirement'],
  ['casualty', 'Casualty or theft'],
  ['exchange-1031', 'Section 1031 exchange'],
]);

/** Readable depreciation method label. Unknown stored codes stay visible as-is. */
export function methodLabel(method: string): string {
  return METHOD_LABELS.get(method as DepreciationMethod) ?? method;
}

/** Readable MACRS convention label. */
export function conventionLabel(convention: string): string {
  return CONVENTION_LABELS.get(convention as Convention) ?? convention;
}

/** Readable listed-property label. */
export function listedPropertyLabel(listed: ListedPropertyType): string {
  return LISTED_LABELS.get(listed) ?? listed;
}

/** Readable disposal reason label. */
export function disposalReasonLabel(reason: DisposalEvent['reason']): string {
  return DISPOSAL_REASON_LABELS.get(reason) ?? reason;
}

/** Class and convention text for schedule rows, for example `5-year · Half-year`. */
export function classConventionLabel(propertyClass: number, convention: string, book?: string): string {
  if (book === 'gaap') return String(propertyClass) + '-year · Full-month';
  return String(propertyClass) + '-year · ' + conventionLabel(convention);
}
