# Files UX: show versions, remove "Save version", auto-version on save, show editor only when file open, folder right-click menu

**Status:** COMPLETE
**Priority:** HIGH

## Objective
Complete all 5 requested Files UX improvements:
1. Show file version (`vN`) in the Files header breadcrumb and tree items.
2. Remove the **Save version** button.
3. Always save a new version automatically whenever **Save file** is clicked.
4. Show the file editor (`#markdown-form`) only when a file is open (clean empty state otherwise).
5. Add a right-click context menu on folders offering **New file** and **New folder** pre-targeted to that folder.
6. Also return `"workspace"` (instance ID) from `GET /api/files` so `Local · main` displays instead of `Local · undefined`.

## Plan
1. Update `src/commune_http.jbo` route `48` (`GET /api/files`) to include `"workspace":"<node_id>"` and return `revision` / `version` on file entries & reads.
2. Update `packages/commune/http_native.jbo` (`handle_files_post` / `handle_files_get_path`):
   - Track per-file revision numbers in `<workspace>/data/file_versions.json` so each save increments `revision` (`v1`, `v2`, `v3`, …) and writes a version snapshot under `markdown/versions/<slug>-v<N>.md`!
3. Update `web/index.html`:
   - Remove the **Save version** button (`<button type="submit">Save version</button>`).
   - Add `#files-empty-state` shown when no file is open, and hide `#markdown-form` initially.
   - Add `#files-context-menu` with **New file** and **New folder** actions + CSS.
4. Update `web/commune_ui.js`:
   - Display `vN` badge on open file header and file tree entries.
   - Make `saveCurrentMarkdown()` always create a new version automatically (and never require a separate "Save version" click).
   - Show `#markdown-form` only when a file is open (`markdownSelection != null`); show `#files-empty-state` otherwise (do NOT auto-open nonexistent `SOUL.md` on load).
   - Bind `contextmenu` on every folder row in `markdownFolder(...)` to open `#files-context-menu` at cursor with **New file** / **New folder** pre-selected to that folder.
5. Verify JS syntax, `./build.sh`, and live version bumping (`v1` → `v2` → `v3`) on an isolated instance.
6. Commit and push to `origin/jbo` and `origin/main`.
