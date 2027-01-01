# W-02: Core WASM Codegen — Functions, Locals, Calls & Types

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-01

## Goal
Emit real WebAssembly functions supporting `i32`, `i64`, `f64`, pointers (`i32` linear-memory offsets), parameters, locals, return values, and direct/indirect calls (`call_indirect` + function table for callbacks).

## Work
- Replace the compile-time byte-dump stub in `../compiler/src/wasm.c`.
- Emit WebAssembly type, import, function, table, memory, export, code, and data sections.
- Support recursion and exported callback entrypoints.

## Acceptance Criteria
- Compile and execute recursive & multi-module JBO unit tests in both Node and a browser.
