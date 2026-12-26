# TICKET-0020 — Support agentless nodes and route chat to child agents

**Status:** COMPLETE
**Priority:** HIGH

## Acceptance

- [x] Start a workspace without a local agent.
- [x] Send chat from that workspace to a selected child or default delegate.
- [x] Route through nested sub-units with bounded delegation and cycle detection.
- [x] Keep node agent history in the node serving the request.

Verified with the deterministic mock model and real daemon-to-daemon requests.
