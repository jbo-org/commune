# Commune Project Rules

## 1. Repository & Compiler Boundaries
- **`../compiler` is strictly READ ONLY**: Never modify files, stdlib packages, or snapshots in `../compiler`, and never submit compiler patches from this repo. Document genuine compiler blockers and implement temporary application adapters inside `commune`.
- **Use latest `jbocc`**: Execute JBO code with `../compiler/build/jbocc --run` (direct evaluation is required for `libffi` daemon/network code).
- **Git & Versioning**: Do not commit or push unless explicitly instructed. When bumping versions, update both `VERSION` and `jbo.package.json` in lockstep.

## 2. Configuration, Naming & Completion Standards
- **JSON-only configuration**: All configuration uses JSON (`commune.json`). Never introduce Lua (`config.lua`) or executable code as configuration.
- **Commune naming**: Use `Commune` / `Commune WebUI` / `communed` everywhere; never reintroduce inherited `ss` or `~/.ss` labels.
- **Vertical completion**: Struct declarations, readiness predicates, route IDs, or isolated test variables do not count as completed features. Features must be wired into the running `communed` daemon, persist state across restarts without overwriting existing user config, return explicit structured errors (`400`/`403`/`409`/`501`) rather than fabricated `200` responses, and be covered by executable boundary tests.
- **No misleading placeholders**: Do not create empty placeholder `rag.sqlite` files during workspace initialization; only write `rag.sqlite` on explicit SQLite export/import while `data/rag_store.json` serves as the runtime store.

## 3. Security, Credentials & Peer Transport
- **Host-only inference credentials**: Read provider keys strictly on the host (`DEEPINFRA_API_KEY` or `~/.keys/deepinfra/commune-01.txt`). Never expose API keys to the browser, logs, responses, or test fixtures. Every WebUI inference path (send, continue, next, rerun, resend, title generation) must call `communed` (`/api/session`), never external provider URLs directly from the browser.
- **Workspace-private IPC**: `communed` HTTP request/response bridge files must stay inside each instance's `077`-umask `data/` directory (`data/http-request.bin`, `data/http-response.bin`), never shared `/tmp` filenames.
- **Admin vs. Peer separation**:
  - Loopback admin API trusts loopback `Host` (`127.0.0.1` / `localhost`) and same-origin requests by default so the local WebUI opens without placeholder token prompts; honor `COMMUNE_ADMIN_TOKEN` when set.
  - `/api/peer` requires a dedicated `COMMUNE_PEER_TOKEN` (distinct from `COMMUNE_ADMIN_TOKEN`), requires HTTPS for non-loopback endpoints (rejecting redirects and ignoring ambient HTTP proxies), validates remote `node_id` identity before linking and chatting, and disables tool execution on peer-routed chat.

## 4. WebUI & Inference Guardrails
- **Syntax check every JS edit**: Always run `node -c web/app.js` and `node -c web/commune_ui.js` immediately after editing frontend JavaScript.
- **Never hold detached message-array references**: Do not cache `const msgs = state.session.history.messages` across `saveState()` or `await` boundaries; re-read `state.session.history.messages` when applying async results and ensure the DOM re-renders. Diagnosing stuck UI placeholders (`"Writing next message..."`) must inspect state/DOM wiring before blaming browser cache.
- **Send-only bubble animation**: Apply `.commune-just-sent` only to messages created by hitting **Send** and clear the flag immediately upon render so edits, deletions, and re-renders never flash animations.
- **Single-call config sync with optimistic invalidation**: Hydrate Settings in one `/api/config` call and invalidate/reload on save if the server's current `commune.json` differs from the client's initial baseline.
- **History normalization & proactive non-empty replies**:
  - Never inject visible meta-prompts (`"Write the next message..."`) into stored chat history.
  - Before calling OpenAI-compatible chat templates, coalesce consecutive same-role turns (from mid-message deletions), anchor assistant-first slices (from first-message deletions), and extract both `<think>...</think>` and un-opened `...</think>` prefixes into reasoning.
  - If a provider call returns empty or bare `"done"` without content, retry once with an explicit in-character directive to proactively suggest a next step, check pending tasks, or follow up on unanswered inquiries rather than returning blank.
