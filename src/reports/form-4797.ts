/**
 * IRS Form 4797 (Sales of Business Property) line-by-line workpaper generator.
 * Summarizes Part I (§1231), Part II (Ordinary), and Part III (§1245 / §1250 Recapture).
 */
import { parseIsoDate } from '../core/dates.ts';
import { calculateDisposal } from '../engine/disposals.ts';
import type { AssetRecord, DisposalCalculation } from '../engine/types.ts';
import type { TaxRegime } from '../tax-tables/statutory-limits.ts';

/** Complete IRS Form 4797 workpaper for a tax year. */
export interface Form4797Workpaper {
  readonly form: 'IRS Form 4797';
  readonly taxYear: number;
  readonly disposals: readonly DisposalCalculation[];
  readonly partI: {
    readonly line2DirectSec1231GainLossCents: bigint;
    readonly line6FromPartIIISec1231Cents: bigint;
    readonly line7TotalSec1231GainLossCents: bigint;
  };
  readonly partII: {
    readonly line10ShortTermOrdinaryCents: bigint;
    readonly line13FromPartIIIOrdinaryRecaptureCents: bigint;
    readonly line17TotalOrdinaryGainLossCents: bigint;
  };
  readonly partIII: {
    readonly line24TotalGainsCents: bigint;
    readonly line25bSec1245RecaptureCents: bigint;
    readonly line26gSec1250UnrecapturedCents: bigint;
    readonly line31OrdinaryIncomeRecaptureCents: bigint;
    readonly line32LongTermSec1231GainCents: bigint;
  };
}

/** Generate IRS Form 4797 workpaper for all assets disposed during taxYear. */
export function generateForm4797(
  assets: readonly AssetRecord[],
  taxYear: number,
  regime: TaxRegime = 'obbba',
): Form4797Workpaper {
  const disposals: DisposalCalculation[] = [];
  for (const a of assets) {
    if (a.disposal === undefined) continue;
    if (a.disposal.reason === 'exchange-1031') continue;
    if (parseIsoDate(a.disposal.disposedDate).year !== taxYear) continue;
    disposals.push(calculateDisposal(assets, a.id, regime));
  }
  return aggregateForm4797(taxYear, disposals);
}

function aggregateForm4797(
  taxYear: number,
  disposals: readonly DisposalCalculation[],
): Form4797Workpaper {
  let direct1231 = 0n;
  let part3To1231 = 0n;
  let shortTermOrd = 0n;
  let sec1245 = 0n;
  let sec1250 = 0n;
  let part3TotalGains = 0n;

  for (const d of disposals) {
    if (!d.isLongTerm) {
      shortTermOrd += d.ordinaryGainLossCents;
    } else if (d.realizedGainLossCents <= 0n) {
      direct1231 += d.section1231GainLossCents;
    } else {
      part3TotalGains += d.realizedGainLossCents;
      sec1245 += d.section1245OrdinaryRecaptureCents;
      sec1250 += d.section1250UnrecapturedGainCents;
      part3To1231 += d.section1231GainLossCents + d.section1250UnrecapturedGainCents;
    }
  }

  return {
    form: 'IRS Form 4797',
    taxYear,
    disposals,
    partI: {
      line2DirectSec1231GainLossCents: direct1231,
      line6FromPartIIISec1231Cents: part3To1231,
      line7TotalSec1231GainLossCents: direct1231 + part3To1231,
    },
    partII: {
      line10ShortTermOrdinaryCents: shortTermOrd,
      line13FromPartIIIOrdinaryRecaptureCents: sec1245,
      line17TotalOrdinaryGainLossCents: shortTermOrd + sec1245,
    },
    partIII: {
      line24TotalGainsCents: part3TotalGains,
      line25bSec1245RecaptureCents: sec1245,
      line26gSec1250UnrecapturedCents: sec1250,
      line31OrdinaryIncomeRecaptureCents: sec1245,
      line32LongTermSec1231GainCents: part3To1231,
    },
  };
}
