# W-18: Migrate `view-rag` (`Knowledge`) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-12, W-14

## Goal
Rewrite the Knowledge/RAG view in client-side WASM JBO.

## Work
- Ingest form (`POST /api/rag/ingest`), search (`POST /api/rag/search`), document inspector and delete (`GET`/`DELETE /api/rag?doc_id=...` with URL encoding).
- `content/` auto-import indicator and JSON/SQLite export trigger.

## Acceptance Criteria
- Full round-trip ingest/search/get/delete parity including URL-encoded `doc_id`s.
