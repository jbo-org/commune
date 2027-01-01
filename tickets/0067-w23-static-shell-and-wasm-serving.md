# W-23: Static Shell, Stylesheet & `communed` WASM Serving

**Status:** IN_PROGRESS
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-08, W-15..W-22

## Goal
Extract CSS to `web/commune.css`, reduce `web/index.html` to a minimal shell + thin WASM loader (`<100` lines), and serve `.wasm` from `communed` with `Content-Type: application/wasm`.

## Work
- Add `ETag`/cache-busting and correct MIME types in `communed` static file serving.
- Remove inline `<script>` handlers in favor of WASM-bound events.

## Acceptance Criteria
- Cold load serves `app.wasm` with `Content-Type: application/wasm` and zero 404s.
