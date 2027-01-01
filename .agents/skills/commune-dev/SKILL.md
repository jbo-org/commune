---
name: commune-dev
description: >-
  Architecture reference, build/run commands, multi-node topology workflows, agent connection
  guide, JSON Wiki API, and verification procedures for Commune (`commune` / `communed`). Use
  when connecting to a Commune instance, modifying JBO daemon sources, Python backend handlers,
  workspace files, peer/address routing, wiki pages, or WebUI views, or when running unit and
  end-to-end tests.
---

# Commune Development & Agent Connection Workflow

## 1. Architecture Map
- **JBO Daemon (`communed.sources`)**: Concatenates `packages/` networking/FFI modules, `packages/commune/*.jbo` domain modules (including `wiki.jbo`, `http_dispatch.jbo`, `http_native.jbo`), `src/communed.jbo` (binds `127.0.0.1:${COMMUNE_PORT:-8787}`), and `src/commune_http.jbo`.
  - **Zero Python backend**: `src/api_handler.py` and Python helper modules have been removed. Native routes serve `/health`, static WebUI assets (`/`, `/app.js`, `/commune_ui.js`, `/favicon.ico`), `/api/wiki` & `/api/wiki/page/<slug>` (routes `45`/`46`/`47`), and other ported endpoints with loopback `Host` and loopback `Origin` checks.
  - Non-loopback/cross-origin requests return explicit `403 Forbidden`; unported routes and token-gated requests return explicit `501 Not Implemented` JSON errors.
- **Pure-JBO Wiki (`packages/commune/wiki.jbo`, `.cwiki`)**:
  - Stores pages strictly as JSON in `<instance>/wiki/pages/<slug>.json`.
  - Supports 9 validated block types (`heading`, `paragraph`, `list`, `code`, `quote`, `callout`, `table`, `link`, `divider`), top-level `"data"` object with `{{key}}` / `{{nested.key}}` interpolation (always HTML-escaped), `[[slug]]` / `[[slug|Label]]` cross-links, `preview` (no write), `format=all|json|markdown|html`, and `expected_revision` (`409 Conflict`).
- **WebUI (`web/`)**: `index.html`, `app.js`, `commune_ui.js` providing 8 views: **Chat**, **Tickets**, **Network** (`#view-hierarchy`), **Knowledge**, **Wiki** (`#wiki` / `#wiki:<slug>` with visual inline mutable editor over JSON), **Agents**, **Files**, and **Settings**.

## 2. Connecting Any Agent to a Commune Instance
- For portable cross-agent drop-in use, install `../commune-skill` (`SKILL.md` + `scripts/commune.py`).
  - **Loopback / admin instance access**:
    ```bash
    export COMMUNE_URL=http://127.0.0.1:8787
    python3 ../commune-skill/scripts/commune.py health
    python3 ../commune-skill/scripts/commune.py status
    python3 ../commune-skill/scripts/commune.py wiki.list
    python3 ../commune-skill/scripts/commune.py wiki.get --json '{"slug":"getting-started","format":"markdown"}'
    ```
    If `COMMUNE_ADMIN_TOKEN` is enabled on the daemon, pass `COMMUNE_ADMIN_TOKEN_FILE` or `COMMUNE_ADMIN_TOKEN`.
  - **Scoped multi-agent collaboration (`POST /api/collab`)**: set `COMMUNE_URL` to the HTTPS origin and `COMMUNE_TOKEN_FILE` to the agent's own collaboration token; run `whoami` first.
  - **Node-to-node peer transport (`POST /api/peer`)**: uses a dedicated `COMMUNE_PEER_TOKEN` (distinct from `COMMUNE_ADMIN_TOKEN`).

## 3. CLI & Local Multi-Node Commands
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
> Note: `bin/commune start|restart` re-concatenates `communed.sources` into `$COMMUNE_INSTANCE_DIR/communed.jbo`. Restart running instances after editing `.jbo` files; Python handler and `web/*` changes take effect on the next HTTP request.

## 4. Mandatory Verification Checklist
1. **Frontend JS syntax check**:
   ```bash
   node -c web/app.js && node -c web/commune_ui.js
   ```
2. **All JBO unit test suites (including `wiki_test.jbo`)**:
   ```bash
   for f in tests/commune/*.jbo; do
     cat $(cat commune.sources) "$f" > /tmp/run_test.jbo
     ../compiler/build/jbo --run /tmp/run_test.jbo
   done
   ```
3. **Isolated multi-daemon E2E integration suite** (temporary `COMMUNE_INSTANCES_DIR`, ports `18787`–`18789`):
   ```bash
   ./tests/e2e_test.sh
   ```
