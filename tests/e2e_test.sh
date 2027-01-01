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
AUTO_RESUME_TICKET="$REPO_ROOT/tickets/9998-e2e-auto-resume.md"
EXECUTE_PLAN_TICKET="$REPO_ROOT/tickets/9997-e2e-execute-plan.md"

cleanup() {
    "$COMMUNE" stop "$LEAF_SLUG" >/dev/null 2>&1 || true
    "$COMMUNE" stop "$CHILD_SLUG" >/dev/null 2>&1 || true
    "$COMMUNE" stop "$ROOT_SLUG" >/dev/null 2>&1 || true
    if [[ -f "$COMMUNE_INSTANCES_DIR/series-files" ]]; then
        while IFS= read -r series_file; do
            if [[ "$series_file" =~ ^follow-up-[a-f0-9]{20}\.md$ ]]; then
                rm -f "$REPO_ROOT/tickets/$series_file" "$REPO_ROOT/tickets/${series_file%.md}.complete.md"
            fi
        done < "$COMMUNE_INSTANCES_DIR/series-files"
    fi
    if [[ -f "$COMMUNE_INSTANCES_DIR/deleted-ticket-archive" ]]; then
        read -r archive_id < "$COMMUNE_INSTANCES_DIR/deleted-ticket-archive"
        if [[ "$archive_id" =~ ^[a-f0-9]{32}$ ]]; then
            rm -rf "$REPO_ROOT/tickets/.trash/$archive_id"
        fi
    fi
    rm -rf "$COMMUNE_INSTANCES_DIR" "$TEMP_TICKET" "$TEMP_TICKET_COMPLETE" \
        "$AUTO_RESUME_TICKET" "$EXECUTE_PLAN_TICKET"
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
    -d '{"config":{"agent":{"source":""}}}' | grep -qE '"ok": *true'
curl -sf "$ROOT_URL/api/status" | grep -q '"usable": false'
code_unusable=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/session" \
    -H "Content-Type: application/json" \
    -d '{"session_id":"s1","message":"Hi"}')
test "$code_unusable" = "400"

# Configure deterministic mock://local agent with approval_required on scratchpad.propose
curl -sf -X POST "$ROOT_URL/api/config" \
    -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"name":"root-mock","source":"default","provider":"deepinfra","model":"mock-v1","endpoint":"mock://local","permissions":["fs.read:**","!fs.read:../compiler/**","fs.list:**","agents.definition:*","agents.edit:*","fs.write:**","jbo.run:**","scratchpad.read:*","scratchpad.propose:*","tickets.list:*","tickets.read:*","tickets.create:*","commune.status:*","commune.message:*","rag.search:*"],"approval_required":["scratchpad.propose"]}}}' \
    | grep -qE '"ok": *true'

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
    -d '{"tool":"fs.read","args":{"path":"VERSION"}}' | grep -qE '"ok": *true'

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
    -d "{\"approval_id\":\"$apr_id\",\"decision\":\"approve\",\"reviewer\":\"human\"}" | grep -qE '"ok": *true'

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
    -d "{\"action\":\"update\",\"content\":\"# Root Scratchpad v2\",\"expected_revision\":$sp_rev}" | grep -qE '"ok": *true'
code_conflict=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/scratchpad" \
    -H "Content-Type: application/json" \
    -d "{\"action\":\"update\",\"content\":\"# Stale overwrite\",\"expected_revision\":$sp_rev}")
test "$code_conflict" = "409"

