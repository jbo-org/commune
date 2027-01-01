# W-21: Migrate `view-files` (`Files` + Git Revisions & Branches) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-12, W-14

## Goal
Rewrite the Workspace Files view in client-side WASM JBO.

## Work
- Recursive tree showing `content/` (including `SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `SYSTEM_PROMPT.md`).
- Display actual Git commit short-hash badges (`469f566` / `uncommitted`).
- Reload + auto-reload, right-click folder context menu (**New file** / **New folder**), hidden editor when closed.
- Auto-type detection, JSON auto-format & auto-check without false-dirty state on open/toggle.
- Per-actor branch display, `switch_branch`, merge-ticket status display on save, and `?branch=` preview.

## Acceptance Criteria
- Parity with Tickets 0029, 0030, 0032, 0033, 0036, 0037, 0038, 0039, 0040, 0041.
