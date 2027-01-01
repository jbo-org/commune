# W-17: Migrate `view-hierarchy` (`Network`) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-14

## Goal
Rewrite the multi-node Network/Hierarchy view in client-side WASM JBO.

## Work
- Node identity card, peer list & status badges.
- Connect, reconnect, and soft-revoke actions (`/connect`, `/reconnect`, `/revoke`), peer message composer (`/api/message`), and `403` revoked state display.

## Acceptance Criteria
- Verified live across two isolated `communed` instances.
