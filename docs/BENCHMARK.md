# Benchmark & Stress Results

Reproducible benchmark command:

```bash
npm run build && npm run benchmark
```

## Measured Results (Node 24, 2,500 Mixed-Class Assets)

Workload: 2,500 fixed assets across all 8 MACRS classes (3, 5, 7, 10, 15, 20, 27.5, 39-year), running full Federal Tax MACRS, GAAP Straight-Line, 5-year portfolio projection, IRS Form 4562 workpaper generation, and balanced double-entry GL journal-entry batch export:

```text
stress: 2500 assets across Fed/GAAP/5-yr/Form4562/GL completed in 141.4 ms (RSS 106 MB)
```

All tie-outs (`endingAccumulated + endingAdjustedBasis === businessBasis` and `gl.totalDebitsCents === gl.totalCreditsCents`) verified deterministically with zero floating-point drift.
