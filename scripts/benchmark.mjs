import assert from 'node:assert/strict';
import {
  buildGlSyncBatch,
  generateForm4562,
  projectPortfolioDepreciation,
  runPortfolioDepreciation,
} from '../dist/index.js';

const COUNT = 2500;
const classes = [3, 5, 7, 10, 15, 20, 27.5, 39];
const assets = [];
for (let i = 0; i < COUNT; i += 1) {
  const cls = classes[i % classes.length];
  const month = String((i % 12) + 1).padStart(2, '0');
  assets.push({
    id: `STR-${String(i + 1).padStart(5, '0')}`,
    name: `Asset ${i + 1}`,
    category: 'machinery-equipment',
    placedInServiceDate: `2025-${month}-15`,
    costCents: BigInt((i + 1) * 10_000),
    propertyClass: cls,
    taxMethod: 'macrs-gds',
    sec179RequestedCents: 0n,
    bonusOptOut: i % 2 === 0,
    listedProperty: 'none',
    businessUseBps: 10_000n,
    gaap: { method: 'sl', usefulLifeYears: Math.ceil(cls), salvageValueCents: 0n },
  });
}

const t0 = performance.now();
const fed = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'federal-tax' });
const gaap = runPortfolioDepreciation(assets, { taxYear: 2025, book: 'gaap' });
const proj = projectPortfolioDepreciation(assets, 2025, 5, 'federal-tax');
const f4562 = generateForm4562(assets, 2025);
const gl = buildGlSyncBatch(assets, 2025, 'gaap');
const elapsedMs = Number((performance.now() - t0).toFixed(1));
const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));

assert.equal(fed.rows.length, COUNT);
assert.equal(gaap.rows.length, COUNT);
assert.equal(proj.length, 5);
assert.equal(gl.balanced, true);
assert.equal(f4562.taxYear, 2025);
console.log(`stress: ${COUNT} assets across Fed/GAAP/5-yr/Form4562/GL completed in ${elapsedMs} ms (RSS ${rssMb} MB)`);
