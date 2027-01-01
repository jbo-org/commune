# W-15: Migrate `view-chat` (`Chat`) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-12, W-14

## Goal
Rewrite the entire Chat view in client-side WASM JBO.

## Work
- Session picker, message list, composer, send/continue/next/rerun/resend via `/api/session` (never external provider URLs).
- `<think>...</think>` and un-opened `...</think>` collapsible reasoning extraction.
- Sender/recipient `envelope` display, `.commune-just-sent` send-only animation (cleared immediately on render).
- Never hold detached message-array references across async boundaries.

## Acceptance Criteria
- Full parity with `web/app.js` chat lifecycle and `AGENTS.md` inference guardrails.
