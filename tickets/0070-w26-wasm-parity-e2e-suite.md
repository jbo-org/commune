# W-26: Automated Parity & Boundary Test Suite

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-23, W-24, W-25

## Goal
Run an automated headless-browser E2E parity suite against freshly compiled `communed` + `web/app.wasm`.

## Work
- Cover all 8 views, auth gate (`401`), peer separation, wiki reactive tests (all 9+ cases), Row/Column editor, Files Git revisions + branch-first `409` guard + JSON auto-format clean state, Tickets CRUD, RAG URL-encoded `doc_id`, and zero console errors.

## Acceptance Criteria
- Full E2E parity suite passes with zero console errors or JS fallbacks.
