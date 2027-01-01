# Enforce escaping of closing `}}`, fix empty `content/wiki/*.json` in Files, add Files reload & auto-reload

**Status:** COMPLETE
**Priority:** HIGH

## Objective
1. **Strict closing `}}` escaping**: Treat any unescaped stray `}}` (without a matching unescaped `{{`) as an error in the Wiki editor highlighting and diagnostics — matching `{{` for full consistency. Update starter template to use `\{{key\}}` / `\{{nested.key\}}`.
2. **Non-empty `content/wiki/<slug>.json` in Files**: Ensure opening a wiki entry in `#files` always displays its full JSON content (backfill from `wiki/pages/<slug>.json` if `content/wiki/<slug>.json` is empty or missing).
3. **Reload button + auto-reload on Workspace files**: Add a working **↻** reload button in the **Workspace files** header and auto-reload both the tree and any unmodified open file.

## Acceptance Criteria
- Unescaped stray `}}` is highlighted red and counted as an error in `#wiki-var-diagnostics`.
- Escaped `\}}` is rendered as a neutral escaped chip and unescapes to literal `}}` in HTML & Markdown.
- `GET /api/files?path=content/wiki/<slug>.json` returns the non-empty JSON content (including auto-fallback/sync from `wiki/pages/<slug>.json`).
- **Workspace files** header has a working reload button and auto-reloads tree + clean open file.
