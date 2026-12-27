/**
 * Deterministic JSON serialization/deserialization for AssetRecord (exact bigint strings).
 */
import type { AssetRecord, DisposalEvent } from '../engine/types.ts';

/** Serialized representation of an AssetRecord stored on disk. */
export interface SerializedAsset {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly category: AssetRecord['category'];
  readonly placedInServiceDate: string;
  readonly acquisitionDate?: string;
  readonly acquiredDate?: string;
  readonly costCents: string;
  readonly propertyClass: AssetRecord['propertyClass'];
  readonly assetClass?: AssetRecord['assetClass'];
  readonly isShortTermRental?: boolean;
  readonly deMinimisSafeHarbor?: boolean;
  readonly taxMethod: AssetRecord['taxMethod'];
  readonly adsRecoveryYears?: number;
  readonly conventionOverride?: AssetRecord['conventionOverride'];
  readonly sec179RequestedCents: string;
  readonly bonusOptOut: boolean;
  readonly listedProperty: AssetRecord['listedProperty'];
  readonly businessUseBps: string;
  readonly priorBusinessUseBps?: string;
  readonly gaap: {
    readonly method: AssetRecord['gaap']['method'];
    readonly usefulLifeYears: number;
    readonly salvageValueCents: string;
    readonly totalEstimatedUnits?: number;
    readonly annualUnits?: Readonly<Record<string, number>>;
  };
  readonly state?: {
    readonly stateCode: string;
    readonly bonusConformity: boolean;
    readonly sec179Conformity: boolean;
    readonly sec179CapCents?: string;
  };
  readonly disposal?: {
    readonly disposedDate: string;
    readonly proceedsCents: string;
    readonly sellingExpensesCents: string;
    readonly disposedPortionBps: string;
    readonly reason: DisposalEvent['reason'];
    readonly notes?: string;
  };
  readonly exchange1031SourceId?: string;
  readonly lineageId?: string;
  readonly priorAccumulatedCents?: string;
  readonly clientId?: string;
  readonly engagementId?: string;
}

function serializeOptionalMeta(a: AssetRecord): Partial<SerializedAsset> {
  const out: Partial<SerializedAsset> = {};
  putDefined(out, 'description', a.description);
  putDefined(out, 'adsRecoveryYears', a.adsRecoveryYears);
  putDefined(out, 'conventionOverride', a.conventionOverride);
  putDefined(out, 'priorBusinessUseBps', a.priorBusinessUseBps?.toString());
  putDefined(out, 'exchange1031SourceId', a.exchange1031SourceId);
  putDefined(out, 'acquisitionDate', a.acquisitionDate);
  putDefined(out, 'lineageId', a.lineageId);
  putDefined(out, 'priorAccumulatedCents', a.priorAccumulatedCents?.toString());
  putDefined(out, 'clientId', a.clientId);
  putDefined(out, 'engagementId', a.engagementId);
  putDefined(out, 'acquiredDate', a.acquiredDate);
  putDefined(out, 'assetClass', a.assetClass);
  putDefined(out, 'isShortTermRental', a.isShortTermRental);
  putDefined(out, 'deMinimisSafeHarbor', a.deMinimisSafeHarbor);
  return out;
}

function serializeSubConfigs(a: AssetRecord): Partial<SerializedAsset> {
  return {
    ...(a.state !== undefined
      ? {
          state: {
            stateCode: a.state.stateCode,
            bonusConformity: a.state.bonusConformity,
            sec179Conformity: a.state.sec179Conformity,
            ...(a.state.sec179CapCents !== undefined ? { sec179CapCents: a.state.sec179CapCents.toString() } : {}),
          },
        }
      : {}),
    ...(a.disposal !== undefined
      ? {
          disposal: {
            disposedDate: a.disposal.disposedDate,
            proceedsCents: a.disposal.proceedsCents.toString(),
            sellingExpensesCents: a.disposal.sellingExpensesCents.toString(),
            disposedPortionBps: a.disposal.disposedPortionBps.toString(),
            reason: a.disposal.reason,
            ...(a.disposal.notes !== undefined ? { notes: a.disposal.notes } : {}),
          },
        }
      : {}),
  };
}

