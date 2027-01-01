# W-01: Choose & Lock WASM Execution Strategy in `../compiler`

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** None

## Goal
Decide between (A) direct `vm_lower` → WebAssembly binary emitter in `../compiler/src/wasm.c`, or (B) compiling `jbo_vm` to `jbo_vm.wasm` (Emscripten) and bundling lowered JBO bytecode.

## Work
- Measure binary size, startup latency, debuggability, and maintenance cost against a 10k-line JBO program.
- Inspect existing `../compiler/build-wasm/`, `src/jbo_vm.c`, `src/vm_lower.c`, and `src/wasm.c`.
- Write and commit `../compiler/docs/wasm-abi.md` documenting the chosen architecture and binary format.

## Acceptance Criteria
- Single committed ADR in `../compiler/docs/wasm-abi.md`.
- `jbo build --target wasm` produces a valid `.wasm` for a multi-function program with loops and host imports.
