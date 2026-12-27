# Contributing to sovereign-fixed-assets

## Setup

Requires Node.js 22.12.0 or newer. Test scripts enable `--experimental-strip-types` so TypeScript tests run on that floor.

```sh
npm ci
npm run verify
```

## Standards

- Keep modules deep and cohesive with strict TypeScript and zero lint warnings.
- Include unit, integration, stress, and red-team tests for new behavior.
- Document known limits honestly in README.md and CHANGELOG.md.
- Never commit secrets, tokens, or personal data.
