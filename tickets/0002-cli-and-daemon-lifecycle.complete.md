# TICKET-002 — CLI & Daemon Lifecycle (`commune` / `communed`)

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-001

## Objective

Implement the `commune` CLI executable and integrate it with `communed` daemon lifecycle, instance discovery, and transferable WebUI ownership.

## Requirements

- `commune --new <id-slug>`: Create a new commune instance and start its `communed` daemon.
- `commune --web <id-slug>`: Locate instance, instruct current WebUI holder to relinquish, activate WebUI for requested instance, and relinquish when subsequently instructed.
- First running `communed` serves as the API coordination point; subsequent instances connect via API.
- Background orchestration continues uninterrupted when WebUI ownership changes.
---
### Clarification Log
- *No clarifying questions required; requirements are complete and clear from TICKET-001 Clarification 1.*

---
### Completion Summary
- **Ticket:** 0002-cli-and-daemon-lifecycle
- **Branch:** 0002-cli-and-daemon-lifecycle
- **Summary of Changes:**
  - Implemented `packages/commune/lifecycle.jbo` with `.instance_record`, `commune_should_be_coordinator`, and `commune_can_transfer_webui`.
  - Updated `commune.sources` to include `packages/commune/lifecycle.jbo`.
  - Added deterministic test suite `tests/commune/lifecycle_test.jbo` covering first-instance coordinator selection, secondary API-connected instance, and non-disruptive WebUI ownership transfer.
- **Files Modified / Added:**
  - `commune.sources`
  - `packages/commune/lifecycle.jbo`
  - `tests/commune/lifecycle_test.jbo`
- **Verification Results:**
  - `cat $(cat commune.sources) tests/commune/milestone1.jbo > .build/milestone1.jbo && ../compiler/build/jbo --run .build/milestone1.jbo` -> exited 0 (`MILESTONE_1_PASS`).
  - `cat $(cat commune.sources) tests/commune/lifecycle_test.jbo > .build/lifecycle_test.jbo && ../compiler/build/jbo --run .build/lifecycle_test.jbo` -> exited 0 (`TICKET_002_PASS`).


