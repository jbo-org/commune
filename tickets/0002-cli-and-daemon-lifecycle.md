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
