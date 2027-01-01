# W-19: Migrate `view-wiki` (`Wiki` + Row/Column Editor) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-12, W-13, W-14

## Goal
Rewrite the Wiki view and modal visual editor in client-side WASM JBO.

## Work
- Sidebar search, tag filter, page list with expanded `{{vars}}`, HTML/Markdown/JSON tabs, Preview/Save/Delete.
- Modal visual editor with **Row/Column** containers (`1/N`), insert-after-selection (`+ Row`, `+ Column`), per-column controls (`←`, `→`, `+`, `×`, active highlight), floating **`Done`** button, glowing pulsing **`Add:`** bar, auto-focus & placeholder highlight on insert, Enter-as-Done tags, and `\{{`/`\}}` escaping.
- Live reactive variable highlighting, `#wiki-var-diagnostics`, keyboard-navigable autocomplete, and cross-resource reactive rendering via `wiki_reactive.jbo`.

## Acceptance Criteria
- 100% parity with Tickets 0033, 0035, 0041, 0043 + Row/Column editor.