echo "8. Starting second live child instance ($CHILD_SLUG on $CHILD_PORT) & testing inter-instance communication..."
# Legacy pre-0019 hierarchy entries without node_id/endpoint must not break /api/hierarchy
python3 -c '
import json, pathlib, sys
p = pathlib.Path(sys.argv[1]) / "data/hierarchy.json"
h = json.loads(p.read_text()) if p.exists() else {"members": {}}
h.setdefault("members", {})["legacy-orphan"] = {"depth": 1, "ts": 1}
h["members"]["legacy-same-port"] = {"endpoint": sys.argv[2], "parent": "self"}
p.write_text(json.dumps(h))
' "$ROOT_DIR" "$ROOT_URL"
curl -sf "$ROOT_URL/api/hierarchy" | python3 -c '
import json, sys
members = json.load(sys.stdin)["hierarchy"]["members"]
assert "legacy-orphan" not in members and "legacy-same-port" not in members, members
'
"$COMMUNE" --new "$CHILD_SLUG" --port "$CHILD_PORT" --parent "127.0.0.1:$ROOT_PORT"
curl -sf -X POST "$CHILD_URL/api/config" \
    -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"name":"child-mock","source":"default","provider":"deepinfra","model":"mock-child","endpoint":"mock://local"}}}' | grep -qE '"ok": *true'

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
    -d '{"config":{"agent":{"source":""}}}' | grep -qE '"ok": *true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d "{\"session_id\":\"agentless\",\"message\":\"hello child\",\"recipients\":[\"$CHILD_SLUG\"]}" | grep -q 'mock-child'
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d "{\"config\":{\"delegate\":\"$CHILD_SLUG\"}}" | grep -qE '"ok": *true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"session_id":"delegated","message":"follow default route"}' | grep -q 'mock-child'

# Empty selection means the current node. Slash commands stay local even on a relay.
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ROOT_URL/api/session" \
    -H 'Content-Type: application/json' -d '{"recipients":[],"message":"No checked recipients"}')" = 400
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"recipients":[],"message":"/status"}' | grep -q 'No local agent'
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"source":"default"}}}' | grep -qE '"ok": *true'
curl -sf -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"recipients":[],"message":"No checked recipients"}' | grep -q 'mock-v1'
curl -sf -X POST "$ROOT_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"source":""}}}' | grep -qE '"ok": *true'

# Reversed links may exist, but a delegation loop returns an error without reentering the daemon.
curl -sf -X POST "$CHILD_URL/connect" -H 'Content-Type: application/json' \
    -d "{\"node_id\":\"$ROOT_SLUG\",\"endpoint\":\"$ROOT_URL\"}" | grep -qE '"ok": *true'
curl -sf -X POST "$CHILD_URL/api/config" -H 'Content-Type: application/json' \
    -d "{\"config\":{\"delegate\":\"$ROOT_SLUG\"}}" | grep -qE '"ok": *true'
curl -s --max-time 5 -X POST "$ROOT_URL/api/session" -H 'Content-Type: application/json' \
    -d '{"message":"detect cycle"}' | grep -qi 'delegation loop'
# Route through an intermediate organizational node to an agent in a sub-unit.
"$COMMUNE" --new "$LEAF_SLUG" --port "$LEAF_PORT" --parent "127.0.0.1:$CHILD_PORT"
curl -sf -X POST "$LEAF_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"agent":{"endpoint":"mock://local","model":"mock-leaf"}}}' | grep -qE '"ok": *true'
curl -sf -X POST "$CHILD_URL/api/config" -H 'Content-Type: application/json' \
    -d "{\"config\":{\"delegate\":\"$LEAF_SLUG\"}}" | grep -qE '"ok": *true'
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

definition = call(root, "/api/tools/exec", {"tool": "agents.definition", "args": {"node": "e2e-child"}})
call(root, "/api/tools/exec", {
    "tool": "agents.edit", "args": {
        "node": "e2e-child", "revision": definition["revision"],
        "documents": {"instructions": "# Shared child instructions"},
    },
})
assert call(child, "/api/config")["instructions"] == "# Shared child instructions"

local = "markdown/only-here.txt"
call(leaf, "/api/files", {"action": "create_file", "path": local})
assert any(x["path"] == local for x in call(leaf, "/api/files")["entries"])
assert not any(x["path"] == local for x in call(root, "/api/files")["entries"])
PYTHON
"$COMMUNE" stop "$LEAF_SLUG"

curl -sf -X POST "$CHILD_URL/api/config" -H 'Content-Type: application/json' \
    -d '{"config":{"delegate":""}}' | grep -qE '"ok": *true'

"$COMMUNE" stop "$CHILD_SLUG"
curl -sf "$ROOT_URL/api/hierarchy" | python3 -c 'import json,sys; assert json.load(sys.stdin)["hierarchy"]["members"]["e2e-child"]["connected"] is False'
"$COMMUNE" start "$CHILD_SLUG"
curl -sf "$ROOT_URL/api/hierarchy" | python3 -c 'import json,sys; assert json.load(sys.stdin)["hierarchy"]["members"]["e2e-child"]["connected"] is True'

