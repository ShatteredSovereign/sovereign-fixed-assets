/**
 * Asset Disposals, IRC §1245 & §1250 Depreciation Recapture, and IRC §1031 Like-Kind Exchanges.
 * Supports full and partial disposals and real-property §1031 basis rollover.
 */
import { compareIsoDates, isLongTermHolding, parseIsoDate } from '../core/dates.ts';
import { fail } from '../core/errors.ts';
import { clampNonNegative, minBig, mulBps } from '../core/money.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';
import { isRealPropertyClass } from './mid-quarter.ts';
import { runPortfolioDepreciation } from './portfolio.ts';
import type {
  AssetRecord,
  DisposalCalculation,
  Exchange1031Result,
} from './types.ts';

/** Calculate gain/loss and §1245 / §1250 recapture for a disposed asset. */
function requireDisposedAsset(assets: readonly AssetRecord[], assetId: string): AssetRecord {
  const asset = assets.find((a) => a.id === assetId);
  if (asset === undefined) fail('ASSET_NOT_FOUND', `Asset not found: "${assetId}"`);
  if (asset.disposal === undefined) fail('INVALID_INPUT', `Asset "${assetId}" has no disposal event recorded`);
  if (compareIsoDates(asset.disposal.disposedDate, asset.placedInServiceDate) < 0) {
    fail('INVALID_DATE', 'Disposal date cannot precede placed-in-service date');
  }
  return asset;
}

/** Calculate gain/loss and IRC §1245 / §1250 depreciation recapture for a disposed asset. */
export function calculateDisposal(
  assets: readonly AssetRecord[],
  assetId: string,
  regime: TaxRegime = 'obbba',
): DisposalCalculation {
  const asset = requireDisposedAsset(assets, assetId);
  const disp = asset.disposal;
  if (disp === undefined) fail('INVALID_INPUT', 'Missing disposal');

  const dispYear = parseIsoDate(disp.disposedDate).year;
  const run = runPortfolioDepreciation(assets, { taxYear: dispYear, book: 'federal-tax', regime });
  const row = run.rows.find((r) => r.assetId === assetId);
  const fullAccum = row?.endingAccumulatedCents ?? 0n;
  const fullBasis = row?.businessBasisCents ?? mulBps(asset.costCents, asset.businessUseBps);

  const allocatedCost = mulBps(fullBasis, disp.disposedPortionBps);
  const allocatedAccum = mulBps(fullAccum, disp.disposedPortionBps);
  const adjustedBasis = clampNonNegative(allocatedCost - allocatedAccum);
  const netProceeds = disp.proceedsCents - disp.sellingExpensesCents;
  return classifyGainRecapture({ asset, allocatedCost, allocatedAccum, adjustedBasis, netProceeds, realizedGainLoss: netProceeds - adjustedBasis });
}

interface GainRecaptureCtx {
  readonly asset: AssetRecord;
  readonly allocatedCost: bigint;
  readonly allocatedAccum: bigint;
  readonly adjustedBasis: bigint;
  readonly netProceeds: bigint;
  readonly realizedGainLoss: bigint;
}

function classifyGainRecapture(c: GainRecaptureCtx): DisposalCalculation {
  const { asset, allocatedCost, allocatedAccum, adjustedBasis, netProceeds, realizedGainLoss } = c;
  const disp = asset.disposal;
  if (disp === undefined) fail('INVALID_INPUT', 'Missing disposal');
  const realProp = isRealPropertyClass(asset.propertyClass);
  const longTerm = isLongTermHolding(asset.placedInServiceDate, disp.disposedDate);

  let sec1245 = 0n;
  let sec1250 = 0n;
  let sec1231 = 0n;
  let ordinary = 0n;

  if (!longTerm) {
    ordinary = realizedGainLoss;
  } else if (realizedGainLoss <= 0n) {
    sec1231 = realizedGainLoss;
  } else if (realProp) {
    // CPA REVIEW ITEM: IRC §1250(b) post-1986 SL MACRS real property has $0 ordinary recapture.
    // Unrecaptured §1250 gain is taxed under IRC §1(h)(1)(E) up to 25%. IRC §291 20% C-corp
    // ordinary recharacterization is a documented CPA REVIEW ITEM and is not auto-applied.
    sec1250 = minBig(realizedGainLoss, allocatedAccum);
    sec1231 = realizedGainLoss - sec1250;
  } else {
    sec1245 = minBig(realizedGainLoss, allocatedAccum);
    sec1231 = realizedGainLoss - sec1245;
  }

  return buildDisposalCalculation({
    asset, dispDate: disp.disposedDate, realProp, longTerm, allocatedCost, allocatedAccum,
    adjustedBasis, netProceeds, realizedGainLoss, sec1245, sec1250, sec1231, ordinary,
  });
}

