# Remove Python runtime dependency entirely

**Status:** IN_PROGRESS
**Priority:** HIGH

## Objective
Eliminate all runtime `python3` invocations from `bin/commune` and `src/commune_http.jbo`, replacing the remaining 5,246 lines in `src/*.py` with native JBO compiled into `communed.bin` (`--ffi-shared`).

## Baseline Audit (`v0.0.8`+)
- `bin/commune`: 4 of 5 `python3` helpers replaced with `jq` + bash (`next_available_port`, `find_root_endpoint`, `get_instance_port`, `register_with_local_parent`), and `publish_agent_definition` now handles root and agentless nodes directly with `jq` + `flock` (falling back to Python only for linked child peer-relay publishing).
- `packages/commune/address.jbo`: added `.caddr .valid_route` (enforces `< 8` valid node IDs in JSON route arrays).
- `src/commune_http.jbo:4277`: single remaining `system("python3 -B ... src/api_handler.py --http")` fallback for routes/operations not yet handled natively.
- `packages/commune/http_dispatch.jbo`: classifies **33/33** `/api/*` paths (`routes 1..44`).
- `src/*.py` line counts:
  - `src/api_handler.py`: 3,827
  - `src/commune_core.py`: 801
  - `src/commune_library.py`: 461
  - `src/commune_peer.py`: 90
  - `src/commune_address.py`: 67

## Phased Migration Plan
1. **Phase 1 — CLI & startup (done except `--publish-agent-definition`)**:
   - Port `--publish-agent-definition` to pure JBO (or run as an internal startup call inside `communed.bin`).
2. **Phase 2 — Core domain & read/write endpoints (`commune_core.py` + `commune_library.py`)**:
   - Replace fallthrough paths for `/api/config`, `/api/status`, `/api/node`, `/api/hierarchy`, `/api/scratchpad`, `/api/approvals`, `/api/audit`, `/api/journal`, `/api/permissions*`, `/api/tickets`, `/api/rag*` (JSON + SQLite using `.csqlite` prepared statements), `/api/agent-setups`, `/api/files`, `/api/markdown`.
   - Port workspace directory walking (`opendir`/`readdir` FFI) and revision checks.
3. **Phase 3 — Peer transport & addressing (`commune_peer.py` + `commune_address.py`)**:
   - Port HTTPS-only non-loopback check, no-redirect/no-proxy `libcurl` transport, `node_id` verification, `agent@supervisor@node,` resolution, and `user@<chat-id>,` upstream routing.
   - Keep tools disabled on peer-routed chat and enforce dedicated `COMMUNE_PEER_TOKEN`.
4. **Phase 4 — Session inference & multi-turn tool loop (`api_handler.py`)**:
   - Wire `packages/commune/deepinfra_jbo.jbo` (`.chat_completion_clean`, `.split_think`, `.is_bare_done_or_empty`) into `POST /api/session`.
   - Port history normalization (coalesce consecutive same-role turns, anchor assistant-first slices), inline JSON tool-call extraction, approval-gated execution, and ticket execution runner.
5. **Phase 5 — Cutover**:
   - Remove `system("python3 ...")` from `src/commune_http.jbo`.
   - Remove `src/*.py` runtime modules (keeping Python only in external test scripts if desired).
   - Verify `./tests/e2e_test.sh` passes with `python3` absent from `PATH` for `communed.bin`.

## Acceptance Criteria
- `grep -rn 'python3' bin/ src/commune_http.jbo` returns empty.
- `./tests/e2e_test.sh` passes **`E2E_TEST_PASS`** with native `communed.bin`.
- Host-only credentials remain strictly on the host and are never exposed.
