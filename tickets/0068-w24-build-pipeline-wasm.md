# W-24: Build Pipeline Integration (`./build.sh` & `jbo build`)

**Status:** IN_PROGRESS
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-08, W-23

## Goal
Compile both native `communed` and client-side `web/app.wasm` in a single reproducible build command.

## Work
- Update `./build.sh` and `jbo.package.json` with a `wasm` target.
- Verify SRI hash generation matches served `web/app.wasm`.

## Acceptance Criteria
- Fresh checkout builds daemon + WASM frontend with zero Python and zero Node required at runtime.
