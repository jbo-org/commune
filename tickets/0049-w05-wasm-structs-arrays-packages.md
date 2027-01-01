# W-05: Structs, Arrays & Package/Module Linking for WASM

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-03, W-04

## Goal
Support JBO structs, arrays, cross-package calls (`.cjson`, `.cstr`, `.cwiki`, `.caddr`, etc.), and multi-file builds (`jbo build --target wasm` reading `jbo.package.json`).

## Work
- Ensure deterministic struct field layouts and array bounds under 32-bit WASM pointers.
- Support cross-package symbol resolution and dead-code elimination.

## Acceptance Criteria
- Commune's shared pure-JBO packages (`json_io.jbo`, `str_util.jbo`, `address.jbo`, `wiki.jbo`) compile cleanly to WASM.
