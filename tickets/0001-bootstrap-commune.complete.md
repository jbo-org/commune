# TICKET-001 — Bootstrap Commune

**Assigned to:** agy
**Priority:** CRITICAL
**Status:** OPEN
**Language:** JBO
**Compiler:** `../compiler`

## Objective

Implement Commune, a recursive, heterogeneous AI agent orchestration
framework written entirely in JBO.

Begin by establishing the foundational architecture and a working
proof of concept.

## Requirements

- Use `../compiler` as the authoritative reference for JBO syntax,
  standard library capabilities, and compilation.
- Read the compiler documentation and examples before implementation.
- Identify missing language or standard library functionality and
  document it in separate tickets.
- Follow the existing tickets skill workflow.

## Architecture

### Nodes

- Every individual agent is a node.
- Every group of agents can itself operate as a node.
- Nodes may contain subordinate nodes recursively.
- Nodes determine their presentation mode upon connection.
- Individual and composite nodes share a common interface.
- Task delegation supports both individual and composite nodes.

### Communication

- Any node may communicate with any other accessible node.
- Communication is independent of delegation hierarchy.
- Propositions belong to the presenting node.
- Recipients need no knowledge of a node's internal composition.

### Scratchpads

- Every node owns a persistent scratchpad.
- Descendants inherit read access to ancestor scratchpads.
- Descendants may propose modifications to any ancestor's scratchpad.
- Scratchpad owners retain modification authority.
- Scratchpad changes must be revisioned and attributable.

### Governance

- Permissions are enforced by the runtime.
- Delegation cannot implicitly elevate privileges.
- Support multiple supervising agents per node.
- Support configurable approval requirements.
- Preserve human intervention and override capabilities.
- Record decisions, requests, approvals, and execution results.

## Initial Milestone

Implement a minimal executable demonstrating:

- [ ] Project structure and build configuration.
- [ ] Unified node abstraction.
- [ ] Recursive node composition.
- [ ] Individual and collective presentation modes.
- [ ] Message passing between nodes.
- [ ] Task delegation.
- [ ] Hierarchical scratchpad inheritance.
- [ ] Authorized scratchpad modification requests.
- [ ] Mock agents for deterministic testing.

## Development Instructions

1. Inspect `../compiler`.
2. Review existing repository contents.
3. Produce an implementation plan.
4. Identify architectural ambiguities and ask substantive questions.
5. Break subsequent work into appropriately scoped tickets.
6. Implement and test the foundational milestone.
7. Document build instructions and outstanding limitations.

## Design Philosophy

Controlled diversity. Controlled chaos. Deterministic governance.

The orchestration system must remain capable of extracting useful
contributions from unreliable agents while independently enforcing
their operational boundaries.

## Acceptance Criteria

Commune compiles and runs using the local JBO compiler, demonstrates
recursive orchestration with mock agents, and includes reproducible
tests covering its foundational behavior.

## Notes from Yeet

Yes, agy, we're writing the agent orchestration framework in our
own goddamn programming language.

We're eating the entire bag of dog food.

Let's fucking go.
---
### Clarification Log
- **Agent:** Asked about relationship to `communed`, compiler binary (`../compiler` vs `.build/jbocc`), presentation modes, proposition schema, scratchpad persistence, and governance/approval policies.
- **User:** Provided full runtime architecture (`commune` CLI + `communed` daemon, WebUI ownership transfer, inter-daemon API), coordinator discovery & succession (King/Queen, depth-then-seniority), `/connect` & `/reconnect` with persistent hierarchy memory, and `/revoke` with atomic `change` restructuring. Directed to split into multiple tickets as needed and proceed with Milestone 1.

---
### Completion Summary
- **Ticket:** 0001-bootstrap-commune
- **Branch:** 0001-bootstrap-commune
- **Summary of Changes:**
  - Split follow-on architecture into `0002-cli-and-daemon-lifecycle.md`, `0003-hierarchy-succession-and-reconnection.md`, and `0004-revocation-and-restoration.md`.
  - Implemented Milestone 1 core JBO modules in `packages/commune/node.jbo` and `packages/commune/orchestration.jbo` (unified `.node` abstraction, recursive `parent_id` composition, individual/collective presentation modes, `.proposition` messaging, `.task` delegation with privilege-elevation guard, `.scratchpad_entry` & `.scratchpad_request` with owner/human-override approval).
  - Added `commune.sources` build manifest and deterministic mock-agent test suite `tests/commune/milestone1.jbo`.
- **Files Modified / Added:**
  - `commune.sources`
  - `packages/commune/node.jbo`
  - `packages/commune/orchestration.jbo`
  - `tests/commune/milestone1.jbo`
  - `tickets/0002-cli-and-daemon-lifecycle.md`
  - `tickets/0003-hierarchy-succession-and-reconnection.md`
  - `tickets/0004-revocation-and-restoration.md`
- **Verification Results:**
  - `cat $(cat commune.sources) tests/commune/milestone1.jbo > .build/milestone1.jbo && ../compiler/build/jbo --run .build/milestone1.jbo` -> exited 0 (`MILESTONE_1_PASS`).


