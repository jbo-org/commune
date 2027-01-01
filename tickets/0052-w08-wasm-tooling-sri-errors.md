# W-08: WASM Tooling, Source Maps, Error Surface & SRI

**Status:** COMPLETE
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-05, W-07

## Goal
Add `jbo build --target wasm` producing `app.wasm` + thin loader + SHA-256 SRI hash, with runtime errors surfaced via `jbo:error`.

## Work
- Emit source/line debug metadata for dev builds.
- Compute and embed `integrity="sha256-..."` matching `../compiler/docs/browser.md`.
- Catch WASM traps and dispatch `jbo:error` custom events with JBO source locations.

## Acceptance Criteria
- Clean dev/prod build command; strict CSP (`script-src 'self' 'wasm-unsafe-eval'`) compatible.
