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
