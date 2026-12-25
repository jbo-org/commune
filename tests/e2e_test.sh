#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMMUNE="$REPO_ROOT/bin/commune"
SLUG="e2e-test-inst"
export COMMUNE_PORT=8787
BASE_URL="http://127.0.0.1:$COMMUNE_PORT"
INST_DIR="$HOME/.commune/instances/$SLUG"

cleanup() {
    "$COMMUNE" stop "$SLUG" >/dev/null 2>&1 || true
    rm -rf "$INST_DIR"
}
trap cleanup EXIT

echo "1. Creating instance $SLUG..."
"$COMMUNE" --new "$SLUG"

echo "2. Verifying workspace files..."
for f in commune.json SOUL.md INSTRUCTIONS.md PERSONA.md memory.json SCRATCHPAD.md; do
    test -f "$INST_DIR/$f"
done
test -d "$INST_DIR/data"

echo "3. Verifying /health, /, /app.js, /api/status..."
curl -sf "$BASE_URL/health" | grep -q '"status":200'
test "$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/")" = "200"
test "$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/app.js")" = "200"
curl -sf "$BASE_URL/api/status" | grep -q "\"instance\": \"$SLUG\""

echo "4. Configuring mock://local provider..."
curl -sf -X POST "$BASE_URL/api/config" \
    -H "Content-Type: application/json" \
    -d '{"config":{"agent":{"name":"e2e-agent","source":"default","provider":"deepinfra","model":"mock-model","endpoint":"mock://local","permissions":["fs.read:**","tickets.list:*"]}}}' \
    | grep -q '"ok": true'

echo "5. Sending conversation message..."
curl -sf -X POST "$BASE_URL/api/session" \
    -H "Content-Type: application/json" \
    -d '{"session_id":"s1","message":"Hello E2E"}' \
    | grep -q '\[mock:mock-model\] Received: Hello E2E'

echo "6. Restarting daemon and verifying conversation restoration..."
"$COMMUNE" restart "$SLUG"
curl -sf "$BASE_URL/api/session?session_id=s1" | grep -q 'Hello E2E'

echo "7. Testing authorized and unauthorized tool execution..."
curl -sf -X POST "$BASE_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d '{"tool":"tickets.list","args":{}}' | grep -q '"ok": true'
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/tools/exec" \
    -H "Content-Type: application/json" \
    -d '{"tool":"fs.write","args":{"path":"/tmp/x"}}')
test "$code" = "403"

echo "8. Testing hierarchy /connect, /revoke, /reconnect..."
curl -sf -X POST "$BASE_URL/connect" -H "Content-Type: application/json" -d '{"node_id":"child-1","depth":1}' | grep -q '"ok": true'
curl -sf -X POST "$BASE_URL/revoke" -H "Content-Type: application/json" -d '{"node_id":"child-1"}' | grep -q '"ok": true'
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/reconnect" -H "Content-Type: application/json" -d '{"node_id":"child-1"}')
test "$code" = "403"

echo "9. Stopping daemon..."
"$COMMUNE" stop "$SLUG"

echo "E2E_TEST_PASS"
