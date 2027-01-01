# W-22: Migrate `view-settings` (`Settings`) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-14

## Goal
Rewrite the Settings view in client-side WASM JBO.

## Work
- Single-call `/api/config` hydration with optimistic baseline invalidation on save.
- Write-only provider token (stored host-side in `data/provider.key`, never read back to browser), clear token button.
- `debug.debugScreens` toggle and host/peer configuration flags.

## Acceptance Criteria
- Zero credential leakage to DOM, `localStorage`, or logs; round-trip persistence verified.
