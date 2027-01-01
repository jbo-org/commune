# Port `/api/files` CRUD (create folder/file, read, write, save version) and fix `current_paths.soul` crash

**Status:** COMPLETE
**Priority:** HIGH

## Objective
Fix two issues visible on the `#files` tab:
1. `POST /api/files` returning `501 Not Implemented` when clicking **Create** in the **New folder** modal (and for creating/saving files).
2. `Cannot read properties of undefined (reading 'soul')` because `GET /api/files` omits `current_paths` and `web/commune_ui.js` reads `markdownLibrary.current_paths.soul` unguarded.

## Plan
1. Update `GET /api/files` (route `48` in `src/commune_http.jbo`):
   - Include `current_paths` (`soul`, `instructions`, `persona`, `system_prompt`).
   - Support `?path=<relpath>` to read a workspace-contained file safely (rejecting `..`, leading `/`, and control chars).
2. Guard `markdownLibrary.current_paths?.soul` in `web/commune_ui.js:1921`.
3. Implement `.cnative .handle_files_post` in `packages/commune/http_native.jbo` for route `43` (`POST /api/files`):
   - Strict relative path safety check (rejects `..`, leading `/`, `\`, control chars, and `seed_agent` shared writes).
   - `create_folder`: creates directory inside workspace, returns `{ok, path, kind: "dir"}`.
   - `create_file`: creates file (and parent dir), returns `{ok, path, kind: "file", content}`.
   - `write_file` / `write` / `write_current`: writes file content inside workspace, returns `{ok, path, revision}`.
   - `save`: stores version under `markdown/versions/<kind>-<name>.md`, returns `{ok, version}`.
4. Verify live on local `demo`: `GET /api/files`, `create_folder`, `create_file`, `write_file`, `GET /api/files?path=...`, `save`, and path traversal rejection (`400`).
5. Commit and push to `origin/jbo` and `origin/main`.
