---
name: commune-dev
description: >-
  Architecture reference, build/run commands, multi-node topology workflows, and verification
  procedures for Commune (`commune` / `communed`). Use when modifying JBO daemon sources,
  Python backend handlers, workspace files, peer/address routing, or WebUI views, or when
  running unit and end-to-end tests.
---

# Commune Development & Verification Workflow

## 1. Architecture Map
- **JBO Daemon (`communed.sources`)**: Concatenates `packages/` networking/FFI modules, all 16 `packages/commune/*.jbo` domain modules, `packages/commune/sys.jbo`, `src/communed.jbo` (binds `127.0.0.1:${COMMUNE_PORT:-8787}`), and `src/commune_http.jbo` (serves `/health`, `/`, `/app.js`, drains full `Content-Length` bodies into `$COMMUNE_INSTANCE_DIR/data/http-request.bin`, invokes `python3 -B src/api_handler.py --http`, streams `data/http-response.bin`, and unlinks it).
- **Backend Modules (`src/`)**:
  - `api_handler.py` — HTTP router, auth/loopback checks, `/api/session` multi-turn tool loop, `/api/node` & `/api/peer`, `/api/inbox`.
  - `commune_core.py` — `abspath` permission evaluation (`!` explicit deny override), SHA-256 argument-bound approval broker & audit log, scratchpad revisions (`409` conflict detection), Markdown ticket parser (`tickets/*.md`), 64-dim hash-projection embeddings & hybrid RRF RAG search.
  - `commune_peer.py` — Peer endpoint normalization (`http://127.0.0.1:<port>` or `https://<host>`), no-redirect/no-proxy opener, live `node_id` verification.
  - `commune_address.py` — `agent@supervisor@node,` hierarchical directory resolution and `user,` / `user@<chat-id>,` upstream user addressing.
  - `commune_library.py` — Reusable `/api/agent-setups`, active role docs in `markdown/current/` (`SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `SYSTEM_PROMPT.md`), versioned docs in `markdown/saved/`, hierarchy-root `shared/` files with revision checks, and automatic RAG indexing (`workspace:files`, `workspace:shared`).
- **WebUI (`web/`)**: `index.html`, `app.js`, `commune_ui.js` providing 7 views: **Chat**, **Tickets**, **Network** (`#view-hierarchy`), **Knowledge**, **Agents**, **Files**, and **Settings**.

## 2. CLI & Local Multi-Node Commands
```bash
# Start an agentless root relay/coordinator on 127.0.0.1:8787
./bin/commune --new root --parent self --no-agent

# Start a child node (auto-assigns next free port and registers via /connect)
./bin/commune --new worker-1 --parent 127.0.0.1:8787

# Lifecycle operations
./bin/commune list
./bin/commune status root
./bin/commune restart root
./bin/commune stop worker-1
```
> Note: `bin/commune start|restart` re-concatenates `communed.sources` into `$COMMUNE_INSTANCE_DIR/communed.jbo`. Restart running instances after editing `.jbo` files; Python handler and `web/commune_ui.js` changes take effect on the next HTTP request.

## 3. Mandatory Verification Checklist
Run all three checks before declaring work complete:

1. **Frontend JS syntax check**:
   ```bash
   node -c web/app.js && node -c web/commune_ui.js
   ```
2. **All 15 JBO unit test suites**:
   ```bash
   for f in tests/commune/*.jbo; do
     cat $(cat commune.sources) "$f" > /tmp/run_test.jbo
     ../compiler/build/jbocc --run /tmp/run_test.jbo
   done
   ```
3. **Isolated multi-daemon E2E integration suite** (uses a temporary `COMMUNE_INSTANCES_DIR` and ports `18787`–`18789` so existing `~/.commune/instances` daemons on `8787` are untouched):
   ```bash
   ./tests/e2e_test.sh
   ```
