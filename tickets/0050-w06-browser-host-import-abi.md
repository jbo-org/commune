# W-06: Minimal Browser Host Import ABI (Thin JS Trampoline)

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-02, W-04

## Goal
Define and implement the smallest possible `env.*` import table bridging WASM to browser APIs with zero `eval`.

## Work
- **DOM**: `create_element`, `create_text`, `set_attr`, `remove_attr`, `set_prop`, `get_prop`, `set_text`, `set_html`, `class_toggle`, `append`, `insert_before`, `remove`, `query`, `query_all`, `get_rect`, `focus`, `scroll_into_view`, `selection_set`, `selection_get`.
- **Events**: `listen`, `unlisten`, `event_prevent_default`, `event_stop_prop`, `event_key`, `event_value`, `event_target`.
- **Network**: `fetch_start(req_id, method, url, headers_json, body_ptr, body_len)`.
- **Platform**: `storage_get/set/del`, `location_hash_get/set`, `history_replace`, `now_ms`, `set_timeout`, `set_interval`, `clear_timer`, `raf`, `confirm`, `alert`, `console_log`, `copy_clipboard`.
- Manage DOM node handles in a JS table with explicit release to prevent leaks.

## Acceptance Criteria
- Documented ABI with handle-table lifecycle; strictly zero `eval` or `new Function`.
