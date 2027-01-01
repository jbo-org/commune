# Files: auto-type detection, JSON auto-format checkbox, and JSON auto-error-check checkbox

**Status:** COMPLETE
**Priority:** MEDIUM

## Objective
1. Auto-detect file language/type from both filename extension and content (e.g. JSON, Markdown, Bash, Python, JavaScript, YAML, HTML).
2. Add an **Auto-format JSON** checkbox (persisted in `localStorage`) that pretty-prints valid JSON with 2-space indentation when opening, blurring, or saving.
3. Add an **Auto-error-check JSON** checkbox (persisted in `localStorage`) that shows live `✓ Valid JSON` or `✕ JSON error: ...` diagnostics as you type.
4. Bonus UI polish: keep the **Workspace files** header icons on one clean row (`flex-wrap: nowrap`).

## Changes
- `web/index.html`: add `#files-json-toolbar` (auto-format + auto-error-check checkboxes + live `#files-json-error` badge) inside `#markdown-form`, and tidy `.files-tree-header` CSS.
- `web/commune_ui.js`: implement `detectFileLanguage(path, content)`, `updateJsonDiagnostics()`, and `maybeAutoFormatJson()` wired to file open, input, blur, and save.
