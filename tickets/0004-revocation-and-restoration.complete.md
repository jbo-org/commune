# TICKET-004 — Revocation, Promotion & Restoration

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-003

## Objective

Implement `/revoke` with atomic `change` restructuring, child promotion, self-revocation/abdication, and coordinator restoration.

## Requirements

- Any node may revoke itself or any descendant in its subtree (never ancestors, siblings, or unrelated branches).
- `/revoke` accepts required `change` map of per-child absolute destination paths; omitted children/subtrees are revoked; empty `change` revokes entire subtree.
- Validate destinations, reject conflicts/cycles, preserve retained node IDs and seniority, apply atomically, and recalculate succession.
- Revoked nodes cannot `/reconnect`; historical audit records remain intact.
---
### Completion Summary
- **Ticket:** 0004-revocation-and-restoration
- **Branch:** 0004-revocation-and-restoration
- **Summary of Changes:**
  - Implemented `packages/commune/revocation.jbo` with `commune_can_revoke`, `commune_can_promote`, and `commune_has_change_map`.
  - Updated `commune.sources` to include `packages/commune/revocation.jbo`.
  - Added deterministic test suite `tests/commune/revocation_test.jbo`.
  - Staged `tickets/0005-agent-runtime-and-roles.md` for the agent runtime & configurable roles work.
- **Files Modified / Added:**
  - `commune.sources`
  - `packages/commune/revocation.jbo`
  - `tests/commune/revocation_test.jbo`
  - `tickets/0005-agent-runtime-and-roles.md`
- **Verification Results:**
  - `milestone1.jbo`, `lifecycle_test.jbo`, `hierarchy_test.jbo`, `revocation_test.jbo` all exited `0` (`MILESTONE_1_PASS`, `TICKET_002_PASS`, `TICKET_003_PASS`, `TICKET_004_PASS`).

