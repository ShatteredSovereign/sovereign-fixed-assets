<p align="center">
  <img src="./media/icon.png" alt="Sovereign Crown" width="84" />
</p>

# sovereign-fixed-assets

Deterministic, zero-dependency, zero-telemetry **multi-book fixed-asset and IRS MACRS depreciation engine** (CLI `sfa`, local Web UI, TypeScript library, and `sovereign.module.v1` bolt-in module for `sovereign-accounting`). Built with Grok Build.

Works **100% standalone** with any user-chosen local data folder, with zero runtime dependency on `sovereign-accounting`, and bolts into `sovereign-accounting` via the `sovereign.module.v1` contract (`sovereign.fixed-assets.v1`).

## Capabilities

- **Multi-Book Parallel Engine**: Federal Tax (MACRS GDS & ADS), GAAP Book (Straight-Line, Double-Declining Balance with automatic SL switch, Units of Production), AMT (150% DB), and State books (with per-state bonus & Section 179 decoupling).
- **Exact IRS Pub 946 Percentage Tables**: Deterministic integer-cent (`bigint`) arithmetic with parts-per-million rate tables for 3-, 5-, 7-, 10-, 15-, and 20-year personal property (Table A-1 HY and Tables A-2–A-5 MQ Q1–Q4) plus 27.5-year residential (Table A-6) and 39-year nonresidential real property (Table A-7a).
- **Automatic 40% Mid-Quarter Test**: Exact `> 40%` BigInt comparison (no basis-point rounding). Evaluates Q4 personal property additions, excluding real property, §179 expensed amounts, and property placed in service and disposed in the same tax year.
- **Section 179, Bonus & §280F Listed Property**: Year-indexed §179 dollar limit, phase-out threshold, heavy-SUV cap, and taxable-income carryforward; per-asset TY2025 acquisition-date bonus split (40% TCJA vs 100% OBBBA). Omitting `acquisitionDate` in TY2025 defaults conservatively to 40% and emits `MISSING_TY2025_ACQUISITION_DATE`. Rev. Proc. 2025-16 / 2026-15 §280F luxury auto caps are ceilings (`min(tentative, businessUseCap)`), with business-use percentage scaling, <=50% ADS fallback, and recapture flagging.
- **Client YoY books & binder archive**: Optional `clientId` / `engagementId`, immutable year-scoped client books, idempotent rollover, additive ledger migration, and a portable SHA-256 client-binder archive.
- **Disposals, Recapture & §1031 Exchanges**: Full and partial disposals with IRC §1245 ordinary recapture, `$0` ordinary §1250 recapture on post-1986 straight-line MACRS real property, unrecaptured §1250 gain, §1231 gain/loss classification, and post-TCJA real-property §1031 like-kind exchange basis rollover.
- **IRS Forms, GL Sync & Migration**: Line-by-line IRS **Form 4562** and **Form 4797** workpaper generators, 5-year depreciation projections, balanced double-entry GL journal-entry export (`sovereign.gl-batch.v1` with deterministic idempotency keys; defaults `6800` Depreciation Expense / `1510` Accumulated Depreciation, overridable with `--depreciation-account` and `--accum-depr-account`), and Asset Keeper Pro / Fixed Assets CS / QuickBooks Fixed Asset List / Sovereign CSV migration importer & formula-safe exporter.
- **Shared entity profile**: Reads and writes workspace `entity-profile.json` (`sovereign.entity-profile.v1`) and auto-fills company name, entity type, fiscal year start, and state when opening a workspace or `sfa ui`.
- **Standalone CLI (`sfa`) + Local Web UI**: Loopback-only (`127.0.0.1`) dashboard in the Sovereign Flagship Design System: Dark Obsidian by default with a Crisp Paper-Light toggle remembered in this browser, `tabular-nums`, the original 4-pointed Sovereign Crown emblem, Ctrl+K quick jump, MACRS / Section 179 / Bonus schedules, Book-vs-Tax comparison, Form 4562 summary, a replayable onboarding tutorial (Replay Tutorial in the header), and RBAC seat-role enforcement.
- **Offline license activation**: Paste a `SOV1` key with `sfa license activate` or the local License & Updates panel. Verification uses the embedded Infinite Systems LLC Ed25519 public key, stays on this computer, and stores only PII-free activation metadata.

