#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMMUNE="$REPO_ROOT/bin/commune"
ROOT_SLUG="e2e-root"
CHILD_SLUG="e2e-child"
LEAF_SLUG="e2e-leaf"
ROOT_PORT=18787
CHILD_PORT=18788
LEAF_PORT=18789
ROOT_URL="http://127.0.0.1:$ROOT_PORT"
CHILD_URL="http://127.0.0.1:$CHILD_PORT"
LEAF_URL="http://127.0.0.1:$LEAF_PORT"
COMMUNE_INSTANCES_DIR=$(mktemp -d)
export COMMUNE_INSTANCES_DIR
ROOT_DIR="$COMMUNE_INSTANCES_DIR/$ROOT_SLUG"
CHILD_DIR="$COMMUNE_INSTANCES_DIR/$CHILD_SLUG"
export COMMUNE_PEER_TOKEN=e2e-peer-token
TEMP_TICKET="$REPO_ROOT/tickets/9999-e2e-temp-ticket.md"
TEMP_TICKET_COMPLETE="$REPO_ROOT/tickets/9999-e2e-temp-ticket.complete.md"

cleanup() {
    "$COMMUNE" stop "$LEAF_SLUG" >/dev/null 2>&1 || true
    "$COMMUNE" stop "$CHILD_SLUG" >/dev/null 2>&1 || true
    "$COMMUNE" stop "$ROOT_SLUG" >/dev/null 2>&1 || true
    rm -rf "$COMMUNE_INSTANCES_DIR" "$TEMP_TICKET" "$TEMP_TICKET_COMPLETE"
}
trap cleanup EXIT

echo "1. Creating root instance ($ROOT_SLUG on $ROOT_PORT)..."
"$COMMUNE" --new "$ROOT_SLUG" --port "$ROOT_PORT" --parent self

echo "2. Verifying workspace structure..."
for f in commune.json markdown/current/SOUL.md markdown/current/INSTRUCTIONS.md markdown/current/PERSONA.md markdown/current/SYSTEM_PROMPT.md memory.json SCRATCHPAD.md; do
    test -f "$ROOT_DIR/$f"
done
test -d "$ROOT_DIR/data"
test ! -f "$ROOT_DIR/rag.sqlite" # No misleading empty sqlite placeholder before export

echo "3. Verifying /health, WebUI static assets, and /api/status..."
curl -sf "$ROOT_URL/health" | grep -q '"status":200'
test "$(curl -s -o /dev/null -w '%{http_code}' "$ROOT_URL/")" = "200"
test "$(curl -s -o /dev/null -w '%{http_code}' "$ROOT_URL/app.js")" = "200"
test "$(curl -s -o /dev/null -w '%{http_code}' "$ROOT_URL/commune_ui.js")" = "200"
curl -sf "$ROOT_URL/api/status" | grep -q "\"instance\": \"$ROOT_SLUG\""

echo "4. Verifying missing-agent detection and agent configuration..."
curl -sf -X POST "$ROOT_URL/api/config" \
    -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"source":""}}}' | grep -q '"ok": true'
curl -sf "$ROOT_URL/api/status" | grep -q '"usable": false'
code_unusable=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/session" \
    -H "Content-Type: application/json" \
    -d '{"session_id":"s1","message":"Hi"}')
test "$code_unusable" = "400"

# Configure deterministic mock://local agent with approval_required on scratchpad.propose
curl -sf -X POST "$ROOT_URL/api/config" \
    -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"name":"root-mock","source":"default","provider":"deepinfra","model":"mock-v1","endpoint":"mock://local","permissions":["fs.read:**","!fs.read:../compiler/**","fs.list:**","scratchpad.read:*","scratchpad.propose:*","tickets.list:*","tickets.read:*","tickets.create:*","commune.status:*","commune.message:*","rag.search:*"],"approval_required":["scratchpad.propose"]}}}' \
    | grep -q '"ok": true'

echo "5. Testing E2E conversation, multi-turn tool call, and persistence across restart..."
curl -sf -X POST "$ROOT_URL/api/session" \
    -H "Content-Type: application/json" \
    -d '{"session_id":"s1","message":"Hello Commune"}' \
    | grep -q '\[mock:mock-v1\] Received: Hello Commune'

curl -sf -X POST "$ROOT_URL/api/session" \
    -H "Content-Type: application/json" \
    -d '{"session_id":"s1","message":"Please check [call:commune.status:{}]"}' \
    | grep -q 'Tool result processed'

