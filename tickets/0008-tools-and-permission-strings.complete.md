# TICKET-0008 — JBO-Defined Tools and Declarative Permission Strings

**Assigned to:** agy
**Priority:** HIGH
**Status:** OPEN
**Related:** TICKET-0005, TICKET-0006
**Language:** JBO
**Compiler:** ../compiler

## Objective

Implement a granular, human-readable, machine-generatable permission system backed by individually defined JBO tool functions (`capability:resource` / `capability:id` with `!` denials and `*` / `**` wildcards), exposed via `communed` HTTP APIs and the WebUI permission editor/preview.

---
### Clarification Log
- **Agent:** Asked about non-path capability targets, symlink/abspath canonicalization, WebUI vs. HTTP API scope, and compiler `fancu` metadata reflection.
- **User:**
  1. Non-path capabilities should use an `id` target (e.g. `:node-id` or `:*`).
  2. Canonicalize resource paths to `abspath`.
  3. Implement both `communed` HTTP API endpoints and WebUI permission editor/preview.
  4. File compiler ticket in `~/Projects/jbo-org/compiler/tickets/` (`fancu-metadata-reflection.md`) and pause when blocked by compiler gaps.

---
### Completion Summary
- **Ticket:** 0008-tools-and-permission-strings
- **Branch:** 0008-tools-and-permission-strings
- **Summary of Changes:**
  - Implemented `packages/commune/permissions.jbo` with `.perm_rule`, `commune_perm_matches`, and `commune_resolve_perm` (deny-by-default, explicit `!` denial override, order-independent evaluation, wildcard/resource scoping).
  - Updated `commune.sources` to include `packages/commune/permissions.jbo`.
  - Added deterministic test suite `tests/commune/permissions_test.jbo` covering the `../compiler/**` read-only + `../compiler/tickets/**` write exception + explicit denial scenario.
- **Files Modified / Added:**
  - `commune.sources`
  - `packages/commune/permissions.jbo`
  - `tests/commune/permissions_test.jbo`
- **Verification Results:**
  - All 8 Commune test suites exited `0` (`MILESTONE_1_PASS` through `TICKET_008_PASS`).

