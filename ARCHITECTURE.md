# Architecture

`sovereign-fixed-assets` is structured as deep, zero-dependency modules with strict unidirectional layering:

- `src/core/` — Exact `bigint` integer-cent money math (`money.ts`), strict calendar dates (`dates.ts`), RFC-4180 formula-safe CSV (`csv.ts`), and atomic/symlink-safe storage primitives plus canonical JSON SHA-256 digests (`fs-atomic.ts`).
- `src/tax-tables/` — Deterministic IRS Pub 946 percentage tables in exact parts-per-million (`macrs-gds.ts`, `macrs-real.ts`, `macrs-ads.ts`) and year-indexed statutory limits (`statutory-limits.ts`).
- `src/engine/` — Automatic 40% Mid-Quarter test (`mid-quarter.ts`), STR 39-year classification (`short-term-rental.ts`), acquisition-date aliasing (`acquisition-date.ts`), de minimis safe harbor (`de-minimis.ts`), GAAP book engine (`book-gaap.ts`; SL/DDB full-month convention includes the placed-in-service month and excludes the disposal month), Federal/AMT/State tax book engine (`book-tax.ts`), portfolio runner (`portfolio.ts`), §179 allocator (`sec179.ts`), disposals/recapture (`disposals.ts`), and IRC §1031 like-kind exchanges (`exchange-1031.ts`).
- `src/reports/` — IRS Form 4562 (`form-4562.ts`, `form-4562-part-i.ts`, `form-4562-part-iii.ts`, `form-4562-part-v.ts`), IRS Form 4797 (`form-4797.ts`), balanced GL batch exporter (`gl-sync.ts`), Asset Keeper Pro / Fixed Assets CS CSV importer (`csv-migration.ts`), and QuickBooks Fixed Asset List CSV importer (`quickbooks-csv.ts`).
- `src/store/` & `src/module/` — Non-destructive checksummed JSON ledger (`asset-store.ts`), shared `entity-profile.json` (`entity-profile.ts`), additive schema migration, year-scoped client books / idempotent rollover, and `sovereign.module.v1` contract adapter (`contract.ts`).
- `src/reports/client-archive.ts` — Portable SHA-256 client-binder archive exporter and fail-closed verifier.
- `src/support/` — Offline Ed25519 `SOV1` verification, embedded production public key, PII-free `license-activation.json` store, and zero-PII Support Info.
- `src/cli/` & `src/ui/` — Standalone `sfa` CLI (including `license status|activate|deactivate`) and loopback-only (`127.0.0.1`) local Web UI with a CSRF-protected License & Updates panel.
