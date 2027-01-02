# Remove Python runtime dependency entirely

**Status:** IN_PROGRESS
**Priority:** HIGH

## Objective
Eliminate all runtime `python3` invocations from `bin/commune` and `src/commune_http.jbo`, replacing the remaining 5,246 lines in `src/*.py` with native JBO compiled into `communed.bin` (`--ffi-shared`).

## Baseline Audit (`v0.0.8`+)
- `bin/commune`: **100% Python-free** (`grep -rn python3 bin/` returns empty). Uses `jq` + bash + `flock` + `curl --noproxy '*' --max-redirs 0` for all instance lifecycle and root/child agent-definition publishing.
- `packages/commune/address.jbo`: `.caddr .is_valid_node_id`, `.agent_handle`, `.address_prefix`, `.user_prefix`, `.valid_route`, `.count_handles`, `.resolve_address_owner` (`src/commune_address.py` fully covered in pure JBO).
- `packages/commune/http_client.jbo` + `peer.jbo`: `.cpeer .normalize_endpoint`, `.is_loopback_http`, `.is_https`, `.chttpc .get_auth_to_buf`, `.chttpc .request_node` (HTTPS-only non-loopback, dedicated non-empty `COMMUNE_PEER_TOKEN` distinct from `COMMUNE_ADMIN_TOKEN`, no redirects/proxies, `"ok": true` check).
- `src/commune_http.jbo:4277`: **single** remaining runtime `python3` call (`system("python3 -B ... src/api_handler.py --http")`).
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

## Current Audit (verified)
- `bin/commune`, `src/`, and `packages/`: **100% Python-free** (zero runtime `python3` invocations; `src/*.py` has been removed).
- `packages/commune/http_native.jbo` and `packages/commune/fs_io.jbo` still have a few stale doc comments mentioning `api_handler.py`.
- **Step 5 fixed**: Added deterministic `mock://` handling and `memory.json` turn persistence (`.append_session_turn`) to pure-JBO `.handle_session_chat` (`POST /api/session`).
- **Step 6 fixed**: Added pure-JBO `.handle_scratchpad_propose` (`POST /api/tools/exec`) and `.handle_approvals_decide` (`POST /api/approvals/decide`) backed by `data/approvals.json`, with fail-closed `403` replay/pending/rejected protection.
- **Step 7 fixed**: Initialized default `{"revision":1,"history":[],"proposals":[]}` when `data/scratchpad_meta.json` is absent in `POST /api/scratchpad` (`action: "update"`).
- **Step 8 partial**: Added `.cnative .filter_hierarchy_members` to `GET /api/hierarchy` (`src/commune_http.jbo` route `17`) to strip legacy entries missing `endpoint` or pointing at self's port; `e2e-child` now starts cleanly.
- **Remaining blocker for closing this ticket**: `./tests/e2e_test.sh` stops later in step 8 (child `GET /api/scratchpad?scope=ancestors` or root `POST /api/message` to child).

## Acceptance Criteria
- `grep -rn 'python3' bin/ src/commune_http.jbo` returns empty. (**DONE**)
- `./tests/e2e_test.sh` passes **`E2E_TEST_PASS`** with native `communed.bin`. (**BLOCKED in step 8: ancestor scratchpad / inter-instance message**)
- Host-only credentials remain strictly on the host and are never exposed. (**DONE**)
