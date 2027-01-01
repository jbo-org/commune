# Show Git commit short-hash + numerical revision relative to `main` on Files

**Status:** COMPLETE
**Priority:** MEDIUM

## Objective
Show both the **actual Git commit short-hash** (from `git log -1 --format=%h main -- <rel>`) and the **numerical revision relative to `main`** (from `git rev-list --count main -- <rel>`) for every `content/` file in:
- `GET /api/files` tree entries (`revision`, `git_rev`)
- `GET /api/files?path=...` (`revision`, `git_rev`)
- **Files** sidebar tree badge (`vN (<hash>)`) and header breadcrumb (`Local · main / content/... · vN (<hash>)`)
