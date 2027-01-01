# Commune (`commune` / `communed`) — v0.0.8

Commune is a recursive, heterogeneous AI agent orchestration framework built on JBO (`jbo`), featuring persistent instance workspaces, declarative capability permission strings, replay-protected tool approvals, persistent scratchpads with revision conflict detection, an authoritative Markdown Ticket Board, hybrid semantic/lexical RAG knowledge retrieval (with JSON & SQLite import/export), and a multi-instance WebUI.

## Prerequisites

- `../compiler/build/jbo` (v0.9.6+, built with `libffi` enabled)
- Optional live inference key at `~/.keys/deepinfra/commune-01.txt` (or `DEEPINFRA_API_KEY`), or `mock://local` for deterministic offline testing.

## Quick Start & Build

Build `communed` using `jbo build` (via the helper script or directly):

```bash
./build.sh              # builds .jbo-build/communed
../compiler/build/jbo build .   # builds both libcommune.a and communed
```

Create and start a root Commune instance (binds `127.0.0.1:8787` by default; configure `"host"` or `"server"."host"` in `commune.json` — e.g. `"0.0.0.0"`, `"127.0.0.1"`, or a hostname — or override with `COMMUNE_HOST`):

```bash
./bin/commune --new demo --parent self --no-agent
```

Open the Commune WebUI in your browser:

```
http://127.0.0.1:8787/
```

Start a child with its own workspace and agent:

```bash
./bin/commune --new worker-1 --parent 127.0.0.1:8787
```

Set the child's provider in **Agents**. For offline testing,
set its endpoint to `mock://local`. On the parent, open **Network** and choose
**Chat** on the child, or save the child as the parent's **Default agent**.
With no default route you can still explicitly select one or more child agents in
Chat. To nest another unit, start it with its immediate parent or link it from
that parent's Network view. Delegation can follow a chain of child links.

## Connect nodes across hosts

1. Start the child on its host with its own instance directory. Set the same
   `COMMUNE_PEER_TOKEN` in the parent and child daemon environments before
   starting or restarting them. Use a long random value shared by the trusted
   nodes in this network. Set `COMMUNE_ADMIN_TOKEN` separately if the local
   admin UI should require a token.
2. Expose exactly `/api/peer` on the child's HTTPS reverse proxy. Keep the
   admin UI and API loopback-only. For example, with Caddy and child port 8787:

   ```caddy
   worker.example.org {
       handle /api/peer {
           reverse_proxy 127.0.0.1:8787
       }
       handle {
           respond 404
       }
   }
   ```

3. In the parent's **Network** view, enter the child's node ID and HTTPS origin
   (`https://worker.example.org` in the example), then click **Link child**.
   The parent verifies the child's identity before saving the link. Repeat on
   the node that owns each child link.

A link routes from a parent to its child. The Network view shows direct children
and checks whether each endpoint is reachable. Peer access covers node metadata
and chat. Each node's own WebUI manages its settings, tickets, scratchpad, and
tools. Peer chat uses the target agent's instructions and conversation history
with tool execution disabled. On the same host, a child can register
automatically using a loopback parent address.

## Address messages

Put the address and comma on the first line, then write the message on the
next line. A typed address overrides the checked recipients. Leave recipients
unchecked to talk to this node’s local agent. Use `/help` or `/status` to
run local commands without an agent.

```text
researcher@butthole@fungus,
Can you summarize your latest findings?
```

`researcher@demo,` reaches Researcher on node `demo` if that agent has no
sub-units. `butthole@fungus,` addresses the reachable agents under Butthole on
`fungus`. `researcher@butthole@fungus,` selects just Researcher from that
team, even when `fungus` is reached through intermediate nodes. Additional
supervising agent names can be included from the recipient outward.

Agents send a new message with `user,` on the first line, or reply with
`user@chat-id,` on the first line. The composer shows the current reply
address. An agent can return an addressed reply in its current turn or use
`commune.message` to deliver a separate message. The latter follows the
agent node's configured parent chain to the user's inbox or chat.

## Local and shared files

In **Files**, **Local** belongs to the current node. **Shared** is backed
by the hierarchy root’s `shared/` directory. A save in Shared on any linked
sub-node goes to that root. Other open Files and Knowledge tabs pick up
changes automatically. A save based on an older shared revision is rejected
so it cannot overwrite another node’s work.

