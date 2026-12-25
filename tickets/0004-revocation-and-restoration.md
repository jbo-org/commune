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
