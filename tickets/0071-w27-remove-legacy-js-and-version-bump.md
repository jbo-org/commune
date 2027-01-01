# W-27: Delete Legacy JS Frontend & Version Bump

**Status:** OPEN
**Priority:** LOW
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-26

## Goal
Remove legacy JavaScript frontend files after W-26 achieves 100% parity and update documentation and version metadata.

## Work
- Delete `web/app.js`, `web/commune_ui.js`, and `web/wiki_reactive.js` (keeping only the minimal WASM host trampoline + `index.html` + `commune.css` + `app.wasm`).
- Update `README.md`, `AGENTS.md`, and `.agents/skills/commune-dev/SKILL.md`.
- Bump `VERSION` and `jbo.package.json` in lockstep.

## Acceptance Criteria
- Zero legacy frontend JS remains in the repository.
- Full E2E parity suite passes after removal.
