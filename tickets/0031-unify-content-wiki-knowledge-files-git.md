# Unify instance `content/` with Wiki, Knowledge, and Files (Git-managed JSON + `debugScreens` toggle)

**Status:** COMPLETE
**Priority:** HIGH

## Objective
1. Fix `TypeError: Cannot read properties of undefined (reading 'instructions')` when opening role files in `#files`.
2. Unify `<instance>/content/` as the single Git-managed JSON source of truth across:
   - **Files**: shows `content/` (including `content/wiki/<slug>.json`) and commits changes to the local `content/.git` repo.
   - **Wiki**: mirrors every saved/deleted wiki page to `<instance>/content/wiki/<slug>.json` (and commits to `content/.git`).
   - **Knowledge**: auto-imports saved `content/` files into `data/rag_store.json` (collection `"content"`) **unless** `debug.debugScreens` (`debug_screens`) is enabled in **Settings**.
   - **Settings**: provides a **Debug screens** checkbox persisted in `commune.json`.

## Plan
1. Fix `markdownLibrary.current?.[file.kind]` guard in `web/commune_ui.js` and add `"current":{}` + `"debug_screens"` in `GET /api/files` (`src/commune_http.jbo`).
2. Add `git init` for `<instance>/content` in `bin/commune` and `.cnative .git_commit_content` helper in `packages/commune/http_native.jbo`.
3. Mirror wiki saves/deletes in `handle_wiki_post` / `handle_wiki_delete` into `<instance>/content/wiki/<slug>.json`, auto-commit to `content/.git`, and auto-index into `data/rag_store.json` when `debug.debugScreens` is false.
4. Auto-commit and auto-index `content/` writes in `handle_files_post` when `debug.debugScreens` is false.
5. Add **Debug screens** toggle in `web/index.html` + `web/app.js` synced via `POST /api/config`.
6. Verify live on isolated instance:
   - Clicking `INSTRUCTIONS.md` returns no JS error.
   - Saving a wiki page writes `content/wiki/<slug>.json`, creates a Git commit in `content/.git`, and auto-indexes into `GET /api/rag`.
   - Enabling `debug.debugScreens: true` skips auto-import into Knowledge.
7. Commit and push to `origin/jbo` and `origin/main`.
