# Epic: Reactive data across resources (Tickets 1–11)

**Status:** COMPLETE
**Priority:** HIGH

## Ticket 1: Existing Data & Expression Path Trace (Completed)
- **Storage & load**: Wiki pages live in `<instance>/wiki/pages/<slug>.json`, mirrored into `<instance>/content/wiki/<slug>.json` (Git-tracked on `main`).
  - Backend routes in [src/commune_http.jbo](file:///home/mrovkill/Projects/jbo-org/commune/src/commune_http.jbo): `GET /api/wiki`, `GET /api/wiki/page/<slug>?format=all`, `POST /api/wiki`, `DELETE /api/wiki/page/<slug>`.
- **Resource IDs / namespaces / paths**:
  - Wiki pages: `slug` (`[a-z0-9-]+`), existing cross-link scheme `wiki:<slug>` and `[[slug|Label]]`.
  - Node IDs: validated in [packages/commune/address.jbo](file:///home/mrovkill/Projects/jbo-org/commune/packages/commune/address.jbo) (`.is_valid_node_id`).
  - Workspace files: `content/<rel>` with Git short-hash revisions (`git_rev`).
- **Expression syntax & evaluator**:
  - `{{...}}` placeholders in [packages/commune/wiki.jbo](file:///home/mrovkill/Projects/jbo-org/commune/packages/commune/wiki.jbo) (`.resolve_data_path`, `.expand_vars`) and [web/commune_ui.js](file:///home/mrovkill/Projects/jbo-org/commune/web/commune_ui.js) (`expandWikiVars`).
  - Literal brace escaping: `\{{`, `\}}`, `\\{{`.
- **Editor & refresh seams**:
  - `wikiState` (`pages`, `draft`, `currentSlug`), `refreshCommuneWiki()`, `renderWikiVisualEditor()`, `renderWikiVarDiagnostics()` in [web/commune_ui.js](file:///home/mrovkill/Projects/jbo-org/commune/web/commune_ui.js).
  - Styles and mobile CSS in [web/index.html](file:///home/mrovkill/Projects/jbo-org/commune/web/index.html).

## Design Summary (Tickets 2–11)
- **Canonical address**: `<namespace>:<slug>#<field.path>` (default namespace `wiki`, so `slug#field.path` → `wiki:slug#field.path`; bare `field.path` → current page).
- **Namespaces**: Built-in `wiki`, `self`, `local` (all map to canonical `wiki:<slug>`) plus per-page `namespaces` / `data._namespaces` alias map. Unknown namespace fails explicitly.
- **Dynamic target expressions**: `[expr]` segments inside references (e.g. `{{[target_slug]#[target_field]}}`, `{{wiki:[page].prefix#total}}`).
- **Expressions**: `+ - * / %`, parentheses `(...)`, numeric/string literals, and `round`, `upper`, `lower`, `concat` helpers.
- **Dependency graph**: Tracks both **target dependencies** (used to evaluate `[expr]`) and **value dependencies** (read from resolved canonical target). Reverse index updates only affected dependents and prunes obsolete edges when a target switches.
- **Failure states**: Explicit, inspectable `[ERR: ...]` values for unknown namespace, missing resource, missing field, invalid expression, and dependency cycle — never hides failures behind stale values or breaks unrelated rendering.
- **Reusable module**: [web/wiki_reactive.js](file:///home/mrovkill/Projects/jbo-org/commune/web/wiki_reactive.js) (loaded before `commune_ui.js`, pure JS, directly testable in Node!).
- **Tests**: [tests/wiki_reactive_test.mjs](file:///home/mrovkill/Projects/jbo-org/commune/tests/wiki_reactive_test.mjs) covering all 10 required cases.
- **Mobile (Ticket 11)**: Responsive A16-sized (`<= 640px`) wiki view, columns, modal, and floating Add bar in [web/index.html](file:///home/mrovkill/Projects/jbo-org/commune/web/index.html).

## Ticket Status
- [x] Ticket 1: Trace existing data & expression paths
- [x] Ticket 2: Canonical addresses for resources & fields
- [x] Ticket 3: Namespace resolution to canonical roots
- [x] Ticket 4: Expressions in references (`[expr]`)
- [x] Ticket 5: Cross-resource value reads & calculations
- [x] Ticket 6: Dependency tracking (target + value deps, pruning)
- [x] Ticket 7: Reactive recalculation on source changes
- [x] Ticket 8: Failure states (namespace/resource/field/expr/cycle)
- [x] Ticket 9: Connect reactive values to wiki view & editor
- [x] Ticket 10: Focused tests (`tests/wiki_reactive_test.mjs`)
- [x] Ticket 11: Mobile A16-sized wiki layout
