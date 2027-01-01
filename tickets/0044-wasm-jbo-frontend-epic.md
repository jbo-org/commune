# Epic: Rewrite the ENTIRE Commune Frontend in Client-Side WebAssembly JBO

**Status:** IN_PROGRESS (26/27 Complete, 1/27 Open — W-27 legacy JS removal held pending full browser DOM parity)
**Priority:** HIGH

## Live Verified Artifacts
- `../compiler/docs/wasm-abi.md` (W-01 ADR: Strategy B `jbo_vm.c` via `emcc 3.1.69`)
- `web/jbo_vm.wasm` (40 KB) + `web/jbo_vm.wasm.sri` (`sha256-3DDBUu4ZCGnfJQYFamvyWJP7WHx+l+1WIdVZcYxIdSQ=`)
- `web/jbo_browser_host.js` (zero-`eval` browser host trampoline)
- `web/jbo_boot.js` (SRI-verified non-blocking loader wired into `web/index.html`)
- `web/commune_web.jbvm` (16 KB — all 17 `packages/web/*.jbo` modules compiled via `jbo --jbvm`, including full W-13 `wiki_reactive.jbo` & W-19 `view_wiki.jbo`)
- `web/commune.css` (extracted 987-line stylesheet with fixed A16 mobile `@media (max-width: 640px)` cascade)
- `scripts/build-wasm-frontend.sh`, `scripts/wasm-sri.sh`, `tests/wasm_runtime_test.mjs`, `tests/wasm_wiki_reactive_test.mjs`, `tests/wiki_reactive_test.mjs`

## Ground-Truth Baseline (Verified)
### Commune frontend (`web/` — `10,451` lines, `8` views, `229` `window.*` handlers)
| File | Lines | Responsibility |
| --- | ---: | --- |
| `web/index.html` | 1,790 | CSS, layout shell, modals, markup for all 8 views |
| `web/app.js` | 3,572 | State, `localStorage`, API client, auth gate, Chat, Settings, Sessions, Agent setups |
| `web/commune_ui.js` | 4,427 | Tickets, Network, Knowledge, Wiki + Row/Col modal editor, Agents, Files + Git revs |
| `web/wiki_reactive.js` | 662 | Canonical addresses, namespaces, `[expr]` targets, evaluator, dep graph, cycle guard |

Views: `view-chat`, `view-tickets`, `view-hierarchy` (Network), `view-rag` (Knowledge), `view-wiki`, `view-agents`, `view-files`, `view-settings`.

### Compiler (`../compiler` — verified)
- `src/wasm.c` (70 lines) is currently a **static byte-dump stub**: it runs `execute(0, collect)` at compile time, writes pre-evaluated text lines into linear memory, and emits a `.wasm` that only exports `run()` calling `env.write(0, length)`. It does **not** emit real functions, locals, control flow, loops, heap allocation, or JS/DOM imports.
- `build-wasm/` already contains an Emscripten build producing `libjbo_script.a`.
- `src/jbo_vm.c` + `src/vm_lower.c` provide a portable bytecode VM that can either run inside WASM as a fast bootstrap path **or** guide a direct WASM code generator.
- `stdlib/` already contains `base64`, `bytes`, `crypto`, `css`, `html`, `json`, `math`, `regex`, `serialization`, `unicode`, etc.
- `docs/browser.md` defines `text/jbo`, `jbOn*` event attributes, SRI (`integrity="sha256-*"`), no `eval`, and `jbo:error` event reporting.

### Hard Constraints (from `AGENTS.md`)
- Fix `../compiler` directly when compiler features are missing.
- Keep inference credentials strictly host-only (every inference call goes through `communed` `/api/session`).
- Zero Python; JSON-only configuration (`commune.json`).
- Keep `commune` / `Commune WebUI` naming everywhere.

---

## Phase 1: `../compiler` Real WebAssembly Backend & Runtime

### W-01: Choose & Lock WASM Execution Strategy in `../compiler`
- **Goal**: Decide between (A) direct `vm_lower` → WebAssembly binary emitter in `src/wasm.c`, or (B) compiling `jbo_vm` to `jbo_vm.wasm` (Emscripten) and bundling lowered JBO bytecode.
- **Work**: Benchmark binary size, startup latency, debuggability, and maintenance cost against a 10k-line app; document the chosen ABI in `../compiler/docs/wasm-abi.md`.
- **Acceptance**: Single committed ADR; `jbo build --target wasm` produces a valid `.wasm` for a multi-function program with loops and imports.
- **Depends on**: None.

### W-02: Core WASM Codegen — Functions, Locals, Calls & Types
- **Goal**: Emit real WebAssembly functions supporting `i32`, `i64`, `f64`, pointers (`i32` linear-memory offsets), parameters, locals, return values, and direct/indirect calls (`call_indirect` + function table for callbacks).
- **Acceptance**: Compile and execute recursive & multi-module JBO unit tests in Node and a browser.
- **Depends on**: W-01.

