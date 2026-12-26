import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FixedAssetError } from '../src/core/errors.ts';
import { PPM_ONE_HUNDRED } from '../src/core/money.ts';
import { getAmt150DbRates, getMacrsAdsRates } from '../src/tax-tables/macrs-ads.ts';
import {
  disposalProrationFraction,
  getMacrsGdsPersonalRates,
  type PersonalPropertyClass,
  type Quarter,
} from '../src/tax-tables/macrs-gds.ts';
import { getMacrsNonresidential39Rates, getMacrsResidential275Rates } from '../src/tax-tables/macrs-real.ts';
import { getAnnualTaxLimits, luxuryAutoCapForRecoveryYear } from '../src/tax-tables/statutory-limits.ts';

const CLASSES: readonly PersonalPropertyClass[] = [3, 5, 7, 10, 15, 20];
const QUARTERS: readonly Quarter[] = [1, 2, 3, 4];

describe('IRS Pub 946 MACRS Tables', () => {
  it('Table A-1 (HY) sums to exact 1,000,000 ppm for every personal property class', () => {
    for (const cls of CLASSES) {
      const rates = getMacrsGdsPersonalRates(cls, 'HY');
      const sum = rates.reduce((a, b) => a + b, 0n);
      assert.equal(sum, PPM_ONE_HUNDRED, `HY ${cls}-yr sum mismatch`);
    }
  });

  it('Tables A-2..A-5 (MQ Q1-Q4) sum to exact 1,000,000 ppm for every class and quarter', () => {
    for (const q of QUARTERS) {
      for (const cls of CLASSES) {
        const rates = getMacrsGdsPersonalRates(cls, 'MQ', q);
        const sum = rates.reduce((a, b) => a + b, 0n);
        assert.equal(sum, PPM_ONE_HUNDRED, `MQ Q${q} ${cls}-yr sum mismatch`);
      }
    }
  });

  it('Tables A-6 (27.5-yr) and A-7a (39-yr) sum to exact 1,000,000 ppm for all 12 months', () => {
    for (let m = 1; m <= 12; m += 1) {
      const r275 = getMacrsResidential275Rates(m);
      assert.equal(r275.reduce((a, b) => a + b, 0n), PPM_ONE_HUNDRED, `27.5-yr month ${m}`);
      const r39 = getMacrsNonresidential39Rates(m);
      assert.equal(r39.reduce((a, b) => a + b, 0n), PPM_ONE_HUNDRED, `39-yr month ${m}`);
    }
    assert.throws(() => getMacrsResidential275Rates(13), FixedAssetError);
    assert.throws(() => getMacrsNonresidential39Rates(0), FixedAssetError);
  });

  it('ADS Straight-Line and AMT 150% DB tables sum to exact 1,000,000 ppm', () => {
    for (const conv of ['HY', 'MQ', 'MM'] as const) {
      const ads = getMacrsAdsRates(10, conv, 2);
      assert.equal(ads.reduce((a, b) => a + b, 0n), PPM_ONE_HUNDRED);
      const amt = getAmt150DbRates(7, conv, 3);
      assert.equal(amt.reduce((a, b) => a + b, 0n), PPM_ONE_HUNDRED);
    }
    assert.throws(() => getMacrsAdsRates(0, 'HY', 1), FixedAssetError);
    assert.throws(() => getAmt150DbRates(99, 'HY', 1), FixedAssetError);
  });

  it('computes disposal proration fractions and statutory limits (OBBBA vs TCJA)', () => {
    assert.deepEqual(disposalProrationFraction('HY', 2), [1n, 2n]);
    assert.deepEqual(disposalProrationFraction('MQ', 3), [5n, 8n]);
    assert.deepEqual(disposalProrationFraction('MM', 6), [11n, 24n]);

    const obbba2025 = getAnnualTaxLimits(2025, 'obbba');
    const tcja2025 = getAnnualTaxLimits(2025, 'tcja');
    assert.equal(obbba2025.bonusRateBps, 10_000n);
    assert.equal(tcja2025.bonusRateBps, 4_000n);
    assert.equal(obbba2025.sec179MaxCents, 250_000_000n);

    assert.equal(luxuryAutoCapForRecoveryYear(obbba2025.luxuryAutoCaps, 1, true), 2_020_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2025.luxuryAutoCaps, 1, false), 1_220_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2025.luxuryAutoCaps, 2, false), 1_960_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2025.luxuryAutoCaps, 3, false), 1_180_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2025.luxuryAutoCaps, 4, false), 706_000n);

    const obbba2026 = getAnnualTaxLimits(2026, 'obbba');
    assert.equal(obbba2026.sec179MaxCents, 256_000_000n);
    assert.equal(obbba2026.sec179PhaseoutStartCents, 409_000_000n);
    assert.equal(obbba2026.sec179SuvCapCents, 3_200_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2026.luxuryAutoCaps, 1, true), 2_030_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2026.luxuryAutoCaps, 1, false), 1_230_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2026.luxuryAutoCaps, 2, false), 1_980_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2026.luxuryAutoCaps, 3, false), 1_190_000n);
    assert.equal(luxuryAutoCapForRecoveryYear(obbba2026.luxuryAutoCaps, 4, false), 716_000n);
  });
});
