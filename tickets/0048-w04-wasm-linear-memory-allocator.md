# W-04: WASM Linear Memory, Heap Allocator & String/Buffer Primitives

**Status:** COMPLETE
**Priority:** HIGH
**Epic:** [0044-wasm-jbo-frontend-epic.md](0044-wasm-jbo-frontend-epic.md)
**Depends on:** W-02

## Goal
Provide `ffi_alloc`, `ffi_free`, `memcpy`, `memset`, `strlen`, `memory.grow`, and safe bounded string/buffer helpers in WASM linear memory (replacing libc calls unavailable in browsers).

## Work
- Implement a freelist/bump+coalescing allocator compiled for WASM.
- Guard all buffer writes against out-of-bounds access with explicit error codes.
- Provide pure-JBO UTF-8 and unsigned/int formatting helpers replacing `snprintf`.

## Acceptance Criteria
- Zero memory leaks across 10,000 alloc/free cycles.
- Out-of-bounds guards return explicit error codes instead of silently corrupting memory.
