# Pure-JBO remaining route migration & DeepInfra wiring

**Status:** COMPLETE
**Priority:** HIGH

## Objective

Complete the migration of the remaining Python-fallback routes in `src/api_handler.py` into pure JBO (`packages/commune/http_dispatch.jbo`, `packages/commune/http_native.jbo`, `src/commune_http.jbo`) and wire `packages/commune/deepinfra_jbo.jbo` into the native `/api/session` handler.

## Current Baseline (verified)
- `packages/commune/http_dispatch.jbo` classifies **all 33/33 `/api/*` paths** (routes `1..44`):
  - Route `40`: `GET /api/rag/export` complete in pure JBO (`sqlite` and `json`, `embedded` and `raw`).
  - Route `41`: `POST /api/peer` fail-closed pure-JBO auth gate (constant-time `COMMUNE_PEER_TOKEN` check, rejects missing/empty/reused-admin/mismatched tokens with `401`, hands authorized peer requests to `api_handler.py`).
  - Route `42`: `POST /api/agent-setups` fail-closed pure-JBO validation gate (`400`/`404` fast-path; valid writes fall through to `api_handler.py` for shared-doc sync and RAG indexing).
  - Route `43`: `POST /api/files` fail-closed pure-JBO validation gate (rejects `scope: "shared"` + `action: "seed_agent"` with `400`; other operations preserve `prefetched_buf` and fall through to `api_handler.py`).
  - Route `44`: `POST /api/markdown` fail-closed pure-JBO validation gate (`400`/`404` fast-path for invalid `action` or missing `apply` `id`; valid writes preserve `prefetched_buf` and fall through to `api_handler.py`).
- `packages/commune/core.jbo` implements order-independent `eval_perm_list` (`!` explicit deny override).
- `packages/commune/deepinfra_jbo.jbo` implements host-only API key loading, OpenAI payload construction, response extraction, `is_bare_done_or_empty`, `find_substr`, `split_think` (`<think>...</think>` and un-opened `...</think>` extraction), `chat_completion`, and `chat_completion_clean` (single proactive non-empty retry without mutating stored history).
- `packages/commune/sqlite_io.jbo` provides `libsqlite3.so.0` open/exec/close/schema + parameterized prepared statements (`insert_collection`, `insert_document`, `insert_chunk`).
- `bin/commune` defaults to `COMMUNE_MODE=native` (`--ffi-shared` compiling all 8,427 lines of `communed.jbo` to `$dir/communed.bin`, with automatic fallback to `--run --no-loop-limit`).
- All 24/24 JBO unit tests pass under both `--run` and `--vm`; `./tests/e2e_test.sh` passes under native compiled `communed.bin` (`E2E_TEST_PASS` in ~49s).

## Remaining (3 items left)
1. `GET /api/files` / `POST /api/files` (including `shared` scope and `live=1` with revision checks).
2. `POST /api/agent-setups` (create/activate reusable agent setups; `GET` is already route `14`).
3. Full pure-JBO `POST /api/peer` body handler + wire `packages/commune/deepinfra_jbo.jbo` into `POST /api/session` with history normalization (coalesce consecutive same-role turns, anchor assistant-first slices, `<think>` / un-opened `</think>` extraction) and single non-empty retry.

## Acceptance Criteria
- Every migrated route returns parity JSON status/body and passes `./tests/e2e_test.sh`.
- Unit tests cover boundary inputs (escaping, quotes, missing keys, deny overrides).
- Host-only credentials are never exposed in responses, logs, or test fixtures.
