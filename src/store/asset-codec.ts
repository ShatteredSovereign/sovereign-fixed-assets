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
  readonly costCents: string;
  readonly propertyClass: AssetRecord['propertyClass'];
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
  return {
    ...serializeIdentityMeta(a),
    ...serializeCarryMeta(a),
  };
}

function serializeIdentityMeta(a: AssetRecord): Partial<SerializedAsset> {
  return {
    ...(a.description !== undefined ? { description: a.description } : {}),
    ...(a.adsRecoveryYears !== undefined ? { adsRecoveryYears: a.adsRecoveryYears } : {}),
    ...(a.conventionOverride !== undefined ? { conventionOverride: a.conventionOverride } : {}),
    ...(a.priorBusinessUseBps !== undefined ? { priorBusinessUseBps: a.priorBusinessUseBps.toString() } : {}),
    ...(a.exchange1031SourceId !== undefined ? { exchange1031SourceId: a.exchange1031SourceId } : {}),
    ...(a.acquisitionDate !== undefined ? { acquisitionDate: a.acquisitionDate } : {}),
  };
}

function serializeCarryMeta(a: AssetRecord): Partial<SerializedAsset> {
  return {
    ...(a.lineageId !== undefined ? { lineageId: a.lineageId } : {}),
    ...(a.priorAccumulatedCents !== undefined ? { priorAccumulatedCents: a.priorAccumulatedCents.toString() } : {}),
    ...(a.clientId !== undefined ? { clientId: a.clientId } : {}),
    ...(a.engagementId !== undefined ? { engagementId: a.engagementId } : {}),
  };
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
  return {
    ...deserializeIdentityMeta(s),
    ...deserializeCarryMeta(s),
  };
}

function deserializeIdentityMeta(s: SerializedAsset): Partial<AssetRecord> {
  return {
    ...(s.description !== undefined ? { description: s.description } : {}),
    ...(s.adsRecoveryYears !== undefined ? { adsRecoveryYears: s.adsRecoveryYears } : {}),
    ...(s.conventionOverride !== undefined ? { conventionOverride: s.conventionOverride } : {}),
    ...(s.priorBusinessUseBps !== undefined ? { priorBusinessUseBps: BigInt(s.priorBusinessUseBps) } : {}),
    ...(s.exchange1031SourceId !== undefined ? { exchange1031SourceId: s.exchange1031SourceId } : {}),
    ...(s.acquisitionDate !== undefined ? { acquisitionDate: s.acquisitionDate } : {}),
  };
}

function deserializeCarryMeta(s: SerializedAsset): Partial<AssetRecord> {
  return {
    ...(s.lineageId !== undefined ? { lineageId: s.lineageId } : {}),
    ...(s.priorAccumulatedCents !== undefined ? { priorAccumulatedCents: BigInt(s.priorAccumulatedCents) } : {}),
    ...(s.clientId !== undefined ? { clientId: s.clientId } : {}),
    ...(s.engagementId !== undefined ? { engagementId: s.engagementId } : {}),
  };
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
