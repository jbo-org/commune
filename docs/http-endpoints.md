# Commune HTTP API & WebUI Endpoint Inventory

The local administration API trusts loopback access by default. Set
`COMMUNE_ADMIN_TOKEN` to require a bearer token on administration routes.
`COMMUNE_PEER_TOKEN` authorizes only the dedicated peer endpoint and must differ
from the admin token. Expose only `/api/peer` through a remote HTTPS proxy.

All endpoints are served by `communed` (`src/communed.jbo` + `src/commune_http.jbo` + `src/api_handler.py`) on `http://127.0.0.1:<port>`.

| Method | URL | Request Format | Response Format | Auth | Associated Backend Operation | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | None | `{"status":200}` | Public (loopback) | Direct JBO process health probe | **IMPLEMENTED** |
| `GET` | `/`, `/app.js`, `/commune_ui.js`, `/favicon.ico` | Query optional (`?token=...`) | `text/html`, `application/javascript`, `image/svg+xml` | Public (loopback) | Serve Commune WebUI static assets | **IMPLEMENTED** |
| `GET` | `/api/status` | `?session_id=...` | `{ok, version, instance, port, parent, coordinator, agent, model, provider_ready, usable, ...}` | Local admin | Instance, agent, hierarchy, and readiness summary | **IMPLEMENTED** |
| `GET` / `POST` | `/api/config` | `POST`: `{config, soul, instructions, persona, scratchpad, replace}` | `{ok, config, soul, instructions, persona, scratchpad, unsupported_fields}` | Local admin | Load/validate/persist `commune.json` and Markdown role docs | **IMPLEMENTED** |
| `GET` / `POST` | `/api/agent-setups` | POST `{action: save\|activate, name?, id?}` | Saved setup summaries or selected setup ID | Local admin | Save and activate workspace-local agent setups with their role documents | **IMPLEMENTED** |
| `GET` / `POST` | `/api/files` (`/api/markdown` alias) | GET optional `?scope=shared&path=...`; POST file, folder, or version operation | Workspace tree, file contents, or saved version | Local admin | Browse and edit workspace text files, save revisions, and update the automatic RAG index | **IMPLEMENTED** |
| `POST` | `/api/permissions/validate`, `/api/permissions/preview` | `{permissions: [...], probes?: [...]}` | `{ok, valid, errors?, results?}` | Local admin | Validate declarative permission strings and preview effective ALLOW/DENY | **IMPLEMENTED** |
| `GET` / `PUT` | `/api/permissions` | `PUT`: `{permissions: [...]}` | `{ok, permissions}` | Local admin | Read or update `agent.permissions` | **IMPLEMENTED** |
| `GET` / `POST` | `/api/session` | `POST`: `{session_id, mode, message, messages, recipients?, collective?}` | `{ok, session_id, reply, reasoning, tool_calls, usage, messages}` | Local admin | Multi-turn chat, continuation, tool-calling loop, inter-node routing, `memory.json` persistence | **IMPLEMENTED** |
| `GET` / `POST` | `/api/tools` | `POST`: `{enabled: [...]}` | `{ok, tools}` | Local admin | List tool schemas or update enabled `agent.toolkit` | **IMPLEMENTED** |
| `POST` | `/api/tools/exec` | `{tool, args, actor?, approval_id?}` | `{ok, ...}` or `202 pending_approval` or `403` | Local admin | Permission-checked, argument-bound, replay-protected tool execution + audit log | **IMPLEMENTED** |
| `GET` / `POST` | `/api/approvals`, `/api/approvals/decide` | `POST`: `{approval_id, decision, reviewer}` | `{ok, approval, execution?}` | Local admin | List pending approvals; approve (and execute once) or reject | **IMPLEMENTED** |
| `GET` / `POST` | `/api/journal`, `/api/audit` | Optional audit note | `{ok, items}` | Local admin | Read or append persistent audit log (`data/audit.json`) | **IMPLEMENTED** |
| `GET` / `POST` | `/api/scratchpad` | `POST`: `{action: update\|propose\|approve\|reject, ...}` | `{ok, revision, content, history, proposals, ancestors}` | Local admin | Persistent local & ancestor scratchpads with revision conflict detection (`409`) | **IMPLEMENTED** |
| `GET` / `POST` | `/api/tickets` | `POST`: `{action: create\|update\|comment\|link_session, ...}` | `{ok, tickets}` or `{ok, ticket}` | Local admin | Authoritative Markdown Ticket Board (`tickets/*.md`), comments, progress, chat linking | **IMPLEMENTED** |
| `GET` / `DELETE` | `/api/rag` | `?doc_id=...` | `{ok, backend, collections, documents, chunks_count}` | Local admin | Inspect or clear RAG knowledge collections/documents | **IMPLEMENTED** |
| `POST` | `/api/rag/ingest`, `/api/rag/search` | `{collection, title, content}` / `{query, mode, top_k}` | `{ok, status, chunks_added}` / `{ok, results}` | Local admin | Incremental SHA-256 chunk ingestion & hybrid cosine + lexical RRF search | **IMPLEMENTED** |
| `GET` / `POST` | `/api/rag/export`, `/api/rag/import` | `format=json\|sqlite`, `mode=raw\|embedded` | `{ok, format, mode, data\|path\|counts}` | Local admin | Import and export RAG knowledge as JSON or SQLite (`rag.sqlite`), raw or embedded | **IMPLEMENTED** |
| `GET` / `POST` / `DELETE` | `/api/wiki` | `GET`: optional `?q=&tag=&slug=&format=`; `POST`: `{action: create\|save\|update\|preview\|delete, page, expected_revision?}` | `{ok, pages, tags, block_types}` or `{ok, slug, page?, markdown?, html?}` | Local admin (pure JBO) | Pure-JBO JSON-composed Wiki with `data` object `{{var}}` expansion (`\{{` / `\}}` / `\\{{` escaping), horizontal `divider` blocks, Markdown & XSS-safe HTML rendering, `409` revision checks | **IMPLEMENTED** |
| `GET` / `PUT` / `DELETE` | `/api/wiki/page/<slug>` | Optional `?format=all\|json\|markdown\|html`; `PUT`: `{page, expected_revision?}` | `{ok, slug, page?, markdown?, html?}` or `{ok, deleted}` | Local admin (pure JBO) | Single-page pure-JBO Wiki CRUD and format rendering (`<instance>/wiki/pages/<slug>.json`) | **IMPLEMENTED** |
| `GET` / `POST` | `/api/hierarchy`, `/api/message`, `/api/webui/select` | `{presentation}` / `{recipient, message}` / `{instance}` | `{ok, hierarchy}` / `{ok, reply}` | Local admin | Hierarchy inspection, individual/collective presentation, inter-instance messaging, WebUI selection | **IMPLEMENTED** |
| `POST` | `/connect`, `/reconnect`, `/revoke` | `{node_id, endpoint?, change?}` | `{ok, hierarchy}` or structured error | Local admin | Link a verified child, recheck or update an existing link, or revoke it | **IMPLEMENTED** |
| `GET` / `POST` | `/api/node` | POST `{recipient, session_id, message, trace?}` | Node metadata or routed reply | Local admin | Loopback node identity and chat transport | **IMPLEMENTED** |
| `GET` / `POST` | `/api/peer` | Same as `/api/node`, with address-directory lookup, inbox relay, and shared file operations | Node metadata, reachable agents, delivery acknowledgment, or routed reply | Peer bearer token | HTTPS peer identity, addressed chat, upstream inbox transport, and hierarchy-scoped shared files | **IMPLEMENTED** |
| `GET` | `/api/inbox` | None | `{ok, messages}` | Local admin | Read new messages for `user,` and replies for `user@chat-id,` | **IMPLEMENTED** |
| `GET` | `/api/packages`, `/api/skills` | Query optional | `{ok, packages}` / `{ok, skills}` | Local admin | Report compiled JBO Commune modules from `jbo.package.json` | **IMPLEMENTED** |
| `POST` | `/api/pkg` | `{argv}` | `501 Not Implemented` structured error | Local admin | Explicit error replacing obsolete inherited FFA Lua package manager | **IMPLEMENTED (EXPLICIT 501)** |
