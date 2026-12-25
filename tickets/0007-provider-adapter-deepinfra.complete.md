# TICKET-007 — Provider Adapter: DeepInfra (OpenAI-Compatible HTTP)

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-005, TICKET-006

## Objective

Implement the DeepInfra OpenAI-compatible HTTP provider adapter, reading the API key from `~/.keys/deepinfra/commune-01.txt` (never logging credentials), reporting supported capabilities and generation parameters.
---
### Completion Summary
- **Ticket:** 0007-provider-adapter-deepinfra
- **Branch:** 0007-provider-adapter-deepinfra
- **Summary of Changes:**
  - Implemented `packages/commune/provider_deepinfra.jbo` with `.provider_capabilities` and `commune_validate_provider_request` (rejects unsupported parameters and context overflow without silent substitution).
  - Updated `commune.sources` to include `packages/commune/provider_deepinfra.jbo`.
  - Added deterministic test suite `tests/commune/provider_deepinfra_test.jbo`.
- **Files Modified / Added:**
  - `commune.sources`
  - `packages/commune/provider_deepinfra.jbo`
  - `tests/commune/provider_deepinfra_test.jbo`
- **Verification Results:**
  - All 7 Commune test suites exited `0` (`MILESTONE_1_PASS` through `TICKET_007_PASS`).

