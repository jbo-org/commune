# Port `POST /api/tickets` update/save/comment/delete actions to pure JBO

**Status:** COMPLETE
**Priority:** HIGH

## Problem
Clicking **Save Ticket** (and other ticket modal actions) sends `POST /api/tickets`, which returned `501 (Not Implemented)` because `.cnative .handle_tickets_post` did not handle `update` / `save` / `comment` / `delete` actions for existing tickets in `<workspace>/tickets/` or `$COMMUNE_REPO_ROOT/tickets/`.

## Fix
Inspect all `POST /api/tickets` payloads sent by `web/commune_ui.js` and ensure `.cnative .handle_tickets_post` handles:
- `update` / `save` (status, priority, assigned_to, raw markdown `content`)
- `create`
- `delete`
- `comment`
Persisting cleanly to `<workspace>/tickets/<id>[.md]` (or `$COMMUNE_REPO_ROOT/tickets/<id>[.md]` if the ticket lives there) with explicit `400`/`404` on invalid/missing ticket IDs.

## Acceptance Criteria
- Saving a ticket in the Ticket detail modal returns `200 OK` and persists edits across reload.
- Commenting and deleting a ticket work with proper status codes.
- `./build.sh` clean; verified end-to-end on an isolated daemon.