"$COMMUNE" restart "$ROOT_SLUG"
curl -sf "$ROOT_URL/api/session?session_id=s1" | grep -q 'Hello Commune'

echo "6. Testing authorized, unauthorized, and approval-gated tool execution + audit log..."
curl -sf -X POST "$ROOT_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d '{"tool":"fs.read","args":{"path":"VERSION"}}' | grep -q '"ok": true'

# Explicit '!' deny rule blocks reading ../compiler/CMakeLists.txt
code_deny=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d '{"tool":"fs.read","args":{"path":"../compiler/CMakeLists.txt"}}')
test "$code_deny" = "403"

# Pending approval -> Approve & Execute -> Replay protection -> Reject remains blocked
apr_resp=$(curl -sf -X POST "$ROOT_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d '{"tool":"scratchpad.propose","args":{"content":"# Approved Note","reason":"test1"}}')
apr_id=$(python3 -c "import json,sys; print(json.loads(sys.argv[1])['approval']['id'])" "$apr_resp")
curl -sf -X POST "$ROOT_URL/api/approvals/decide" \
    -H "Content-Type: application/json" \
    -d "{\"approval_id\":\"$apr_id\",\"decision\":\"approve\",\"reviewer\":\"human\"}" | grep -q '"ok": true'

code_replay=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d "{\"tool\":\"scratchpad.propose\",\"args\":{\"content\":\"# Approved Note\",\"reason\":\"test1\"},\"approval_id\":\"$apr_id\"}")
test "$code_replay" = "403"

apr2_resp=$(curl -sf -X POST "$ROOT_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d '{"tool":"scratchpad.propose","args":{"content":"# Rejected Note","reason":"test2"}}')
apr2_id=$(python3 -c "import json,sys; print(json.loads(sys.argv[1])['approval']['id'])" "$apr2_resp")
curl -sf -X POST "$ROOT_URL/api/approvals/decide" \
    -H "Content-Type: application/json" \
    -d "{\"approval_id\":\"$apr2_id\",\"decision\":\"reject\",\"reviewer\":\"human\"}" | grep -q '"status": "rejected"'
code_rej=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d "{\"tool\":\"scratchpad.propose\",\"args\":{\"content\":\"# Rejected Note\",\"reason\":\"test2\"},\"approval_id\":\"$apr2_id\"}")
test "$code_rej" = "403"

curl -sf "$ROOT_URL/api/audit" | grep -q '"items":'

echo "7. Testing scratchpad revision tracking and conflict detection..."
sp_rev=$(curl -sf "$ROOT_URL/api/scratchpad?scope=local" | python3 -c "import json,sys; print(json.load(sys.stdin)['revision'])")
curl -sf -X POST "$ROOT_URL/api/scratchpad" \
    -H "Content-Type: application/json" \
    -d "{\"action\":\"update\",\"content\":\"# Root Scratchpad v2\",\"expected_revision\":$sp_rev}" | grep -q '"ok": true'
code_conflict=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/scratchpad" \
    -H "Content-Type: application/json" \
    -d "{\"action\":\"update\",\"content\":\"# Stale overwrite\",\"expected_revision\":$sp_rev}")
test "$code_conflict" = "409"

echo "8. Starting second live child instance ($CHILD_SLUG on $CHILD_PORT) & testing inter-instance communication..."
"$COMMUNE" --new "$CHILD_SLUG" --port "$CHILD_PORT" --parent "127.0.0.1:$ROOT_PORT"
curl -sf -X POST "$CHILD_URL/api/config" \
    -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"name":"child-mock","source":"default","provider":"deepinfra","model":"mock-child","endpoint":"mock://local"}}}' | grep -q '"ok": true'

# Child reads parent ancestor scratchpad over HTTP
curl -sf "$CHILD_URL/api/scratchpad?scope=ancestors" | grep -q 'Root Scratchpad v2'

# Root sends inter-instance message to live child daemon
curl -sf -X POST "$ROOT_URL/api/message" \
    -H "Content-Type: application/json" \
    -d "{\"recipient\":\"$CHILD_SLUG\",\"message\":\"Ping from root\"}" | grep -q 'mock-child'

# Multi-recipient chat addressing both root and child simultaneously
curl -sf -X POST "$ROOT_URL/api/session" \
    -H "Content-Type: application/json" \
    -d "{\"session_id\":\"multi\",\"message\":\"Status report\",\"recipients\":[\"$ROOT_SLUG\",\"$CHILD_SLUG\"]}" | grep -q "$CHILD_SLUG"

