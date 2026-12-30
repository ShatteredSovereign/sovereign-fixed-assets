# Changelog

## Unreleased

- Local Web UI now exposes the register actions the engine already supported: view, edit, and remove an asset; full and partial dispositions; Section 1031 real-property exchanges; listed property / Section 280F with business-use percentage; and electing out of bonus depreciation. Form 4562, Form 4797, and general-ledger exports open as printable workpapers, while the existing JSON APIs stay in place. Dollar amounts, IDs, and method labels no longer wrap mid-value, and every form field has a visible label. GAAP schedule rows show the full-month convention. A Section 1031 exchange posts as a like-kind exchange rather than a cash sale. Form 4562 line 14 notes that listed-property bonus is reported in Part V.
- MACRS Mid-Quarter convention audit: schedule JSON and `sfa depreciate` now emit convention applied, Q4 basis cents, total personal-property basis cents, Q4 percentage, and excluded-item count. The exact `> 40%` BigInt test still keeps 40.00% on Half-Year and triggers Mid-Quarter at 40.01%. Q4 basis is reduced by elected §179; same-year disposals, 27.5/39-year real property, and de minimis items are excluded.
- Short-term rental classification: `--class str-39` or `isShortTermRental: true` classifies transient-basis buildings as 39-year nonresidential real property (IRS Pub. 946 Table A-7a mid-month) and surfaces the IRC §168(e)(2)(B) compliance note.
- OBBBA (P.L. 119-21) §168(k) bonus now enforces the acquisition-date **and** placed-in-service-date cutoff for every year: acquired after 2025-01-19 and placed in service after 2025-01-19 → 100%; acquired on/before 2025-01-19 → TCJA phase-down (2025: 40%, 2026: 20%, 2027+: 0%). `acquiredDate` is accepted as an alias of `acquisitionDate`. Class-level bonus opt-out is available via `bonusOptOutPropertyClasses` / `--bonus-opt-out-classes`.
- De minimis safe harbor (Treas. Reg. §1.263(a)-1(f)): annual election with `$2,500` threshold without an AFS and `$5,000` with an AFS. Tagged qualifying items are expensed immediately and excluded from depreciable basis, MACRS schedules, Form 4562 depreciable totals, and the Q4 mid-quarter denominator. JSON and human-readable election statements include taxpayer name, TIN, address, tax year, and threshold.
- `sfa gl-export` now defaults to sovereign-accounting COA accounts `6800` Depreciation Expense (debit) and `1510` Accumulated Depreciation (credit). Optional `--depreciation-account <code|name>` and `--accum-depr-account <code|name>` override those defaults for custom charts of accounts. The local UI GL Export card accepts the same overrides.
- Local loopback UI POST forms accept Chrome `Origin: null` caused by `Referrer-Policy: no-referrer` when `Sec-Fetch-Site: same-origin` or a matching Referer is present, still requiring the CSRF token.
- Embedded Infinite Systems LLC production Ed25519 license public key (`EMBEDDED_LICENSE_PUBLIC_KEY`) as the default offline verifier. `--public-key-file` and `SOVEREIGN_LICENSE_PUBLIC_KEY` still override it for tests and air-gapped custom keys. Raw 32-byte keys convert to SPKI with Node `node:crypto` only.
- Zero-config offline `sfa license status`, `sfa license activate <key-or-file>`, and `sfa license deactivate`. Activation persists a PII-free `license-activation.json` (verified `SOV1` token plus tier, seats, modules, updatesUntil, issuedAt, activatedAt). Buyer email, TIN, SSN, and private keys are never stored.
- Local loopback UI License & Updates panel with CSRF-protected `GET`/`POST`/`DELETE /api/license`. Activation stays offline against the embedded public key (or override). No phone-home and no external CDN calls.
- Node.js engines aligned to `>=22.12.0` so Node 22 LTS installs no longer emit `EBADENGINE` against a Node 24 floor. Test scripts pass `--experimental-strip-types` so `npm test` and `npm run test:coverage` run TypeScript sources on Node 22.12.
- Shared workspace `entity-profile.json` (`sovereign.entity-profile.v1`) read/write with additive unknown-field preservation. Opening a workspace or running `sfa ui` auto-populates company name, entity type, fiscal year start, and state.
- QuickBooks Desktop/Online Fixed Asset List CSV importer (`quickbooks-csv`) in CLI and `sfa ui` drag-drop upload, with MACRS category mapping, review warnings on ambiguous rows, accumulated-depreciation tie-out, and fail-closed malformed dates / negative costs.
- Detached `sfa ui` launcher: `--host 127.0.0.1` (loopback-only), `--port`, `--open`, and no exit on stdin EOF when started without a TTY.

