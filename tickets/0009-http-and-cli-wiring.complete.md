# TICKET-0009 — HTTP & CLI Wiring (`commune` / `communed`)

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-0002, TICKET-0003, TICKET-0004, TICKET-0008

## Objective

Wire `commune` (`--new <id-slug>`, `--web <id-slug>`) and `communed` (`/connect`, `/reconnect`, `/revoke`, `/permissions/validate`, `/permissions/preview`, `/permissions`) over the `127.0.0.1` POSIX socket/HTTP layer.
---