## Quick Start (Standalone)

Requires Node.js 22.12.0 or newer.

```bash
npm install -g sovereign-fixed-assets

# Initialize a ledger in any user-chosen folder
sfa init --dir ./my-assets

# Add an asset
sfa add --dir ./my-assets --id FA-001 --name "CNC Mill" --date 2025-03-15 --cost 85000 --class 7 --sec179 25000

# Run Federal Tax or GAAP depreciation & 5-year projection
sfa depreciate --dir ./my-assets --year 2025 --book federal-tax
sfa project --dir ./my-assets --start 2025 --years 5

# Generate IRS Form 4562, Form 4797, or balanced GL journal entries
sfa form-4562 --dir ./my-assets --year 2025 --json
sfa gl-export --dir ./my-assets --year 2025 --book gaap
sfa gl-export --dir ./my-assets --year 2025 --depreciation-account 6800 --accum-depr-account 1510

# Launch the local Web UI (127.0.0.1 only)
sfa ui --dir ./my-assets --host 127.0.0.1 --port 4562 --open

# Activate a commercial SOV1 license offline (embedded production public key)
sfa license activate 'SOV1.<payload>.<signature>' --dir ./my-assets
sfa license status --dir ./my-assets
sfa license deactivate --dir ./my-assets
```

## Bolt-In Module Contract (`sovereign.module.v1`)

```ts
import {
  FIXED_ASSETS_MODULE_MANIFEST,
  createFixedAssetsModuleAdapter,
  createStandaloneContext,
} from 'sovereign-fixed-assets/module';

const ctx = createStandaloneContext({ dataDir: './client-books', taxYear: 2025 });
const mod = createFixedAssetsModuleAdapter(ctx);
const form4562 = mod.form4562();
```

Data is stored non-destructively under `<dataDir>/fixed-assets/assets.json` with an accompanying `checksum.sha256` manifest. Toggling the module off in `sovereign-accounting` never deletes data.

## Known Limits & Honesty

- **Not tax or legal advice**: Outputs are deterministic workpapers verified against IRS Pub 946, Form 4562, and Form 4797 instructions; a qualified CPA or taxpayer must review every figure before filing.
- **CPA REVIEW ITEM**: Statutory rates, caps, the 2025 OBBBA acquisition-date cutoff, §280F tables, Form 4562 line math, and §1250 / §291 recapture character are encoded for workpaper use only. A qualified CPA must review them before taxpayer filing.
- **Short tax years & specialized elections**: Short-year proration (< 12 months), §168(i) general asset accounts, and Indian reservation property accelerated recovery periods are not yet implemented.
- **Zero telemetry**: No network calls ever occur unless you explicitly run `sfa check-update`.

## Verification

```bash
npm run verify   # typecheck, eslint (0 warnings), data-guard, test:coverage (>=90% branch), build, smoke
npm run stress   # 2,500-asset multi-book + 5-yr projection + Form 4562 + GL stress benchmark
```

## Part of Infinite Systems

This repository is the MIT source for Sovereign Fixed Assets, the desktop-first fixed assets and depreciation module from Infinite Systems. The desktop edition uses **BYOK AI**: you bring your own API key when you want assisted work. Depreciation, forms, and journal entries stay deterministic.

- [Desktop product page](https://infinitesystems.org/products/fixed-assets)
- [Live interactive browser sandbox](https://infinitesystems.org/demo/fixed-assets) (no signup required)
- [Full CPA workflow sandbox](https://infinitesystems.org/demo/cpa-workflow)
- [Scale x Module pricing](https://infinitesystems.org/pricing)
- [Companion open-source packages](https://infinitesystems.org/open-source)

## License

MIT. Copyright (c) Tyler Tolbert / Infinite Systems LLC.