### Security

- Fail-closed client isolation: `snapshotClientYear`, rollover, and the SHA-256 client-binder archive include only assets whose `clientId` exactly matches the requested client. Assets tagged to a different client are never copied or relabeled into another client's book. Untagged legacy assets are excluded unless `includeUntaggedLegacy` is explicitly set.

### Fixed

- GAAP book straight-line and DDB now exclude the disposal month under a full-month convention (placed-in-service month included, day of month ignored). Mid-year disposals no longer take an extra month of book depreciation, so disposal-year amounts, accumulated depreciation, adjusted basis, and `gaapRealizedGainLossCents` prorate by months held before disposal. IRS Pub. 946 MACRS tables are unchanged.
- Same-year placed-in-service and disposal (Treas. Reg. §1.168(d)-1(b)(3)(ii)): property fully disposed of in the year it is placed in service takes `$0.00` MACRS/tax depreciation, is excluded from Form 4562 totals, and realizes gain/loss from original tax basis.
- IRC §1031 exchanges of 27.5/39-year real property now compute relinquished adjusted basis using disposal-year mid-month depreciation through the month of exchange (for example, 5.5 months for a June exchange). The replacement asset keeps the relinquished category unless `--replacement-category` overrides it. CLI `sfa add` defaults 39-year/STR property to `commercial-building` and 27.5-year property to `residential-building`.
- `sfa add --listed` and ledger writes reject unknown IRC §280F listed-property values (such as `auto` or `banana`) and list the valid tokens: `none`, `passenger-auto`, `heavy-suv`, `other-listed`.
- Disposal calculations, `sfa dispose`, and Form 4797 output now include GAAP book accumulated depreciation, adjusted basis, and realized gain/loss alongside the federal-tax Form 4797 amount.
- QuickBooks Fixed Asset List CSV import now parses business-use percentage from `Business Use %`, `Business %`, `Bus Use %`, and `Business Use` (accepting `75%`, `75`, `0.75`, and `0%`). Values must satisfy `0 <= pct <= 100`; omitted or blank cells still default to 100%. A `0%` row imports as a non-business personal asset with `$0.00` depreciable basis and a row-level `ZERO_BUSINESS_USE` warning, while `<0%` and `>100%` still fail closed. Sub-100% business use now flows into depreciable basis and §280F passenger-auto caps.
- Shared `entity-profile.json` reader accepts cross-suite aliases: structured object or plain-string `address`, `entityType` tokens (`llc`, `llc-single`/`llc_single`, `llc-multi`/`llc_multi`, `s-corp`/`s_corp`, `c-corp`/`c_corp`, `sole-prop`/`sole_prop`, `partnership`), optional `companyId`, and additive unknown fields. Fail-closed identity/EIN checks and `**-***XXXX` EIN masking stay in place.
- `parseMoneyToCents` accepts accounting parenthesized amounts such as `($0.00)` (normalized to `0`) and `($1,234.56)` (negative cents). Negative parenthesized amounts remain rejected wherever a non-negative cost is required.
- Shared `entity-profile.json` now requires `legalName` and `entityType`, accepts an EIN only as `XX-XXXXXXX` or 9 digits when provided, and fails closed on missing required fields or malformed EINs. Summary and error output mask EINs to last-4 (`**-***XXXX`) so raw EINs are never exposed.
- Luxury passenger automobiles that claim 100% bonus depreciation and hit the §280F first-year ceiling now recover unrecovered basis in later recovery years under the Rev. Proc. 2019-13 safe harbor, then continue at the Year 4+ §280F ceiling after the recovery period until business-use basis is fully recovered.
- Partial disposals reduce depreciable basis by the retained portion and continue depreciating that retained share through the remaining recovery life. Full disposals still stop depreciation after the disposal year.