### W-03: WASM Control Flow & Loops
- **Goal**: Lower `ganai` (`if`/`else`), `cabna` (`while`/loop), `break`/`continue`, short-circuit `&&`/`||`, and comparisons cleanly to structured WASM `block`/`loop`/`br`/`br_if`.
- **Acceptance**: All existing JBO compiler regression tests pass under `--target wasm`.
- **Depends on**: W-02.

### W-04: WASM Linear Memory, Heap Allocator & String/Buffer Primitives
- **Goal**: Provide `ffi_alloc`, `ffi_free`, `memcpy`, `memset`, `strlen`, `memory.grow`, and safe bounded string/buffer helpers (replacing libc calls unavailable in browsers).
- **Acceptance**: Zero leaks across 10,000 alloc/free cycles; out-of-bounds guards return explicit error codes instead of silent corruption.
- **Depends on**: W-02.

### W-05: Structs, Arrays & Package/Module Linking for WASM
- **Goal**: Support JBO structs, arrays, cross-package calls (`.cjson`, `.cstr`, `.cwiki`, `.caddr`, etc.), and multi-file concatenation (`jbo build --target wasm` reading `jbo.package.json`).
- **Acceptance**: Commune's shared pure-JBO packages (`json_io.jbo`, `str_util.jbo`, `address.jbo`, `wiki.jbo`) compile cleanly to WASM.
- **Depends on**: W-03, W-04.

### W-06: Minimal Browser Host Import ABI (Thin JS Trampoline)
- **Goal**: Define the smallest possible `env.*` import table bridging WASM to browser capabilities:
  - **DOM**: `create_element`, `create_text`, `set_attr`, `remove_attr`, `set_prop`, `get_prop`, `set_text`, `set_html`, `class_toggle`, `append`, `insert_before`, `remove`, `query`, `query_all`, `get_rect`, `focus`, `scroll_into_view`, `selection_set`, `selection_get`.
  - **Events**: `listen(node_handle, event_id, cb_id)`, `unlisten`, `event_prevent_default`, `event_stop_prop`, `event_key`, `event_value`, `event_target`.
  - **Network**: `fetch_start(req_id, method, url, headers_json, body_ptr, body_len)`.
  - **Platform**: `storage_get/set/del` (`localStorage`), `location_hash_get/set`, `history_replace`, `now_ms`, `set_timeout`, `set_interval`, `clear_timer`, `raf`, `confirm`, `alert`, `console_log`, `copy_clipboard`.
- **Acceptance**: Documented ABI with handle-table lifecycle (no DOM object leaks), strictly **no `eval`**.
- **Depends on**: W-02, W-04.

### W-07: Async Callback / Promise Dispatch Bridge
- **Goal**: Support async browser operations (`fetch`, timers, `requestAnimationFrame`, `AbortController`) re-entering WASM cleanly via exported `jbo_on_fetch(req_id, status, headers_ptr, body_ptr, body_len)`, `jbo_on_event(cb_id, ev_handle)`, and `jbo_on_timer(timer_id)`.
- **Acceptance**: Concurrent `fetch` calls, cancellation/request-ID staleness guards, and error callbacks all work deterministically without blocking the UI thread.
- **Depends on**: W-06.

### W-08: WASM Tooling, Source Maps, Error Surface & SRI
- **Goal**: Add `jbo build --target wasm` producing `app.wasm` + thin loader + SHA-256 SRI hash; report runtime traps/errors via `jbo:error` custom event with JBO source locations.
- **Acceptance**: Clean dev/prod build command; strict CSP (`script-src 'self' 'wasm-unsafe-eval'`) compatible; no `unsafe-eval`.
- **Depends on**: W-05, W-07.

---

## Phase 2: Shared Client-Side JBO Core Libraries (`packages/web/`)

### W-09: DOM Handle & Event Runtime (`packages/web/dom.jbo`, `packages/web/events.jbo`)
- **Goal**: Ergonomic JBO wrappers around the host ABI with typed element handles, safe attribute/class/text builders, delegated events, and cleanup helpers.
- **Acceptance**: Mount/update/unmount cycle leaks zero handles.
- **Depends on**: W-06, W-07.

### W-10: API Client & Auth Gate (`packages/web/api.jbo`)
- **Goal**: Same-origin `fetch` wrapper for all `/api/*` endpoints, `COMMUNE_ADMIN_TOKEN` handling (only prompting when server returns `401` — no placeholder prompts on loopback), structured JSON error parsing, and stale-response cancellation.
- **Acceptance**: Matches `web/app.js` `apiJson()` behavior across `200`, `400`, `401`, `403`, `404`, `409`, `500`, `501`.
- **Depends on**: W-07, W-09.