# Revoke child and verify /reconnect is blocked
curl -sf -X POST "$ROOT_URL/revoke" \
    -H "Content-Type: application/json" \
    -d "{\"node_id\":\"$CHILD_SLUG\",\"change\":{}}" | grep -qE '"ok": *true'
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

curl -sf -X POST "$ROOT_URL/api/config" -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"source":"default"}}}' | grep -qE '"ok": *true'
python3 - "$ROOT_URL" "$ROOT_DIR" "$COMMUNE" "$ROOT_SLUG" "$REPO_ROOT" <<'PY_TICKET'
import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

root, instance, commune, slug, repo_root = sys.argv[1:]
filename = "9999-e2e-temp-ticket.md"

def call(body=None, target=filename):
    url = root + "/api/tickets"
    request = Request(url + ("?id=" + target if body is None else ""),
                      data=None if body is None else json.dumps(dict(body, filename=target)).encode(),
                      headers={"Content-Type": "application/json"})
    try:
        with urlopen(request) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)

assert call({"action": "update", "assigned_to": "other-agent"})[0] == 200
assert call({"action": "run"})[0] == 403
ticket = call()[1]
assert '\n---\nauthor: "e2e"\nts: "' in ticket["content"]
legacy = (
    "\n\n### Comment (later | 2001-01-02 00:00:00)\nLater legacy comment"
    "\n\n### Comment (earlier | 2001-01-01 00:00:00)\nEarlier legacy comment\n"
)
assert call({"action": "update", "content": ticket["content"].rstrip() + legacy})[0] == 200
multiline = "First line\n---\n### Comment (inside | 2000-01-01)\n- [x] Comment checklist"
status, posted = call({"action": "comment", "author": 'A: "name"', "comment": multiline})
assert status == 200, posted
ticket = call()[1]
assert [c["author"] for c in ticket["comments"]] == ["earlier", "later", "e2e", 'A: "name"']
assert ticket["comments"][-1]["content"] == multiline
assert ticket["comments_count"] == 4 and ticket["progress"] == 50
source = ticket["content"].replace("other-agent", "root-mock")
source = source.replace("\n## Comments", '\n[call:ticket_artifact:{"path":"hello.jbo","content":"hello"}]\n\n## Comments', 1)
assert call({"action": "update", "content": source})[0] == 200
status, run = call({"action": "run"})
assert status == 200, run
saved = call()[1]
assert saved["status"] == "IN_PROGRESS"
assert saved["comments"][-1]["author"] == "root-mock"
assert "### Saved files\n\n- `hello.jbo`" in saved["comments"][-1]["content"]
old_response = "Agent run ticket-" + "0" * 32 + "\n\n" + json.dumps({
    "files": [{"path": "draft.jbo", "content": "draft"}, {"report": "Agent says it created the draft."}]
})
status, posted = call({"action": "comment", "author": "root-mock", "comment": old_response})
assert status == 200, posted
old_comment = next(c for c in posted["ticket"]["comments"] if c["content"] == old_response)
assert "### Agent-reported summary" in old_comment["display_content"]
assert "### File proposals\n\n- `draft.jbo`" in old_comment["display_content"]
assert "no confirmed file saves" in old_comment["display_content"]
assert (Path(instance) / "data/ticket-runs" / run["session_id"] / "hello.jbo").read_text() == "hello"
source = source.replace('[call:ticket_artifact:{"path":"hello.jbo","content":"hello"}]',
                        '[call:ticket_ask:{"question":"Which greeting should I use?"}]')
assert call({"action": "update", "content": source})[0] == 200
status, waiting = call({"action": "run"})
assert status == 200, waiting
question = waiting["pending_question"]
assert question["question"] == "Which greeting should I use?"
subprocess.run([commune, "restart", slug], check=True)
assert call()[1]["pending_question"] == question
with urlopen(root + "/api/inbox") as response:
    assert any(item["id"] == question["id"] for item in json.load(response)["ticket_questions"])