- Wave 2 P2: §280F passenger-auto cap remains a ceiling (`allowed = min(tentative, businessUseCap)`); depreciation rows now surface business-use-prorated `sec280fCapCents`. TY2025 assets that omit `acquisitionDate` default conservatively to 40% TCJA bonus and emit `MISSING_TY2025_ACQUISITION_DATE`; optional `strictTy2025AcquisitionDate` fails closed.
- Client-file YoY linking: optional `clientId` / `engagementId`, year-scoped immutable client books, idempotent rollover, additive 1.0.0 → 1.1.0 ledger migration, and a portable SHA-256 client-binder archive (`sovereign.fixed-assets.client-archive.v1`).
- Spec D statutory fixes (CPA REVIEW ITEM before taxpayer filing): exact Mid-Quarter `> 40%` BigInt test; per-asset TY2025 `acquisitionDate` 40%/100% bonus split (P.L. 119-21 §70301 / Notice 2026-11); TY2026 §280F caps per Rev. Proc. 2026-15; Form 4562 Part I Lines 2/8/9/11/12 faithful to the IRS form; post-1986 straight-line real property reports `$0` ordinary §1250 recapture and unrecaptured §1250 gain.
- Fail closed on unsupported MACRS classes at `sfa add` and `FixedAssetsStore.addAsset` / `importAssets`. Supported classes are 3, 5, 7, 10, 15, 20, 27.5, and 39. Depreciation, Form 4562, and projections now raise a domain error for a corrupted stored class instead of a TypeError.
- Reject a disposal date that precedes the asset placed-in-service date at `sfa dispose` and `FixedAssetsStore.recordDisposal`, leaving the ledger unchanged.
- Reject unknown CLI flags with a non-zero exit and a clear error instead of ignoring them.
- npm package contents: the published tarball now includes `SECURITY.md` alongside `README.md`, `LICENSE`, and `CHANGELOG.md`, and explicitly excludes source maps (`*.map`) and `*.tsbuildinfo` build metadata.
- `sfa --help` now lists `sfa support-info` with the `sfa` prefix and the same 2-space indent as the other commands.
- Zero-PII Support Info: `support-info [--json] [--license-file <path> --public-key-file <path>]` prints app, exact package version, short build SHA, tax/rules pack version, entitlement tier, license type, entitled-through date, and OS/arch/Node only. The local Web UI gains a collapsed **Support Info** panel with **Copy Support Info** and an `mailto:support@infinitesystems.org` link carrying only that header. No telemetry, no network calls.
- Offline Ed25519 license entitlement support (`src/support/licensing.ts`): verifies `SOV1.<payload>.<signature>` keys and reads `license_type`, `entitled_through`, and `snapshot_branch`; `isVersionEntitled(releaseDate, releaseSemver, entitlement)` allows releases dated on or before `entitled_through` plus critical patches on the same `major.minor` branch. The account email inside a signed key is never copied into Support Info.
- Flagship Web UI: Dark Obsidian default with a persisted Crisp Paper-Light toggle, `tabular-nums`, the original 4-pointed Sovereign Crown SVG emblem, and Ctrl+K quick jump.
- Interactive 6-year MACRS / Section 179 / Bonus schedules with a Federal Tax vs GAAP Book switcher, a GAAP book vs federal tax depreciation comparison, and the Form 4562 / 4797 summaries.
- Replayable interactive onboarding tutorial with a persistent Replay Tutorial button.
- HTML and JSON responses add `nosniff` (HTML also `X-Frame-Options: DENY` and `no-referrer`). Still bound to 127.0.0.1 only, zero telemetry.

## 0.2.1 — 2026-12-27

- Release fix: the npm tarball contents test now accepts both the npm 11 array and the npm 12 object-keyed `npm pack --dry-run --json` output, so the OIDC publish workflow passes on `npm@latest`.

## 0.2.0 — 2026-12-27

- Clean Alpha release. Includes GL export accounts aligned with the sovereign-accounting chart of accounts and the Wave 1-3 fresh-buyer fixes.

## 0.1.0 — 2026-12-25

- Initial release of `sovereign-fixed-assets`.
- Multi-book depreciation engine (Federal Tax MACRS GDS & ADS, GAAP SL/DDB/UOP, AMT, State).
- Full IRS Pub 946 Appendix A percentage tables (3/5/7/10/15/20-yr HY & MQ Q1–Q4, 27.5-yr & 39-yr MM).
- Automatic 40% Mid-Quarter test, Section 179 limits/phase-out/carryforward, OBBBA/TCJA Bonus Depreciation, and §280F Luxury Auto caps.
- Disposals, §1245/§1250 recapture, and §1031 real-property like-kind exchanges.
- IRS Form 4562 & Form 4797 workpapers, 5-year projections, balanced GL sync (`sovereign.gl-batch.v1`), and Asset Keeper Pro / Fixed Assets CS CSV importer.
- Standalone `sfa` CLI, local `127.0.0.1` Web UI with 4-pointed Sovereign Crown emblem, and `sovereign.module.v1` (`sovereign.fixed-assets.v1`) bolt-in contract.
