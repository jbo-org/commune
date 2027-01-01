# Always provide a root `content/` folder inside each instance (disk + Files UI)

**Status:** COMPLETE
**Priority:** HIGH

## Objective
Ensure every Commune instance always has a root `content/` folder both on disk and in the **Files** WebUI tree and **New folder / New file** modal dropdown.

## Root Cause
1. `GET /api/files` (route `48`) returned flat `{name, folder}` entries without a `path` property and did not ensure `<instance>/content/` existed.
2. `openFileCreate` in `web/commune_ui.js` filtered folders by `typeof entry.path === "string"`, resulting in an empty dropdown (`parent = ""`), which sent `path = "/aaa"` → `400 Bad Request: Invalid relative path`.

## Plan
1. Ensure `<workspace_path>/content` is created automatically on:
   - `bin/commune` daemon startup (`mkdir -p "$dir/content"`)
   - `GET /api/files` (route `48` in `src/commune_http.jbo`)
2. Update `GET /api/files` to return recursive workspace entries under `content/` (and top-level `content` folder itself) with **both** `name`, `path`, `folder`, and `plain: true` properties!
3. Update `web/commune_ui.js`:
   - Default `openFileCreate` picker to `"content"` (always including `"content"` even if entries list is still empty).
   - Guard `createWorkspaceEntry` so empty `parent` defaults to `"content"` instead of producing `"/<name>"`.
   - Ensure `content` is opened by default in `markdownOpenFolders`.
4. Verify live on isolated instance `:18792`: `<instance>/content` auto-created, `GET /api/files` lists `content` with `path: "content"`, creating folder `content/aaa` and file `content/aaa/note.md` both succeed and show up in `GET /api/files`!
5. Commit and push to `origin/jbo` and `origin/main`.