assert call({"action": "run"})[0] == 409
assert call({"action": "answer", "question_id": "stale", "answer": "coi"})[0] == 409
assert call({"action": "answer", "question_id": question["id"], "answer": " "})[0] == 400
source = call()[1]["content"].replace('[call:ticket_ask:{"question":"Which greeting should I use?"}]',
                                      '[call:ticket_artifact:{"path":"greeting.jbo","content":"coi"}]')
assert call({"action": "update", "content": source})[0] == 200
status, resumed = call({"action": "answer", "question_id": question["id"], "answer": "Use coi."})
assert status == 200, resumed
assert resumed["session_id"] == waiting["session_id"]
assert resumed["pending_question"] is None
assert call()[1]["pending_question"] is None
assert call({"action": "answer", "question_id": question["id"], "answer": "Duplicate"})[0] == 409
with urlopen(root + "/api/session?session_id=" + resumed["session_id"]) as response:
    assert any('"answer": "Use coi."' in turn["content"] for turn in json.load(response)["messages"])
with urlopen(root + "/api/inbox") as response:
    assert all(item["id"] != question["id"] for item in json.load(response)["ticket_questions"])
assert (Path(instance) / "data/ticket-runs" / resumed["session_id"] / "greeting.jbo").read_text() == "coi"

auto_filename = "9998-e2e-auto-resume.md"
assert not (Path(repo_root) / "tickets" / auto_filename).exists()
status, created = call({
    "action": "create", "filename": auto_filename, "title": "Automatic feedback resume",
    "assigned_to": "root-mock", "body": '[call:ticket_ask:{"question":"Can I proceed?"}]',
}, auto_filename)
assert status == 200, created
assert created["filename"] == auto_filename
assert (Path(repo_root) / "tickets" / auto_filename).is_file()

def wait_for_ticket(predicate, target=auto_filename):
    for _ in range(100):
        current = call(target=target)[1]
        if predicate(current):
            return current
        time.sleep(0.1)
    raise AssertionError("Ticket did not reach the expected state: " + str(current.get("job")))

status, planned = call({"action": "plan"}, auto_filename)
assert status == 202, planned
wait_for_ticket(lambda current: current["job"].get("phase") == "planned")
status, started = call({"action": "start"}, auto_filename)
assert status == 202, started
waiting_auto = wait_for_ticket(lambda current: current.get("pending_question") is not None
                               and current["job"].get("phase") == "waiting")
assert waiting_auto["pending_question"]["question"] == "Can I proceed?"
source = waiting_auto["content"].replace(
    '[call:ticket_ask:{"question":"Can I proceed?"}]', "Proceed with the current plan."
)
assert call({"action": "update", "content": source}, auto_filename)[0] == 200
status, posted = call({
    "action": "comment", "author": "e2e", "comment": "Yes, go ahead and proceed."
}, auto_filename)
assert status == 200 and posted.get("resumed") is True, posted
finished_auto = wait_for_ticket(lambda current: current.get("pending_question") is None
                                 and current["job"].get("phase") not in ("queued", "planning", "running", "waiting"))
assert finished_auto["job"]["phase"] == "blocked"
questions = json.loads((Path(instance) / "data/ticket-questions" / "9998-e2e-auto-resume.json").read_text())
assert questions["questions"][-1]["answer"] == "Yes, go ahead and proceed."

retry_filename = "9997-e2e-execute-plan.md"
assert not (Path(repo_root) / "tickets" / retry_filename).exists()
status, created = call({
    "action": "create", "filename": retry_filename, "title": "Execute planned steps",
    "assigned_to": "root-mock", "body": "__E2E_INTENTION_ONLY__",
}, retry_filename)
assert status == 200 and created["filename"] == retry_filename, created
status, planned = call({"action": "plan"}, retry_filename)
assert status == 202, planned
wait_for_ticket(lambda current: current["job"].get("phase") == "planned", retry_filename)
status, started = call({"action": "start"}, retry_filename)
assert status == 202, started
retried_run = wait_for_ticket(
    lambda current: current["job"].get("phase") in ("blocked", "finished"), retry_filename
)
assert all(step["status"] == "completed" for step in retried_run["job"]["steps"]), retried_run["job"]
assert all("after retry" in step.get("report", "") for step in retried_run["job"]["steps"])

def next_ticket(tail, title):
    status, result = call({"action": "make_next", "source": filename, "previous_ticket": tail,
                           "title": title, "body": "Verify the follow-up."})
    assert status == 200, result
    with (Path(instance).parent / "series-files").open("a") as cleanup:
        cleanup.write(result["filename"] + "\n")
    return result

