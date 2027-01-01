# W-16: Migrate `view-tickets` (`Tickets`) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-12, W-14

## Goal
Rewrite the Ticket board and detail modal in client-side WASM JBO.

## Work
- Board columns, search/status/priority/node filters, 2s polling with offline backoff.
- Detail modal (`GET /api/tickets?follow_rename=1&id=...`), create/update/save/comment/delete (`POST /api/tickets`), raw markdown editor.

## Acceptance Criteria
- Parity with `web/commune_ui.js` ticket board and Ticket 0042 CRUD.
