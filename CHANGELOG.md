# Changelog

## 0.1.0 — 2026-12-25

- Initial release of `sovereign-fixed-assets`.
- Multi-book depreciation engine (Federal Tax MACRS GDS & ADS, GAAP SL/DDB/UOP, AMT, State).
- Full IRS Pub 946 Appendix A percentage tables (3/5/7/10/15/20-yr HY & MQ Q1–Q4, 27.5-yr & 39-yr MM).
- Automatic 40% Mid-Quarter test, Section 179 limits/phase-out/carryforward, OBBBA/TCJA Bonus Depreciation, and §280F Luxury Auto caps.
- Disposals, §1245/§1250 recapture, and §1031 real-property like-kind exchanges.
- IRS Form 4562 & Form 4797 workpapers, 5-year projections, balanced GL sync (`sovereign.gl-batch.v1`), and Asset Keeper Pro / Fixed Assets CS CSV importer.
- Standalone `sfa` CLI, local `127.0.0.1` Web UI with 4-pointed Sovereign Crown emblem, and `sovereign.module.v1` (`sovereign.fixed-assets.v1`) bolt-in contract.
