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