# A link must match the node ID reported by the live endpoint.
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/connect" \
    -H 'Content-Type: application/json' -d "{\"node_id\":\"other-node\",\"endpoint\":\"$CHILD_URL\"}")" = 400

# Peer credentials are scoped to peer status and chat.
test "$(curl -s -o /dev/null -w '%{http_code}' "$CHILD_URL/api/peer")" = 401
test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer wrong' "$CHILD_URL/api/peer")" = 401
curl -sf "$CHILD_URL/api/peer" -H "Authorization: Bearer $COMMUNE_PEER_TOKEN" | grep -q '"agent_name": "child-mock"'
test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: outside.example' "$CHILD_URL/api/config")" = 403

# A relay can send chat with no local agent.
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"source":""}}}' | grep -q '"ok": true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d "{\"session_id\":\"agentless\",\"message\":\"hello child\",\"recipients\":[\"$CHILD_SLUG\"]}" | grep -q 'mock-child'
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d "{\"config\":{\"delegate\":\"$CHILD_SLUG\"}}" | grep -q '"ok": true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"session_id":"delegated","message":"follow default route"}' | grep -q 'mock-child'

# Empty selection means the current node. Slash commands stay local even on a relay.
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/session" \
    -H 'Content-Type: application/json' -d '{"recipients":[],"message":"No checked recipients"}')" = 400
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"recipients":[],"message":"/status"}' | grep -q 'No local agent'
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"source":"default"}}}' | grep -q '"ok": true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"recipients":[],"message":"No checked recipients"}' | grep -q 'mock-v1'
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"source":""}}}' | grep -q '"ok": true'

# Reversed links may exist, but a delegation loop returns an error without reentering the daemon.
curl -sf -X POST "$CHILD_URL/connect" -H 'Content-Type: application/json' \
    -d "{\"node_id\":\"$ROOT_SLUG\",\"endpoint\":\"$ROOT_URL\"}" | grep -q '"ok": true'
curl -sf -X POST "$CHILD_URL/api/config" -H 'Content-Type: application/json' \
    -d "{\"config\":{\"delegate\":\"$ROOT_SLUG\"}}" | grep -q '"ok": true'
curl -s --max-time 5 -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"message":"detect cycle"}' | grep -qi 'delegation loop'
# Route through an intermediate organizational node to an agent in a sub-unit.
"$COMMUNE" --new "$LEAF_SLUG" --port "$LEAF_PORT" --parent "127.0.0.1:$CHILD_PORT"
curl -sf -X POST "$LEAF_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"endpoint":"mock://local","model":"mock-leaf"}}}' | grep -q '"ok": true'
curl -sf -X POST "$CHILD_URL/api/config" -H 'Content-Type: application/json' \
    -d "{\"config\":{\"delegate\":\"$LEAF_SLUG\"}}" | grep -q '"ok": true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"session_id":"nested","message":"follow child and leaf"}' | grep -q 'mock-leaf'
# Address the leaf by its supervising agent, then send to that supervisor's team.
python3 - "$ROOT_URL" "$LEAF_URL" <<'PYTHON'
import json
import sys
import urllib.request
from urllib.error import HTTPError

root, leaf = sys.argv[1:]


def call(url, payload=None):
    request = urllib.request.Request(
        url, headers={"Content-Type": "application/json"},
        data=json.dumps(payload).encode() if payload else None,
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)


direct = "e2e-leaf-agent@child-mock@e2e-child"
team = "child-mock@e2e-child"
for address in (direct, team):
    response = call(root + "/api/session", {
        "session_id": "address-check",
        "message": address + ",\nAddress check",
        "recipients": ["e2e-root"],
    })
    assert response["address"] == address, response
    assert [reply["address"] for reply in response["node_replies"]] == [direct], response
    assert "Received: Address check" in response["reply"], response

try:
    call(root + "/api/session", {"message": "unknown@e2e-child,\nMust not fall back"})
except HTTPError as exc:
    assert exc.code == 400
else:
    raise AssertionError("Unknown address fell back to the default route")

for address in ("user", "user@address-check"):
    response = call(leaf + "/api/message", {"message": address + ",\nAgent follow-up"})
    assert response["delivered_to"] == address, response

inbox = call(root + "/api/inbox")["messages"]
assert [item["to"] for item in inbox] == ["user", "user@address-check"], inbox
assert all(item["from"] == direct for item in inbox), inbox
messages = call(root + "/api/session?session_id=address-check")["messages"]
assert messages[-1]["to"] == "user@address-check", messages
PYTHON
# A nested sub-node can create and update a shared file for the entire tree.
python3 - "$ROOT_URL" "$CHILD_URL" "$LEAF_URL" <<'PYTHON'
import json
import sys
import urllib.request
from urllib.error import HTTPError