/** Serialize an AssetRecord to JSON-safe stringified bigints. */
export function serializeAsset(a: AssetRecord): SerializedAsset {
  return {
    id: a.id,
    name: a.name,
    category: a.category,
    placedInServiceDate: a.placedInServiceDate,
    costCents: a.costCents.toString(),
    propertyClass: a.propertyClass,
    taxMethod: a.taxMethod,
    sec179RequestedCents: a.sec179RequestedCents.toString(),
    bonusOptOut: a.bonusOptOut,
    listedProperty: a.listedProperty,
    businessUseBps: a.businessUseBps.toString(),
    gaap: {
      method: a.gaap.method,
      usefulLifeYears: a.gaap.usefulLifeYears,
      salvageValueCents: a.gaap.salvageValueCents.toString(),
      ...(a.gaap.totalEstimatedUnits !== undefined ? { totalEstimatedUnits: a.gaap.totalEstimatedUnits } : {}),
      ...(a.gaap.annualUnits !== undefined ? { annualUnits: a.gaap.annualUnits } : {}),
    },
    ...serializeOptionalMeta(a),
    ...serializeSubConfigs(a),
  };
}

function deserializeOptionalMeta(s: SerializedAsset): Partial<AssetRecord> {
  const out: Partial<AssetRecord> = {};
  putDefined(out, 'description', s.description);
  putDefined(out, 'adsRecoveryYears', s.adsRecoveryYears);
  putDefined(out, 'conventionOverride', s.conventionOverride);
  putDefinedBigInt(out, 'priorBusinessUseBps', s.priorBusinessUseBps);
  putDefined(out, 'exchange1031SourceId', s.exchange1031SourceId);
  putDefined(out, 'acquisitionDate', s.acquisitionDate);
  putDefined(out, 'lineageId', s.lineageId);
  putDefinedBigInt(out, 'priorAccumulatedCents', s.priorAccumulatedCents);
  putDefined(out, 'clientId', s.clientId);
  putDefined(out, 'engagementId', s.engagementId);
  putDefined(out, 'acquiredDate', s.acquiredDate);
  putDefined(out, 'assetClass', s.assetClass);
  putDefined(out, 'isShortTermRental', s.isShortTermRental);
  putDefined(out, 'deMinimisSafeHarbor', s.deMinimisSafeHarbor);
  return out;
}

function putDefined<T extends object, K extends keyof T>(
  target: { -readonly [P in keyof T]?: T[P] },
  key: K,
  value: T[K] | undefined,
): void {
  if (value === undefined) return;
  target[key] = value;
}

function putDefinedBigInt(
  target: { priorBusinessUseBps?: bigint; priorAccumulatedCents?: bigint },
  key: 'priorBusinessUseBps' | 'priorAccumulatedCents',
  raw: string | undefined,
): void {
  if (raw === undefined) return;
  target[key] = BigInt(raw);
}

function deserializeSubConfigs(s: SerializedAsset): Partial<AssetRecord> {
  return {
    ...(s.state !== undefined
      ? {
          state: {
            stateCode: s.state.stateCode,
            bonusConformity: s.state.bonusConformity,
            sec179Conformity: s.state.sec179Conformity,
            ...(s.state.sec179CapCents !== undefined ? { sec179CapCents: BigInt(s.state.sec179CapCents) } : {}),
          },
        }
      : {}),
    ...(s.disposal !== undefined
      ? {
          disposal: {
            disposedDate: s.disposal.disposedDate,
            proceedsCents: BigInt(s.disposal.proceedsCents),
            sellingExpensesCents: BigInt(s.disposal.sellingExpensesCents),
            disposedPortionBps: BigInt(s.disposal.disposedPortionBps),
            reason: s.disposal.reason,
            ...(s.disposal.notes !== undefined ? { notes: s.disposal.notes } : {}),
          },
        }
      : {}),
  };
}

/** Deserialize a SerializedAsset back into an AssetRecord with exact bigint cents. */
export function deserializeAsset(s: SerializedAsset): AssetRecord {
  return {
    id: s.id,
    name: s.name,
    category: s.category,
    placedInServiceDate: s.placedInServiceDate,
    costCents: BigInt(s.costCents),
    propertyClass: s.propertyClass,
    taxMethod: s.taxMethod,
    sec179RequestedCents: BigInt(s.sec179RequestedCents),
    bonusOptOut: s.bonusOptOut,
    listedProperty: s.listedProperty,
    businessUseBps: BigInt(s.businessUseBps),
    gaap: {
      method: s.gaap.method,
      usefulLifeYears: s.gaap.usefulLifeYears,
      salvageValueCents: BigInt(s.gaap.salvageValueCents),
      ...(s.gaap.totalEstimatedUnits !== undefined ? { totalEstimatedUnits: s.gaap.totalEstimatedUnits } : {}),
      ...(s.gaap.annualUnits !== undefined ? { annualUnits: s.gaap.annualUnits } : {}),
    },
    ...deserializeOptionalMeta(s),
    ...deserializeSubConfigs(s),
  };
}
