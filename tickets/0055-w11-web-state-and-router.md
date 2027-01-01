# W-11: State Store, `localStorage` Persistence & Hash Router

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-09, W-10

## Goal
Implement `packages/web/state.jbo` and `packages/web/router.jbo` for central UI state, `localStorage` preferences, hash routing, and deep linking.

## Work
- Support `#chat`, `#tickets`, `#hierarchy`, `#rag`, `#wiki:<slug>`, `#agents`, `#files`, `#settings`.
- Support `?ticket=<id>` deep linking and browser back/forward navigation.

## Acceptance Criteria
- Full back/forward/reload state parity across all 8 views.
