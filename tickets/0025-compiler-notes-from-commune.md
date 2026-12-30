# Compiler notes observed from Commune

**Status:** COMPLETE (verified against `../compiler` HEAD `9952894`+)
**Priority:** MEDIUM

## Context
`../compiler` is writable per updated `AGENTS.md`. All 13/13 `ctest` suites in `../compiler/build` pass.

## Findings & Fixes
1. **Binary rename (`jbocc` → `jbo`)**:
   - `../compiler/build/jbo` is the current binary.
   - `commune`'s `bin/commune` prefers `jbo` and falls back to `jbocc`.
   - Updated `README.md` and `.agents/skills/commune-dev/SKILL.md` to use `../compiler/build/jbo`.
2. **Loop-body limit error message**:
   - `MAX_WHILE_BODY` was already raised to `4096` in `../compiler/src/main.c` (`commit 96868f9`), but lines 399 and 452 still returned the stale string `"loop body exceeds 256 statements"`.
   - Fixed both error strings to `"loop body exceeds 4096 statements"`, rebuilt `../compiler/build/jbo`, and verified `ctest` passes 13/13.
3. **Note on `sqlite` / `json` stdlib migration**:
   - `commune` uses `packages/commune/sqlite_io.jbo` (`libsqlite3.so.0` FFI with parameterized prepared statements) and `packages/commune/json_io.jbo`.
   - Once `../compiler`'s uncommitted `stdlib/sqlite/` and `stdlib/json/*` land, `commune` can evaluate migrating from its local adapters.
