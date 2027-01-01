# W-13: Pure-JBO Reactive Cross-Resource Engine (`packages/web/wiki_reactive.jbo`)

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-05, W-12

## Goal
Port `web/wiki_reactive.js` (Ticket 0043) to pure client-side JBO compiled to WASM.

## Work
- Canonical `<ns>:<slug>#<field>` addressing + shorthands (`field`, `slug#field`).
- Built-in (`wiki`, `self`, `local`) and alias (`namespaces` / `data._namespaces`) resolution.
- Dynamic `[expr]` target expressions, arithmetic (`+ - * / %`), `round`/`upper`/`lower`/`concat`.
- Dual target+value dependency tracking, reverse index, obsolete-edge pruning on target switch, explicit cycle detection, and `[ERR: ...]` markers.

## Acceptance Criteria
- All 9 test cases from `tests/wiki_reactive_test.mjs` pass under WASM.
