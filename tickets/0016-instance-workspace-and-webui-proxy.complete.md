# TICKET-0016 — Instance Workspace (`~/.commune/instances/<id-slug>/`) & WebUI Proxying

**Priority:** HIGH
**Status:** OPEN
**Depends on:** TICKET-0002, TICKET-0015
**Language:** JBO
**Compiler:** ../compiler

## Objective

Each `commune --new <id-slug>` instance owns `~/.commune/instances/<id-slug>/` containing:
- `commune.json` (`parent`: `"self"` for first `--new` else parent `ip:port`; `agent`: `{ "source": "<agent-id-or-sub-instance-id>" }`)
- `SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `memory.json`, `SCRATCHPAD.md`, `rag.sqlite`, `data/`

## Behavior

- Top node (`parent: "self"`) opens the WebUI by default and answers directly to the user.
- If no `agent` exists at the end of a chain, mark the instance as unusable in the `chat` WebUI.
- Non-root instances connect to `parent` via `ip:port` (or default) to request instructions, list capacity, or request WebUI ownership; root `commune` proxies WebUI to the requesting instance.
---
