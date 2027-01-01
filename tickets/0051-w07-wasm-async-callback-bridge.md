# W-07: Async Callback / Promise Dispatch Bridge

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-06

## Goal
Support async browser operations (`fetch`, timers, `requestAnimationFrame`, `AbortController`) re-entering WASM cleanly.

## Work
- Export `jbo_on_fetch(req_id, status, headers_ptr, body_ptr, body_len)`, `jbo_on_event(cb_id, ev_handle)`, and `jbo_on_timer(timer_id)`.
- Support request cancellation and stale-response guarding via monotonic request IDs.

## Acceptance Criteria
- Concurrent `fetch` calls, cancellations, and error callbacks execute deterministically without blocking the UI thread.
