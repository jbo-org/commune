# W-03: WASM Control Flow & Loops

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-02

## Goal
Lower `ganai` (`if`/`else`), `cabna` (`while`/loop), `break`/`continue`, short-circuit `&&`/`||`, and integer/float comparisons to structured WebAssembly `block`/`loop`/`br`/`br_if`.

## Work
- Implement structured control-flow lowering with proper block depth tracking.
- Handle nested loops and early `xruti` returns cleanly.

## Acceptance Criteria
- All existing JBO compiler regression tests pass under `--target wasm`.
