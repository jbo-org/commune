# Put ALL agent files in `content/` and ensure proper Git revisions for every `content/` file

**Status:** COMPLETE
**Priority:** HIGH

## Problem
1. Requisite agent files (`SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `SYSTEM_PROMPT.md`) are missing from `content/` (only `INSTRUCTIONS.md` appeared separately under `Local · main / Current`).
2. Existing/backfilled files in `content/` can sit untracked or unmerged outside `content/.git` `main`, so they don't show a proper Git revision (`vN (<short_hash>)`) in Workspace files.

## Design
1. **All agent files inside `content/`**:
   - Canonical paths in `content/`:
     - `content/SOUL.md`
     - `content/INSTRUCTIONS.md`
     - `content/PERSONA.md`
     - `content/SYSTEM_PROMPT.md`
   - Add `.cnative .ensure_content_agent_files(workspace_path)` that:
     - Ensures `content/.git` exists on `main`.
     - For each of the 4 agent files (`SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `SYSTEM_PROMPT.md`): if `content/<FILE>` is missing, migrate from `markdown/current/<FILE>` if present, else create it.
     - Also backfills any `wiki/pages/*.json` missing from `content/wiki/`.
     - If any files in `content/` are untracked in `content/.git`, stages & commits them on `main` (only initial seed/migration) so every file in `content/` has a real numerical revision (`rev-list --count main -- <path>`) and short commit hash (`log -1 --format=%h main -- <path>`).
   - Call `.ensure_content_agent_files(workspace_path)` in `GET /api/files`.
2. **Update `current_paths` & `role_kind_to_path`**:
   - Point `.role_kind_to_path` and `GET /api/files` `current_paths` to `content/SOUL.md`, `content/INSTRUCTIONS.md`, `content/PERSONA.md`, `content/SYSTEM_PROMPT.md`.
   - Route `write_current` in `POST /api/files` through the same branch-change-first + primary-agent merge ticket workflow in `content/.git`.
3. **WebUI**:
   - In `web/commune_ui.js`, keep all 4 agent files inside `content/` (no separate orphaned `Current` section duplicating them outside `content/`), showing each file's real `vN (<git_rev>)` badge and header breadcrumb.
   - Bump script cache-busting query string in `web/index.html` to `?v=0.0.8-r4`.

## Acceptance Criteria
- Fresh or existing workspace `GET /api/files` always contains `content/SOUL.md`, `content/INSTRUCTIONS.md`, `content/PERSONA.md`, and `content/SYSTEM_PROMPT.md` inside `entries` with `revision >= 1` and a real 7-char Git short hash `git_rev`.
- Existing `markdown/current/<FILE>` content is preserved/migrated when `content/<FILE>` is missing.
- `content/wiki/getting-started.json` (and any other `content/` files) show their real `revision` and `git_rev` on `GET /api/files` and `GET /api/files?path=...`.
- Editing any agent file via `POST /api/files` (`write_current` or `write_file`) updates `content/<FILE>` via Git branch + primary-agent merge ticket and increments its revision & short hash.
- `node -c web/app.js && node -c web/commune_ui.js && ./build.sh` clean; verified end-to-end on an isolated daemon.
