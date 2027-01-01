#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${E2E_PORT:-18788}"
BASE="http://127.0.0.1:$PORT"
TDIR="$(mktemp -d /tmp/commune-wasm-e2e-XXXXXX)"
trap 'kill "${DPID:-}" 2>/dev/null || true; rm -rf "$TDIR"' EXIT

mkdir -p "$TDIR/content" "$TDIR/data" "$TDIR/tickets"
cat > "$TDIR/commune.json" <<EOF
{
  "node_id": "e2e-wasm",
  "host": "127.0.0.1",
  "port": $PORT,
  "agent": {
    "name": "primary-e2e",
    "permissions": ["git.merge:*", "files.*", "tickets.*"]
  }
}
EOF

echo "=== 1. Node/WASM unit & reactive suites ==="
(cd "$ROOT" && node tests/wasm_runtime_test.mjs)
(cd "$ROOT" && node tests/wasm_wiki_reactive_test.mjs)
(cd "$ROOT" && node tests/wasm_views_test.mjs)
(cd "$ROOT" && node tests/wiki_reactive_test.mjs)

echo "=== 2. Start isolated communed on :$PORT ==="
(cd "$ROOT" && COMMUNE_INSTANCE_DIR="$TDIR" COMMUNE_HOST=127.0.0.1 COMMUNE_PORT="$PORT" ./.jbo-build/communed > "$TDIR/daemon.log" 2>&1) &
DPID=$!
for _ in $(seq 1 30); do
  if curl -fsS "$BASE/health" >/dev/null 2>&1; then break; fi
  sleep 0.2
done

echo "=== 3. Verify static assets & MIME types ==="
check_asset() {
  local path="$1" expect_type="$2"
  local meta
  meta="$(curl -fsS -o /dev/null -w "%{http_code} %{content_type}" "$BASE$path")"
  echo "  $path -> $meta"
  [[ "$meta" == "200 $expect_type"* ]] || { echo "FAIL: $path expected 200 $expect_type, got $meta"; exit 1; }
}
check_asset "/" "text/html"
check_asset "/commune.css" "text/css"
check_asset "/jbo_vm.wasm" "application/wasm"
check_asset "/commune_web.jbvm" "application/octet-stream"
check_asset "/jbo_browser_host.js" "application/javascript"
check_asset "/jbo_boot.js" "application/javascript"
check_asset "/jbo_vm.wasm.sri" "text/plain"
check_asset "/wiki_reactive.js" "application/javascript"

echo "=== 4. Verify live SRI matches web/jbo_vm.wasm ==="
LIVE_SRI="$(curl -fsS "$BASE/jbo_vm.wasm.sri" | tr -d '\r\n')"
DISK_SRI="$(tr -d '\r\n' < "$ROOT/web/jbo_vm.wasm.sri")"
[[ "$LIVE_SRI" == "$DISK_SRI" ]] || { echo "FAIL: SRI mismatch ($LIVE_SRI vs $DISK_SRI)"; exit 1; }
echo "  SRI OK: $LIVE_SRI"

echo "=== 5. Verify content/ agent files & real git_rev ==="
FILES_JSON="$(curl -fsS "$BASE/api/files")"
for f in SOUL.md INSTRUCTIONS.md PERSONA.md SYSTEM_PROMPT.md; do
  echo "$FILES_JSON" | grep -q "\"path\":\"content/$f\"" || { echo "FAIL: missing content/$f"; exit 1; }
done
echo "$FILES_JSON" | grep -q '"git_rev":"[0-9a-f]\{7,\}"' || { echo "FAIL: missing real git_rev"; exit 1; }
echo "  All 4 agent files present with real Git short hashes"

echo "=== 6. Verify branch-first file edit & primary-agent merge ticket ==="
EDIT_JSON="$(curl -fsS -X POST "$BASE/api/files" -H 'Content-Type: application/json' \
  -d '{"action":"write_file","actor":"alice","path":"content/INSTRUCTIONS.md","content":"# E2E updated\n"}')"
echo "$EDIT_JSON" | grep -q '"merge_status":"merged"' || { echo "FAIL: edit did not merge: $EDIT_JSON"; exit 1; }
echo "$EDIT_JSON" | grep -q '"assigned":"primary-e2e"' || { echo "FAIL: wrong assignee: $EDIT_JSON"; exit 1; }
echo "  Branch-first edit merged cleanly by primary-e2e"

echo "=== 7. Verify Wiki 3-column Row + variable expansion ==="
WIKI_JSON="$(curl -fsS -X POST "$BASE/api/wiki" -H 'Content-Type: application/json' \
  -d '{"action":"save","slug":"e2e-cols","title":"E2E","data":{"app":"Commune"},"blocks":[{"type":"columns","columns":[{"text":"One {{app}}"},{"text":"Two"},{"text":"Three"}]}]}')"
echo "$WIKI_JSON" | grep -q 'repeat(3, minmax(0, 1fr))' || { echo "FAIL: missing 3-col grid: $WIKI_JSON"; exit 1; }
echo "$WIKI_JSON" | grep -q 'One Commune' || { echo "FAIL: var not expanded: $WIKI_JSON"; exit 1; }
echo "  3-column wiki row + {{app}} expansion verified"

echo "=== 8. Verify Tickets CRUD ==="
CR="$(curl -fsS -X POST "$BASE/api/tickets" -H 'Content-Type: application/json' \
  -d '{"action":"create","title":"E2E Ticket","priority":"HIGH","body":"hello"}')"
echo "  create: $CR"
echo "$CR" | grep -q '"ok":true'
curl -fsS -X POST "$BASE/api/tickets" -H 'Content-Type: application/json' \
  -d '{"action":"update","filename":"e2e-ticket.md","content":"# E2E Ticket\n\n**Status:** COMPLETE\n**Priority:** LOW\n\nupdated\n"}' | grep -q '"ok":true'
curl -fsS -X POST "$BASE/api/tickets" -H 'Content-Type: application/json' \
  -d '{"action":"comment","filename":"e2e-ticket.md","author":"alice","comment":"shipped"}' | grep -q '"ok":true'
GET_T="$(curl -fsS "$BASE/api/tickets?follow_rename=1&id=e2e-ticket.md")"
echo "$GET_T" | grep -q '"status":"COMPLETE"' || { echo "FAIL: ticket status mismatch: $GET_T"; exit 1; }
echo "$GET_T" | grep -q 'shipped' || { echo "FAIL: ticket comment missing: $GET_T"; exit 1; }
curl -fsS -X POST "$BASE/api/tickets" -H 'Content-Type: application/json' \
  -d '{"action":"delete","filename":"e2e-ticket.md"}' | grep -q '"ok":true'
CODE="$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/tickets?id=e2e-ticket.md")"
[[ "$CODE" == "404" ]] || { echo "FAIL: expected 404 after delete, got $CODE"; exit 1; }
echo "  Tickets create/update/comment/get/delete/404 verified"

echo ""
echo "=== W-26 FULL E2E SUITE PASSED! ==="
