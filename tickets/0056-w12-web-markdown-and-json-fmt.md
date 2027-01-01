# W-12: Safe Escaping, Markdown Renderer & JSON Formatter/Validator

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-05

## Goal
Implement `packages/web/render.jbo` and `packages/web/json_fmt.jbo` for safe HTML escaping, Markdown rendering, JSON pretty-printing/validation, and file-type detection.

## Work
- Render headings, lists, code blocks, tables, links, quotes, and horizontal rules safely.
- Implement JSON pretty-print (`2` spaces), syntax error line/column reporting, and extension + content-sniffing file-type detection.

## Acceptance Criteria
- Passes XSS escaping tests and matches `detectFileType()` / auto-format behavior.
