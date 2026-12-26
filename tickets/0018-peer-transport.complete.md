# TICKET-0018 — Authenticate peer traffic and support cross-host links

**Status:** COMPLETE
**Priority:** HIGH

## Acceptance

- [x] Authenticate peer metadata and chat with a dedicated bearer token.
- [x] Require HTTPS for non-loopback links and reject redirects.
- [x] Validate the target node ID before registration and again before chat.
- [x] Keep the administration API off the peer proxy.

Verified with a local TLS proxy and two daemons using separate workspace roots.
