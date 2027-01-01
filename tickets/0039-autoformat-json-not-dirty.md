# Do not treat auto-format JSON on file open as unsaved user edits

**Status:** COMPLETE
**Priority:** HIGH

## Problem
Opening a minified JSON file with **Auto-format JSON** enabled pretty-prints the editor contents, which makes the editor look dirty (`markdownDirty` / `"Discard the unsaved edits in this Markdown editor?"`) even though the user has not made any edits.

## Fix
1. When loading/opening a file (and when auto-format runs as part of opening a file or toggling **Auto-format JSON** while the editor is clean), update the baseline content (`markdownBaseline`) to the formatted value so auto-formatting alone never marks the editor dirty.
2. Ensure `markdownDirty` only flips to `true` on actual user input (`input` event) when the value differs from the baseline.
3. Also update the discard confirmation copy from `"Markdown editor"` to `"file editor"`.
4. Ensure a visible save button / status reflects real user edits when `markdownDirty` is `true`.

## Acceptance Criteria
- Opening a minified `.json` file with **Auto-format JSON** checked formats it to pretty JSON, does **not** mark it dirty, and switching away shows **no** discard prompt.
- Actually typing in the editor sets dirty state and shows the save button / discard prompt on switch.
- `node -c web/app.js && node -c web/commune_ui.js` passes.