original = call()[1]
first = next_ticket(original["series_tail"], "First follow-up")
assert first["ticket"]["assigned_to"] == original["assigned_to"]
assert first["ticket"]["priority"] == original["priority"]
assert first["ticket"]["depends_on"] == [original["series_tail"]]
assert call({"action": "make_next", "source": filename, "previous_ticket": original["series_tail"],
             "title": "Stale follow-up", "body": "This must not create a fork."})[0] == 409
assert call({"action": "run"}, first["filename"])[0] == 409
second = next_ticket(call()[1]["series_tail"], "Second follow-up")
assert [m["filename"] for m in call(target=first["filename"])[1]["series"]] == [
    filename, first["filename"], second["filename"]
]
status, completed = call({"action": "update", "status": "COMPLETE"})
assert status == 200, completed
assert [m["filename"] for m in call(target=second["filename"])[1]["series"]] == [
    completed["filename"], first["filename"], second["filename"]
]
assert call({"action": "run"}, first["filename"])[0] == 200

def wait_job(target, phase):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        status, ticket = call(target=target)
        if status == 404:
            time.sleep(0.05)
            continue
        if ticket.get("job", {}).get("phase") == phase:
            return ticket
        assert ticket.get("job", {}).get("phase") != "failed", ticket["job"]
        time.sleep(0.05)
    raise AssertionError(f"Ticket did not reach {phase}: {ticket.get('job')}")

target = first["filename"]
assert call({"action": "plan"}, target)[0] == 202
planned = wait_job(target, "planned")
assert [step["status"] for step in planned["job"]["steps"]] == ["pending", "pending"]
assert [step["estimate_percent"] for step in planned["job"]["steps"]] == [70, 30]
assert planned["job"]["progress"] == 0
with urlopen(root + "/api/tickets") as response:
    card = next(ticket for ticket in json.load(response)["tickets"] if ticket["filename"] == target)
assert card["progress"] == 0 and card["job"]["steps"][0]["estimate_percent"] == 70
assert call({"action": "plan", "instruction": "Revise the verification step."}, target)[0] == 202
wait_job(target, "planned")
assert call({"action": "start"}, target)[0] == 202
finished = wait_job(target, "blocked")
assert [step["status"] for step in finished["job"]["steps"]] == ["completed", "completed"]
assert finished["job"]["progress"] == 100
assert finished["pending_question"] is None
assert finished["status"] == "IN_PROGRESS"
assert call({"action": "update", "expected_content": planned["content"], "content": "Stale draft"}, target)[0] == 409


def api(path, payload=None):
    request = Request(root + path, headers={"Content-Type": "application/json"},
                      data=json.dumps(payload).encode() if payload is not None else None)
    try:
        with urlopen(request) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)

def tool(name, **args):
    return api("/api/tools/exec", {"tool": name, "args": args})

status, definition = tool("agents.definition", node="self")
assert status == 200, definition
assert definition["path"] == "shared/agents/e2e-root.json"
revision = definition["revision"]
assert tool("agents.edit", node="self", revision=revision, documents={"model": "forbidden"})[0] == 400
assert tool("agents.edit", node="self", revision=revision, documents={"soul": "# Shared behavior"})[0] == 200
assert tool("agents.edit", node="self", revision=revision, documents={"soul": "stale"})[0] == 409
assert api("/api/config")[1]["soul"] == "# Shared behavior"
listed = api("/api/files")[1]["shared"]["entries"]
assert any(entry["path"] == definition["path"] for entry in listed)
assert tool("fs.write", path="../compiler/blocked.jbo", content="refused")[0] == 403
program = str(Path(instance) / "markdown/projects/example/hello.jbo")
assert tool("fs.write", path=program, content=(
    'cpacu_sorcu libc "libc.so.6".\nbartu_fancu libc puts str -> i32.\n'
    'result = puts("coi rodo").\n'
))[0] == 200
status, executed = tool("jbo.run", path=program)
assert status == 200 and executed["stdout"].strip() == "coi rodo", executed