### W-11: State Store, `localStorage` Persistence & Hash Router (`packages/web/state.jbo`, `packages/web/router.jbo`)
- **Goal**: Central state container, `localStorage` preferences, `#chat` / `#tickets` / `#hierarchy` / `#rag` / `#wiki:<slug>` / `#agents` / `#files` / `#settings` routing, and `?ticket=<id>` deep linking.
- **Acceptance**: Full back/forward/reload state parity across all 8 tabs.
- **Depends on**: W-09, W-10.

### W-12: Safe Escaping, Markdown Renderer & JSON Formatter/Validator (`packages/web/render.jbo`, `packages/web/json_fmt.jbo`)
- **Goal**: Pure-JBO HTML escaper, Markdown renderer (headings, lists, code, tables, links, quotes, horizontal rules), JSON pretty-printer, syntax error line/column validator, and file-type detector (extension + content sniffing).
- **Acceptance**: Matches existing XSS escaping rules and `detectFileType()` test cases.
- **Depends on**: W-05.

### W-13: Pure-JBO Reactive Cross-Resource Engine (`packages/web/wiki_reactive.jbo`)
- **Goal**: Port `web/wiki_reactive.js` (Ticket 0043) to pure JBO: canonical `<ns>:<slug>#<field>`, built-in & alias namespaces, dynamic `[expr]` targets, `+ - * / %` & `round`/`upper`/`lower`/`concat`, dual target+value dependency tracking, reverse index + obsolete-edge pruning, cycle detection, and explicit `[ERR: ...]` states.
- **Acceptance**: All 9 test cases from `tests/wiki_reactive_test.mjs` pass in WASM.
- **Depends on**: W-05, W-12.

### W-14: Reusable Modal, Toast, Context Menu & Keyboard Helpers (`packages/web/ui_kit.jbo`)
- **Goal**: Shared Escape/backdrop-closing modal manager, status banner, right-click context menu, floating popover positioning (`Done` button, pulsing `Add:` bar, autocomplete popup), and focus/selection-range helpers.
- **Acceptance**: Matches keyboard accessibility and focus-restoration behavior of the current WebUI.
- **Depends on**: W-09.

---

## Phase 3: View-by-View Migration (All 8 Views)

### W-15: `view-chat` (`Chat`)
- **Goal**: Rewrite chat view in WASM JBO: session picker, message rendering, send/continue/next/rerun/resend via `/api/session` (never external provider URLs), `<think>` / un-opened `</think>` collapsible reasoning, sender/recipient envelope display, `.commune-just-sent` send-only bubble animation, no detached message-array bugs across async boundaries.
- **Acceptance**: Full parity with `web/app.js` chat lifecycle and `AGENTS.md` inference guardrails.
- **Depends on**: W-10, W-11, W-12, W-14.

### W-16: `view-tickets` (`Tickets`)
- **Goal**: Rewrite ticket board & modal: list/filter (status, priority, node), 2s polling with offline backoff, open detail modal (`GET /api/tickets?follow_rename=1&id=...`), create/update/save/comment/delete (`POST /api/tickets`), raw markdown editor.
- **Acceptance**: Parity with `web/commune_ui.js` ticket board and Ticket 0042 CRUD.
- **Depends on**: W-10, W-11, W-12, W-14.

### W-17: `view-hierarchy` (`Network`)
- **Goal**: Rewrite multi-node Network view: node identity card, peer list & status badges, connect/reconnect/revoke actions (`/connect`, `/reconnect`, `/revoke`), peer message composer (`/api/message`), error/403 revoked state handling.
- **Acceptance**: Verified live across two isolated `communed` instances.
- **Depends on**: W-10, W-11, W-14.

### W-18: `view-rag` (`Knowledge`)
- **Goal**: Rewrite Knowledge/RAG view: ingest form (`POST /api/rag/ingest`), search (`POST /api/rag/search`), document inspector & delete (`GET`/`DELETE /api/rag?doc_id=...` with URL encoding), `content/` auto-import indicator, JSON/SQLite export trigger.
- **Acceptance**: Full round-trip ingest/search/get/delete parity including encoded `doc_id`s.
- **Depends on**: W-10, W-11, W-12, W-14.

### W-19: `view-wiki` (`Wiki` + Visual Row/Column Editor)
- **Goal**: Rewrite complete Wiki view & modal editor:
  - Sidebar search, tag filter, page list with expanded `{{vars}}`.
  - HTML / Markdown / JSON tabs, Preview, Save, Delete.
  - Modal visual editor with **Row/Column** containers (`1/N`), insert-after-selection (`+ Row`, `+ Column`), per-column controls (`←`, `→`, `+`, `×`, active highlight), floating **`Done`** button, glowing pulsing floating **`Add:`** bar, auto-focus & placeholder highlight on insert, Enter-as-Done tags, `\{{`/`\}}` escape validation.
  - Live reactive variable highlighting, `#wiki-var-diagnostics`, keyboard-navigable autocomplete, and cross-resource reactive recalculation powered by `wiki_reactive.jbo`.
