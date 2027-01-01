# W-20: Migrate `view-agents` (`Agents`) to WASM JBO

**Status:** IN_PROGRESS
**Priority:** MEDIUM
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-10, W-11, W-14

## Goal
Rewrite the Agents view in client-side WASM JBO.

## Work
- Saved setups list, save/activate (`POST /api/agent-setups`).
- Permission rule editor (`glob` + `!` deny rules, `scratchpad.<key>.<verb>`).
- Shared scratchpad viewer/editor (`POST /api/scratchpad`).

## Acceptance Criteria
- Permission evaluation matches `.ccore .eval_perm_list` and `.ccore .eval_scratchpad_perm`.
