# TICKET-0019 — Persist explicit child links and report live node identity

**Status:** COMPLETE
**Priority:** HIGH

## Acceptance

- [x] Persist a verified child endpoint and preserve its seniority on reconnect.
- [x] Report live node identity, agent mode, and offline or unreachable endpoints.
- [x] Keep unrelated local workspaces out of the child list.
- [x] Prevent revoked children from reconnecting.

Verified by the daemon end-to-end suite with live registration, shutdown, restart, and revocation.
