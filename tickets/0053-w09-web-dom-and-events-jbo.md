# W-09: DOM Handle & Event Runtime (`packages/web/dom.jbo`, `events.jbo`)

**Status:** IN_PROGRESS
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-06, W-07

## Goal
Provide ergonomic JBO wrappers around the browser host import ABI with typed element handles, safe attribute/class/text builders, delegated events, and cleanup helpers.

## Work
- Create `packages/web/dom.jbo` and `packages/web/events.jbo`.
- Provide scoped mount/unmount helpers that release DOM and listener handles deterministically.

## Acceptance Criteria
- Repeated mount/update/unmount cycles leak zero DOM or listener handles.