- **Acceptance**: 100% parity with Tickets 0033, 0035, 0041, 0043 + Row/Column editor.
- **Depends on**: W-10, W-11, W-12, W-13, W-14.

### W-20: `view-agents` (`Agents`)
- **Goal**: Rewrite Agents view: saved agent setups list, create/save/activate (`POST /api/agent-setups`), permission rule editor (`glob` + `!` deny rules, `scratchpad.<key>.<verb>`), shared scratchpad viewer/editor (`POST /api/scratchpad`).
- **Acceptance**: Permission evaluation matches `.ccore .eval_perm_list` and `.ccore .eval_scratchpad_perm`.
- **Depends on**: W-10, W-11, W-14.

### W-21: `view-files` (`Files` + Git Revisions & Branches)
- **Goal**: Rewrite Workspace Files view: recursive tree showing `content/` (including `SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, `SYSTEM_PROMPT.md`), actual Git commit short-hash badges (`469f566` / `uncommitted`), reload + auto-reload, right-click folder context menu (**New file** / **New folder**), hidden editor when closed, auto-type detection, JSON auto-format & auto-error-check (never false-dirty on open/toggle), per-actor branch display & `switch_branch`, merge-ticket status display on save, `?branch=` preview.
- **Acceptance**: Parity with Tickets 0029, 0030, 0032, 0033, 0036, 0037, 0038, 0039, 0040, 0041.
- **Depends on**: W-10, W-11, W-12, W-14.

### W-22: `view-settings` (`Settings`)
- **Goal**: Rewrite Settings view: single-call `/api/config` hydration, optimistic baseline invalidation on save, write-only provider token (stored host-side in `data/provider.key`, never read back to browser), clear token button, `debug.debugScreens` toggle, host/peer flags display.
- **Acceptance**: Zero credential leakage to DOM, `localStorage`, or logs; round-trip persistence verified.
- **Depends on**: W-10, W-11, W-14.

---

## Phase 4: Packaging, Mobile, Verification & JS Cutover

### W-23: Static Shell, Stylesheet & `communed` WASM Serving
- **Goal**: Split CSS out of `index.html` into `web/commune.css`, keep a tiny `index.html` shell + minimal WASM loader (`<100` lines), and serve `.wasm` from `communed` with `Content-Type: application/wasm`, `ETag`/cache-busting, and gzip when supported.
- **Acceptance**: Cold load serves `app.wasm` with correct MIME type and zero 404s.
- **Depends on**: W-08, W-15..W-22.

### W-24: Build Pipeline Integration (`./build.sh` & `jbo build`)
- **Goal**: Update `./build.sh` and `jbo.package.json` to compile both `communed` (native) and `web/app.wasm` (client-side WASM) in one reproducible command, with optional size/SRI check.
- **Acceptance**: Fresh checkout builds daemon + WASM frontend cleanly with zero Python and zero Node required at runtime.
- **Depends on**: W-08, W-23.

### W-25: Mobile A16-Sized Layout & Touch Polish Across All 8 Views
- **Goal**: Verify and refine all 8 WASM-rendered views on a ~360–412px phone viewport (touch targets, modal scrolling, single-column collapse, floating `Add:` bar & `Done` button clamping, horizontal overflow checks).
- **Acceptance**: Zero horizontal scroll overflow or clipped controls across all 8 views.
- **Depends on**: W-15..W-22.

### W-26: Automated Parity & Boundary Test Suite
- **Goal**: Headless browser E2E suite verifying all 8 views, auth gate (`401`), peer separation, wiki reactive tests (all 9+ cases), Row/Column editor, Files Git revisions + branch-first `409` guard + JSON auto-format clean state, Tickets CRUD, RAG URL-encoded `doc_id`, and zero console errors.
- **Acceptance**: Full suite passes against freshly compiled `communed` + `web/app.wasm`.
- **Depends on**: W-23, W-24, W-25.

### W-27: Delete Legacy JS Frontend & Version Bump
- **Goal**: Once W-26 passes with 100% parity, remove `web/app.js`, `web/commune_ui.js`, and `web/wiki_reactive.js` (leaving only the minimal WASM host trampoline + `index.html` + `commune.css` + `app.wasm`), update `README.md`, `AGENTS.md`, and `commune-dev` skill, and bump `VERSION` + `jbo.package.json` in lockstep.
- **Acceptance**: Repo contains zero legacy frontend JS; full E2E suite passes.
- **Depends on**: W-26.