root, child, leaf = sys.argv[1:]


def call(base, path, payload=None):
    req = urllib.request.Request(
        base + path, headers={"Content-Type": "application/json"},
        data=json.dumps(payload).encode() if payload is not None else None,
    )
    with urllib.request.urlopen(req, timeout=15) as response:
        return json.load(response)


call(leaf, "/api/files", {"scope": "shared", "action": "create_folder", "path": "shared/team"})
path = "shared/team/report.py"
call(leaf, "/api/files", {"scope": "shared", "action": "create_file", "path": path})
url = "/api/files?scope=shared&path=" + path
before = call(leaf, url)
payload = {
    "scope": "shared", "action": "write", "path": path,
    "revision": before["revision"], "content": "# puffin synchronized",
}
call(leaf, "/api/files", payload)
assert call(root, url)["content"] == payload["content"]
assert call(child, url)["content"] == payload["content"]
try:
    call(child, "/api/files", payload | {"content": "stale write"})
except HTTPError as error:
    assert error.code == 409
else:
    raise AssertionError("Shared writer overwrote a newer revision")
result = call(child, "/api/rag/search", {
    "query": "puffin", "collection_id": "workspace:shared", "mode": "lexical",
})
assert [hit["title"] for hit in result["results"]] == [path], result

local = "markdown/only-here.txt"
call(leaf, "/api/files", {"action": "create_file", "path": local})
assert any(x["path"] == local for x in call(leaf, "/api/files")["entries"])
assert not any(x["path"] == local for x in call(root, "/api/files")["entries"])
PYTHON
"$COMMUNE" stop "$LEAF_SLUG"

curl -sf -X POST "$CHILD_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"delegate":""}}' | grep -q '"ok": true'

"$COMMUNE" stop "$CHILD_SLUG"
curl -sf "$ROOT_URL/api/hierarchy" | python3 -c 'import json,sys; assert json.load(sys.stdin)["hierarchy"]["members"]["e2e-child"]["connected"] is False'
"$COMMUNE" start "$CHILD_SLUG"
curl -sf "$ROOT_URL/api/hierarchy" | python3 -c 'import json,sys; assert json.load(sys.stdin)["hierarchy"]["members"]["e2e-child"]["connected"] is True'

# Revoke child and verify /reconnect is blocked
curl -sf -X POST "$ROOT_URL/revoke" \
    -H "Content-Type: application/json" \
    -d "{\"node_id\":\"$CHILD_SLUG\",\"change\":{}}" | grep -q '"ok": true'
code_reconn=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/reconnect" \
    -H "Content-Type: application/json" \
    -d "{\"node_id\":\"$CHILD_SLUG\"}")
test "$code_reconn" = "403"

echo "9. Testing Markdown ticket creation, comment bubble, and RAG import/export..."
curl -sf -X POST "$ROOT_URL/api/tickets" \
    -H "Content-Type: application/json" \
    -d '{"action":"create","filename":"9999-e2e-temp-ticket.md","title":"TICKET-9999 — E2E Verification","priority":"HIGH","body":"- [x] Step 1\n- [ ] Step 2"}' | grep -q '"progress": 50'
curl -sf -X POST "$ROOT_URL/api/tickets" \
    -H "Content-Type: application/json" \
    -d '{"action":"comment","filename":"9999-e2e-temp-ticket.md","author":"e2e","comment":"Verified ticket comment bubble"}' | grep -q 'Verified ticket comment bubble'

curl -sf -X POST "$ROOT_URL/api/rag/ingest" \
    -H "Content-Type: application/json" \
    -d '{"collection":"e2e","title":"JBO Spec","content":"Commune orchestrates heterogeneous JBO agents with replay-protected tool approvals."}' | grep -q '"ok": true'
curl -sf -X POST "$ROOT_URL/api/rag/search" \
    -H "Content-Type: application/json" \
    -d '{"query":"replay-protected tool approvals","mode":"hybrid"}' | grep -q 'JBO Spec'