first_path = finished["filename"]
finish_source = finished["content"].replace(
    "Verify the follow-up.",
    'Verify the follow-up.\n\n[call:ticket_finish:{"summary":"Delivered the follow-up.","verification":"Verified the output."}]'
)
assert call({"action": "update", "content": finish_source}, first_path)[0] == 200
assert call({"action": "review"}, first_path)[0] == 202
complete_path = first_path.removesuffix(".md") + ".complete.md"
completed = wait_job(complete_path, "finished")
assert completed["status"] == "COMPLETE" and completed["progress"] == 100
assert completed["pending_question"] is None
assert "Verified the output." in completed["comments"][-1]["content"]
assert call(target=first_path)[0] == 404
assert call({"action": "run"}, second["filename"])[0] == 200

target = second["filename"]
source = call(target=target)[1]["content"]
marker = "[call:ticket_confirm:{}]"
marked = source.replace("Verify the follow-up.", "Verify the follow-up.\n\n" + marker)
assert call({"action": "update", "content": marked}, target)[0] == 200
status, result = call({"action": "run"}, target)
assert status == 200 and result["pending_question"]["kind"] == "confirm", result
confirmation = result["pending_question"]
assert confirmation["question"] == "Continue with the current plan?"
assert call({"action": "decline_continue", "question_id": "stale"}, target)[0] == 409
assert call({"action": "decline_continue", "question_id": confirmation["id"]}, target)[0] == 200
paused = call(target=target)[1]
assert paused["job"]["phase"] == "paused" and paused["pending_question"] is None
assert call({"action": "decline_continue", "question_id": confirmation["id"]}, target)[0] == 409
status, result = call({"action": "run"}, target)
assert status == 200 and result["pending_question"]["kind"] == "confirm", result
without_marker = call(target=target)[1]["content"].replace(marker, "")
assert call({"action": "update", "content": without_marker}, target)[0] == 200
assert call({"action": "start", "question_id": result["pending_question"]["id"],
             "answer": "Yes. Continue with the plan."}, target)[0] == 202
continued = wait_job(target, "blocked")
assert continued["job"]["progress"] == 100
assert continued["pending_question"] is None

trash = Path(commune).resolve().parent.parent / "tickets/.trash"
before = set(trash.glob("*/" + second["filename"]))
assert call({"action": "delete"}, second["filename"])[0] == 200
archived, = set(trash.glob("*/" + second["filename"])) - before
(Path(instance).parent / "deleted-ticket-archive").write_text(archived.parent.name + "\n")
assert "Second follow-up" in archived.read_text()
assert call(target=second["filename"])[0] == 404
assert all(t["filename"] != second["filename"] for t in api("/api/tickets")[1]["tickets"])
assert call({"action": "delete"}, second["filename"])[0] == 404

PY_TICKET
curl -sf -X POST "$ROOT_URL/api/config" -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"source":""}}}' | grep -qE '"ok": *true'

curl -sf -X POST "$ROOT_URL/api/rag/ingest" \
    -H "Content-Type: application/json" \
    -d '{"collection":"e2e","title":"JBO Spec","content":"Commune orchestrates heterogeneous JBO agents with replay-protected tool approvals."}' | grep -qE '"ok": *true'
curl -sf -X POST "$ROOT_URL/api/rag/search" \
    -H "Content-Type: application/json" \
    -d '{"query":"replay-protected tool approvals","mode":"hybrid"}' | grep -q 'JBO Spec'
rag_doc_id=$(curl -sf "$ROOT_URL/api/rag" | python3 -c 'import json,sys; print(next(d["id"] for d in json.load(sys.stdin)["documents"] if d["title"] == "JBO Spec"))')
curl -sf "$ROOT_URL/api/rag?doc_id=$rag_doc_id" | grep -q 'replay-protected tool approvals'
test "$(curl -s -o /dev/null -w '%{http_code}' "$ROOT_URL/api/rag?doc_id=missing")" = 404
curl -sf "$ROOT_URL/api/rag/export?format=sqlite&mode=embedded" | grep -q 'rag.sqlite'
curl -sf "$ROOT_URL/api/rag/export?format=json&mode=raw" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["ok"] and d["format"]=="json" and d["mode"]=="raw"; assert all("embedding" not in c for c in d["data"]["chunks"]); assert len(d["data"]["chunks"]) >= 1'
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
