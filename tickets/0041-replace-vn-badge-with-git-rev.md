# Replace `v<n>` badge with actual Git file revision hash

**Status:** COMPLETE
**Priority:** LOW

## Objective
Replace the `v<n>` tag (e.g. `v1 (469f566)`) in **Files** sidebar tree badges, tooltips, header breadcrumbs, and save status with the **actual Git file revision** (e.g. `469f566`), falling back to `v<n>` only when no `git_rev` exists (e.g. legacy files outside `content/.git`).

## Acceptance Criteria
- Sidebar tree badge shows `469f566` (no `v1` prefix) when `git_rev` is present.
- Header breadcrumb shows `Local · main / content/SYSTEM_PROMPT.md · 469f566` (no `v1` prefix) when `git_rev` is present.
- Save updates the header breadcrumb to the new `git_rev`.
- Cache-busting query string in `web/index.html` bumped to `?v=0.0.8-r5`.
- `node -c web/app.js && node -c web/commune_ui.js` passes.