rag_doc_id=$(curl -sf "$ROOT_URL/api/rag" | python3 -c 'import json,sys; print(next(d["id"] for d in json.load(sys.stdin)["documents"] if d["title"] == "JBO Spec"))')
curl -sf "$ROOT_URL/api/rag?doc_id=$rag_doc_id" | grep -q 'replay-protected tool approvals'
test "$(curl -s -o /dev/null -w '%{http_code}' "$ROOT_URL/api/rag?doc_id=missing")" = 404
curl -sf "$ROOT_URL/api/rag/export?format=sqlite&mode=embedded" | grep -q 'rag.sqlite'
curl -sf -X POST "$ROOT_URL/api/rag/import" \
    -H "Content-Type: application/json" \
    -d '{"format":"sqlite","mode":"raw"}' | grep -q '"chunks":'

echo "10. Testing reusable agent setups and Markdown versions..."
python3 - "$ROOT_URL" "$ROOT_DIR" <<'PYTHON'
import json
import sys
import urllib.request
from pathlib import Path

root = sys.argv[1]
workspace = Path(sys.argv[2])


def call(path, payload=None):
    req = urllib.request.Request(
        root + path, headers={"Content-Type": "application/json"},
        data=json.dumps(payload).encode() if payload is not None else None,
    )
    with urllib.request.urlopen(req, timeout=10) as response:
        return json.load(response)


# A workspace created before the tree keeps its original role text and revision IDs.
soul_path = workspace / "markdown/current/SOUL.md"
original_soul = soul_path.read_text()
soul_path.rename(workspace / "SOUL.md")
legacy = workspace / "data/markdown-library.json"
legacy.write_text(json.dumps([{
    "id": "legacy-version", "kind": "instructions", "name": "Legacy notes",
    "version": 1, "content": "# Legacy notes", "saved_at": 1,
}]))
initial = call("/api/config")
assert soul_path.read_text() == original_soul
assert not (workspace / "SOUL.md").exists()
library = call("/api/markdown")
assert library["versions"][0]["id"] == "legacy-version"
assert (workspace / library["versions"][0]["path"]).read_text() == "# Legacy notes"
saved = call("/api/agent-setups", {"action": "save", "name": "Existing agent"})
assert call("/api/agent-setups")["active_id"] == saved["id"]
first = call("/api/markdown", {
    "action": "save", "kind": "soul", "name": "Research Soul", "content": "# First",
})["version"]
second = call("/api/markdown", {
    "action": "save", "kind": "soul", "name": "Research Soul", "content": "# Second",
})["version"]
assert (first["version"], second["version"]) == (1, 2)
call("/api/markdown", {"action": "apply", "id": first["id"]})
assert call("/api/config")["soul"] == "# First"
assert soul_path.read_text() == "# First"
assert (workspace / second["path"]).read_text() == "# Second"
call("/api/markdown", {"action": "write_current", "kind": "soul", "content": "# Current edit"})
assert soul_path.read_text() == "# Current edit"
assert (workspace / first["path"]).read_text() == "# First"
prompt = call("/api/markdown", {
    "action": "save", "kind": "system_prompt", "name": "Research Prompt", "content": "Use evidence.",
})["version"]
call("/api/markdown", {"action": "apply", "id": prompt["id"]})
assert call("/api/config")["config"]["agent"]["system_prompt"] == "Use evidence."
assert (workspace / "markdown/current/SYSTEM_PROMPT.md").read_text() == "Use evidence."
assert call("/api/agent-setups")["active_id"] is None
call("/api/agent-setups", {"action": "activate", "id": saved["id"]})
restored = call("/api/config")
assert restored["soul"] == initial["soul"]
assert restored["config"] == initial["config"]
assert len(call("/api/markdown")["versions"]) == 4

# Files on disk appear in the tree and the automatically indexed collection.
folder = workspace / "markdown/Research/Field notes"
folder.mkdir(parents=True)
note = folder / "observation.txt"
note.write_text("kingfisher observation")
path = note.relative_to(workspace).as_posix()
tree = call("/api/files")["entries"]
assert any(entry["path"] == path and not entry["folder"] for entry in tree)
assert {"path": "markdown/Research/Field notes", "folder": True} in tree

def search(query):
    return call("/api/rag/search", {
        "query": query, "collection_id": "workspace:files", "mode": "lexical",
    })["results"]

assert [hit["title"] for hit in search("kingfisher")] == [path]
call("/api/files", {"action": "write_file", "path": path, "content": "cormorant observation"})
assert not search("kingfisher")
assert [hit["title"] for hit in search("cormorant")] == [path]
note.unlink()
assert not search("cormorant")
assert any(hit["title"] == first["path"] for hit in search("First"))
PYTHON

echo "11. Shutting down both instances cleanly..."
"$COMMUNE" stop "$CHILD_SLUG"
"$COMMUNE" stop "$ROOT_SLUG"

echo "E2E_TEST_PASS"
