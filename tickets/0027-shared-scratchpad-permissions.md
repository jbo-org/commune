# Shared multi-scratchpad with `scratchpad.<key>.<verb>` permissions

**Status:** COMPLETE
**Priority:** HIGH

## Objective
Allow all agents and sub-agents to share indexed/named scratchpads governed by explicit permission strings:
- `scratchpad.0.read` — read scratchpad element `0`
- `scratchpad.1.edit` — edit scratchpad element `1`
- `scratchpad.create` — create a new shared scratchpad
- `scratchpad.*.delete` — delete any scratchpad
- Explicit deny rules (e.g. `!scratchpad.0.delete`) always win over allow rules.

## Acceptance Criteria
1. `.ccore .glob_match` supports `*` wildcards in any position (including middle segments like `scratchpad.*.delete`).
2. `.ccore .eval_scratchpad_perm` evaluates dot-separated (`scratchpad.<key>.<verb>`, `scratchpad.create`, `scratchpad.*.<verb>`) and legacy colon-separated (`scratchpad.read:*`, `scratchpad.propose:*`) rules with deny-overrides-allow.
3. `<workspace>/data/scratchpads.json` persists shared scratchpads atomically (`{id, index, title, content, revision, updated_at, updated_by}`), keeping index `0` synced with legacy `scratchpad.md`.
4. `GET /api/scratchpad` returns `scratchpads[]` alongside legacy `content`/`revision`/`history`/`proposals`.
5. `POST /api/scratchpad` supports `read`, `create`, `edit`/`update`, and `delete` with optional `key`/`index`/`id`.
6. `POST /api/tools/exec` exposes `scratchpad.read`, `scratchpad.create`, `scratchpad.edit`, and `scratchpad.delete`, strictly enforcing `agent.permissions` (`403` when denied).
7. Verified live with allow, wildcard (`scratchpad.*.delete`), explicit deny (`!scratchpad.0.delete`), and default-deny (`403`) cases.