interface DisposalBuildCtx {
  readonly asset: AssetRecord;
  readonly dispDate: string;
  readonly realProp: boolean;
  readonly longTerm: boolean;
  readonly allocatedCost: bigint;
  readonly allocatedAccum: bigint;
  readonly adjustedBasis: bigint;
  readonly netProceeds: bigint;
  readonly realizedGainLoss: bigint;
  readonly sec1245: bigint;
  readonly sec1250: bigint;
  readonly sec1231: bigint;
  readonly ordinary: bigint;
}

function buildDisposalCalculation(c: DisposalBuildCtx): DisposalCalculation {
  const disp = c.asset.disposal;
  if (disp === undefined) fail('INVALID_INPUT', 'Missing disposal');
  return {
    assetId: c.asset.id,
    assetName: c.asset.name,
    placedInServiceDate: c.asset.placedInServiceDate,
    disposedDate: c.dispDate,
    isRealProperty: c.realProp,
    isLongTerm: c.longTerm,
    disposedPortionBps: disp.disposedPortionBps,
    allocatedCostCents: c.allocatedCost,
    allocatedAccumulatedDeprCents: c.allocatedAccum,
    adjustedBasisCents: c.adjustedBasis,
    netProceedsCents: c.netProceeds,
    realizedGainLossCents: c.realizedGainLoss,
    section1245OrdinaryRecaptureCents: c.sec1245,
    section1250UnrecapturedGainCents: c.sec1250,
    unrecapturedSec1250GainCents: c.sec1250,
    section1250OrdinaryRecaptureCents: 0n,
    sec1250OrdinaryRecaptureCents: 0n,
    section1231GainLossCents: c.sec1231,
    sec1231GainCents: c.sec1231,
    ordinaryGainLossCents: c.ordinary,
  };
}

/** Input for an IRC §1031 like-kind exchange of real property. */
export interface Exchange1031Input {
  readonly relinquishedAssetId: string;
  readonly replacementAssetId: string;
  readonly replacementName: string;
  readonly exchangeDate: string;
  readonly fairMarketValueReceivedCents: bigint;
  readonly bootReceivedCents: bigint;
  readonly bootPaidCents: bigint;
}

/**
 * Compute an IRC §1031 like-kind exchange (post-TCJA: real property only)
 * and return both the exchange summary and the replacement AssetRecord with carryover basis.
 */
export function computeExchange1031(
  assets: readonly AssetRecord[],
  input: Exchange1031Input,
  regime: TaxRegime = 'obbba',
): { readonly summary: Exchange1031Result; readonly replacementAsset: AssetRecord } {
  const relinquished = assets.find((a) => a.id === input.relinquishedAssetId);
  if (relinquished === undefined) {
    fail('ASSET_NOT_FOUND', `Asset not found: "${input.relinquishedAssetId}"`);
  }
  if (!isRealPropertyClass(relinquished.propertyClass)) {
    fail('NOT_ELIGIBLE_1031', 'IRC §1031 like-kind exchanges apply only to real property (27.5-yr or 39-yr)');
  }

  const exchYear = parseIsoDate(input.exchangeDate).year;
  const run = runPortfolioDepreciation(assets, { taxYear: exchYear, book: 'federal-tax', regime });
  const row = run.rows.find((r) => r.assetId === relinquished.id);
  const adjBasis = row?.endingAdjustedBasisCents ?? relinquished.costCents;

  const amountRealized = input.fairMarketValueReceivedCents + input.bootReceivedCents;
  const realizedGain = amountRealized - (adjBasis + input.bootPaidCents);
  const recognizedGain = realizedGain > 0n ? minBig(realizedGain, input.bootReceivedCents) : 0n;
  const deferredGain = realizedGain > 0n ? realizedGain - recognizedGain : 0n;
  const carryoverBasis = clampNonNegative(
    adjBasis + input.bootPaidCents - input.bootReceivedCents + recognizedGain,
  );

  const summary: Exchange1031Result = {
    relinquishedAssetId: relinquished.id,
    replacementAssetId: input.replacementAssetId,
    exchangeDate: input.exchangeDate,
    relinquishedAdjustedBasisCents: adjBasis,
    fairMarketValueReceivedCents: input.fairMarketValueReceivedCents,
    bootReceivedCents: input.bootReceivedCents,
    bootPaidCents: input.bootPaidCents,
    realizedGainCents: realizedGain,
    recognizedGainCents: recognizedGain,
    deferredGainCents: deferredGain,
    replacementCarryoverBasisCents: carryoverBasis,
  };

  const replacementAsset: AssetRecord = {
    ...relinquished,
    id: input.replacementAssetId,
    name: input.replacementName,
    placedInServiceDate: input.exchangeDate,
    costCents: carryoverBasis,
    sec179RequestedCents: 0n,
    exchange1031SourceId: relinquished.id,
  };

  return { summary, replacementAsset };
}
