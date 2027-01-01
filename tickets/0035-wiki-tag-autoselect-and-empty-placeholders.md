# Wiki editor: auto-select tag text on focus + placeholders for empty titles/subtitles/tags/blocks

**Status:** COMPLETE
**Priority:** MEDIUM

## Objective
1. When editing a wiki tag pill, automatically select all text on focus so typing/pasting replaces it immediately. Clicking **+ tag** adds an empty tag with placeholder `"tag"` and focuses it.
2. Show subtle placeholder text in empty page title, subtitle/summary, tags, headings, paragraphs, quotes, callouts, and list items so their position is always visible.

## Changes
- `web/index.html`: add CSS `[contenteditable="true"][data-placeholder]:empty::before` rule and `min-width` on empty tag/title/summary fields.
- `web/commune_ui.js`: select all text on focus for tag pills, push `""` + focus on **+ tag**, and set `data-placeholder` on title, summary, tags, and text blocks.
