# Agent & Contributor Rules

- Keep cognitive and cyclomatic complexity <= 8 and nesting depth <= 3 across all `src/` files.
- Never use floating-point math for money or depreciation rates; use `bigint` cents and integer bps/ppm.
- Maintain >= 90% branch coverage and 0 ESLint warnings.
- Run `npm run verify` and `sovereign-repo-standard pr-gate . --strict` before opening or merging any PR.
