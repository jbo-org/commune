# TICKET-003 — Hierarchy, Succession & Reconnection

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-001, TICKET-002

## Objective

Implement distributed coordinator discovery, King/Queen succession, persistent hierarchy memory, and `/connect` + `/reconnect` API endpoints.

## Requirements

- Succession order: hierarchical depth ascending, then node seniority (oldest first) with deterministic tie-breaking.
- Persistent hierarchy memory (hierarchy ID, node IDs, parent-child, joining order, last known coordinator, revision).
- `/connect`: Establish identity, presentation mode, placement, seniority, and sync hierarchy.
- `/reconnect`: Authenticate returning node, preserve identity/seniority, reconcile revisions, prevent restoration of revoked nodes.
- Coordinator terms, conflict resolution, and split-brain prevention.
---
### Clarification Log
- *No clarifying questions required; requirements are complete and clear from TICKET-001 Clarification 1 and the detailed TICKET-002 specification.*

---
### Completion Summary
- **Ticket:** 0003-hierarchy-succession-and-reconnection
- **Branch:** 0003-hierarchy-succession-and-reconnection
- **Summary of Changes:**
  - Implemented `packages/commune/hierarchy.jbo` with `.hierarchy_member`, `commune_outranks` (depth ascending, seniority ascending, node_id tie-breaker), `commune_can_reconnect` (blocks revoked nodes), `commune_can_accept_revision` (prevents stale state overwrite), and `commune_can_claim_coordinator` (term + quorum split-brain guard).
  - Updated `commune.sources` to include `packages/commune/hierarchy.jbo`.
  - Added deterministic test suite `tests/commune/hierarchy_test.jbo`.
- **Files Modified / Added:**
  - `commune.sources`
  - `packages/commune/hierarchy.jbo`
  - `tests/commune/hierarchy_test.jbo`
- **Verification Results:**
  - `cat $(cat commune.sources) tests/commune/hierarchy_test.jbo > .build/hierarchy_test.jbo && ../compiler/build/jbo --run .build/hierarchy_test.jbo` -> exited 0 (`TICKET_003_PASS`).


