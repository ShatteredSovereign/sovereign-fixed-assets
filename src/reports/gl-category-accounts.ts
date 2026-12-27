/**
 * Category-to-asset GL codes used when posting fixed-asset cost on disposal.
 * Accumulated depreciation posts to the shared contra-asset account, not these codes.
 */
import type { AssetCategory } from '../engine/types.ts';

/** Asset cost account for one fixed-asset category. */
export interface GlAssetAccountPair {
  readonly assetCode: string;
  readonly assetName: string;
}

const CATEGORY_ACCOUNTS: ReadonlyMap<AssetCategory, GlAssetAccountPair> = new Map([
  ['computers', { assetCode: '1500', assetName: 'Computer Equipment' }],
  ['machinery-equipment', { assetCode: '1520', assetName: 'Machinery & Equipment' }],
  ['furniture-fixtures', { assetCode: '1530', assetName: 'Furniture & Fixtures' }],
  ['vehicles', { assetCode: '1540', assetName: 'Vehicles' }],
  ['land-improvements', { assetCode: '1550', assetName: 'Land Improvements' }],
  ['residential-building', { assetCode: '1560', assetName: 'Residential Buildings' }],
  ['commercial-building', { assetCode: '1570', assetName: 'Commercial Buildings' }],
  ['leasehold-improvements', { assetCode: '1580', assetName: 'Leasehold Improvements' }],
  ['other', { assetCode: '1590', assetName: 'Other Fixed Assets' }],
]);

const DEFAULT_ASSET: GlAssetAccountPair = {
  assetCode: '1590',
  assetName: 'Other Fixed Assets',
};

/** Look up the cost-basis GL account for an asset category. */
export function glAssetAccountPair(category: AssetCategory): GlAssetAccountPair {
  return CATEGORY_ACCOUNTS.get(category) ?? DEFAULT_ASSET;
}
