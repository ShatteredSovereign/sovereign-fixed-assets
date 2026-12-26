/**
 * Typed domain errors for sovereign-fixed-assets.
 * Every failure carries a stable machine-readable code for CLI, UI, and module callers.
 */

/** Machine-readable error codes emitted by sovereign-fixed-assets. */
export type FixedAssetErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_MONEY'
  | 'INVALID_DATE'
  | 'INVALID_RATE'
  | 'ASSET_NOT_FOUND'
  | 'DUPLICATE_ASSET'
  | 'ALREADY_DISPOSED'
  | 'NOT_ELIGIBLE_1031'
  | 'PATH_TRAVERSAL'
  | 'SYMLINK_REJECTED'
  | 'STORAGE_CORRUPT'
  | 'UNSUPPORTED_CSV'
  | 'RBAC_DENIED'
  | 'MISSING_TY2025_ACQUISITION_DATE'
  | 'SOURCE_YEAR_NOT_FOUND'
  | 'INVALID_ROLLOVER_YEAR'
  | 'ARCHIVE_TAMPERED'
  | 'CLIENT_BOOK_IMMUTABLE';

/** Structured error thrown across the fixed-assets engine and store. */
export class FixedAssetError extends Error {
  readonly code: FixedAssetErrorCode;

  constructor(code: FixedAssetErrorCode, message: string) {
    super(message);
    this.name = 'FixedAssetError';
    this.code = code;
  }
}

/** Convenience helper to throw a typed FixedAssetError. */
export function fail(code: FixedAssetErrorCode, message: string): never {
  throw new FixedAssetError(code, message);
}

/** Guard finite non-negative integer inputs (FM-029). */
export function assertFiniteNumber(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    fail('INVALID_INPUT', `${label} must be a finite number`);
  }
  return value;
}
