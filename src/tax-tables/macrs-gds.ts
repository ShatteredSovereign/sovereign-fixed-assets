/**
 * IRS Publication 946 Appendix A GDS Percentage Tables (exact parts-per-million integers).
 * 1_000_000n = 100.000% (e.g. 33.33% = 333300, 3.750% = 37500).
 * Covers Table A-1 (Half-Year) and Tables A-2..A-5 (Mid-Quarter Q1-Q4) for
 * 3-, 5-, 7-, 10-, 15-, and 20-year personal property.
 */
import { fail } from '../core/errors.ts';

/** Personal property GDS recovery periods supported by IRS Tables A-1..A-5. */
export type PersonalPropertyClass = 3 | 5 | 7 | 10 | 15 | 20;

/** Calendar quarter (1..4) for Mid-Quarter convention. */
export type Quarter = 1 | 2 | 3 | 4;

const HALF_MONTHS_DEN = 24n;

type RawClassRows = Readonly<Record<PersonalPropertyClass, string>>;

const RAW_TABLES: Readonly<Record<'HY' | 'Q1' | 'Q2' | 'Q3' | 'Q4', RawClassRows>> = {
  HY: {
    3: '333300,444500,148100,74100',
    5: '200000,320000,192000,115200,115200,57600',
    7: '142900,244900,174900,124900,89300,89200,89300,44600',
    10: '100000,180000,144000,115200,92200,73700,65500,65500,65600,65500,32800',
    15: '50000,95000,85500,77000,69300,62300,59000,59000,59100,59000,59100,59000,59100,59000,59100,29500',
    '20': '37500,72190,66770,61770,57130,52850,48880,45220,44620,44610,44620,44610,44620,44610,44620,44610,44620,44610,44620,44610,22310',
  },
  Q1: {
    3: '583300,277800,123500,15400',
    5: '350000,260000,156000,110100,110100,13800',
    7: '250000,214300,153100,109300,87500,87400,87500,10900',
    10: '175000,165000,132000,105600,84500,67600,65500,65500,65600,65500,8200',
    15: '87500,91300,82100,73900,66500,59900,59000,59100,59000,59100,59000,59100,59000,59100,59000,7400',
    '20': '65630,70000,64820,59960,55460,51300,47460,44590,44590,44590,44590,44600,44590,44600,44590,44600,44590,44600,44590,44600,5650',
  },
  Q2: {
    3: '416700,388900,141400,53000',
    5: '250000,300000,180000,113700,113700,42600',
    7: '178500,234700,167600,119700,88700,88700,88700,33400',
    10: '125000,175000,140000,112000,89600,71700,65500,65500,65600,65500,24600',
    15: '62500,93800,84400,75900,68300,61500,59100,59000,59100,59000,59100,59000,59100,59000,59100,22100',
    '20': '46880,71480,66120,61160,56580,52330,48410,44780,44630,44630,44630,44630,44630,44630,44620,44630,44620,44630,44620,44630,16730',
  },
  Q3: {
    3: '250000,500000,166700,83300',
    5: '150000,340000,204000,122400,113000,70600',
    7: '107100,255100,182200,130200,93000,88500,88600,55300',
    10: '75000,185000,148000,118400,94700,75800,65500,65500,65600,65500,41000',
    15: '37500,96300,86600,78000,70200,63100,59000,59000,59100,59000,59100,59000,59100,59000,59100,36900',
    '20': '28130,72890,67420,62370,57690,53360,49360,45660,44600,44600,44600,44600,44610,44600,44610,44600,44610,44600,44610,44600,27880',
  },
  Q4: {
    3: '83300,611100,203700,101900',
    5: '50000,380000,228000,136800,109400,95800',
    7: '35700,275500,196800,140600,100400,87300,87300,76400',
    10: '25000,195000,156000,124800,99800,79900,65500,65500,65600,65500,57400',
    15: '12500,98800,88900,80000,72000,64800,59000,59000,59000,59100,59000,59100,59000,59100,59000,51700',
    '20': '9380,74300,68720,63570,58800,54390,50310,46540,44580,44580,44580,44580,44580,44580,44580,44580,44580,44590,44580,44590,39010',
  },
};

const PARSED_CACHE = new Map<string, readonly bigint[]>();

/** Look up the full GDS percentage array (ppm) for personal property. */
export function getMacrsGdsPersonalRates(
  propertyClass: PersonalPropertyClass,
  convention: 'HY' | 'MQ',
  quarter: Quarter = 1,
): readonly bigint[] {
  const key: 'HY' | 'Q1' | 'Q2' | 'Q3' | 'Q4' = convention === 'HY' ? 'HY' : `Q${quarter}`;
  const cacheKey = `${key}:${propertyClass}`;
  const cached = PARSED_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  const table: Readonly<Partial<Record<number, string>>> = RAW_TABLES[key];
  const raw = table[propertyClass];
  if (raw === undefined || raw.length === 0) {
    fail('INVALID_RATE', `No GDS MACRS table for ${String(propertyClass)}-year ${convention}`);
  }
  const parsed = raw.split(',').map((s) => BigInt(s));
  PARSED_CACHE.set(cacheKey, parsed);
  return parsed;
}

/** Return the disposal-year convention proration fraction (num/den) for HY, MQ, or MM. */
export function disposalProrationFraction(
  convention: 'HY' | 'MQ' | 'MM',
  disposalQuarterOrMonth: number,
): readonly [bigint, bigint] {
  if (convention === 'HY') return [1n, 2n];
  if (convention === 'MQ') {
    const q = Math.min(4, Math.max(1, disposalQuarterOrMonth));
    return [BigInt(2 * q - 1), 8n];
  }
  const m = Math.min(12, Math.max(1, disposalQuarterOrMonth));
  return [BigInt(2 * m - 1), HALF_MONTHS_DEN];
}
