# W-10: API Client & Auth Gate (`packages/web/api.jbo`)

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-07, W-09

## Goal
Implement a same-origin `fetch` wrapper for all `/api/*` endpoints with `COMMUNE_ADMIN_TOKEN` handling, structured JSON error parsing, and stale-response cancellation.

## Work
- Trust loopback same-origin without placeholder token prompts; prompt for token only when server returns `401`.
- Never send inference API keys or call external provider URLs from the browser.

## Acceptance Criteria
- Matches `web/app.js` `apiJson()` behavior across `200`, `400`, `401`, `403`, `404`, `409`, `500`, `501`.