Use the file and folder icons to create entries in either tree. The editor
shows line numbers and highlights supported source formats by extension.
Saved UTF-8 text is indexed locally under **Workspace files** or **Shared
files**. Unsaved editor text stays in the browser.

## CLI Lifecycle Operations

```bash
./bin/commune --version
./bin/commune list
./bin/commune status demo
./bin/commune --web demo
./bin/commune restart demo
./bin/commune stop worker-1
./bin/commune stop demo
```

## Workspace Layout & Logs

Each instance owns `~/.commune/instances/<id-slug>/`:

- `commune.json` — Agent, provider, model, toolkit, declarative `permissions` array, `approval_required`, memory & resource limits (`parent`, `port`, `presentation`).
- `markdown/current/` — This node's active `SOUL.md`, `INSTRUCTIONS.md`, `PERSONA.md`, and `SYSTEM_PROMPT.md`. These files are assembled into the agent's runtime instructions.
- `markdown/saved/` — Named versions stored as individual `.md` files under their document type and friendly name.
- `SCRATCHPAD.md` & `data/scratchpad_meta.json` — Revision-tracked scratchpad with conflict detection (`409`) and ancestor modification proposals.
- `memory.json` — Persistent multi-session conversation history.
- `data/rag_store.json` & exported `rag.sqlite` — RAG collections, documents, and embeddings (importable/exportable as JSON or SQLite, raw or embedded).
- `data/approvals.json` & `data/audit.json` — Argument-bound tool approvals and audit journal.
- `communed.log` & `communed.pid` — Daemon stdout/stderr log and process ID (`tail -f ~/.commune/instances/demo/communed.log`).

## WebUI Interfaces

The left sidebar follows the active tab. In Knowledge, the selected collection
filters the document picker and scopes searches.

- **Chat** — Multi-session conversations, smooth streaming, thinking blocks, message continuation/re-run/edit, multi-node recipient chips, and Individual vs. Collective presentation mode.
- **Tickets** — Kanban board backed directly by `tickets/*.md`, status/priority/node filtering, progress bars, full Markdown editing, chat-to-ticket linking, and comment bubbles.
- **Network** — Link live child nodes, see connection and agent state, choose a delegated agent, revoke links, and access scratchpads, approvals, and the audit journal.
- **Knowledge** — Document chunk ingestion, hybrid cosine + lexical (RRF) search, and JSON / SQLite (`raw` or `embedded`) RAG import & export.
- **Wiki** — Pure-JBO JSON-composed wiki (`#wiki` / `#wiki:<slug>`) stored under `content/wiki/<slug>.json` (mirrored from `wiki/pages/<slug>.json` and managed by `content/.git`), with a modal visual inline editor, top-level `"data"` object (`{{key}}` / `{{nested.key}}` variables with live highlighting, diagnostics, and autocomplete; both control braces must be escaped when literal via `\{{` and `\}}`, e.g. `\{{key\}}`), horizontal `divider` blocks (`{"type":"divider"}` / **+ Divider**), `[[slug]]` cross-links, and deterministic Markdown + XSS-safe HTML rendering.
- **Agents** — Edit the current agent and its permissions. Save named setups and activate them to restore the saved agent settings and role documents. The shared permissions dialog is also available from **Chat → Tools**.
- **Files** — Browse and edit node-local and hierarchy-shared files. **Current** holds active role files, and **Saved versions** holds named revisions. Saved text files are indexed automatically in Knowledge.
- **Settings** — Workspace state, session import and export, and JBO modules.

## Running Unit & End-to-End Integration Tests

Run the multi-instance end-to-end suite with a temporary workspace and ports `18787`–`18789`:

```bash
./tests/e2e_test.sh
```

Run all 15 JBO unit test suites in `tests/commune/`:

```bash
for f in tests/commune/*.jbo; do
  cat $(cat commune.sources) "$f" > /tmp/run_test.jbo
  ../compiler/build/jbo --run /tmp/run_test.jbo
done
```

See [docs/implementation-status.md](docs/implementation-status.md) for the full `TICKET-0001`–`TICKET-0017` audit and [docs/http-endpoints.md](docs/http-endpoints.md) for the HTTP API inventory.
