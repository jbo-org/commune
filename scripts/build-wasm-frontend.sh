#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JBO_BIN="${JBO_BIN:-$ROOT/../compiler/build/jbo}"
if [ ! -x "$JBO_BIN" ]; then
  echo "missing jbo binary: $JBO_BIN" >&2
  exit 1
fi
TMP="$ROOT/.jbo-build/commune_web.jbo"
mkdir -p "$ROOT/.jbo-build"
cat \
  "$ROOT/packages/web/dom.jbo" \
  "$ROOT/packages/web/events.jbo" \
  "$ROOT/packages/web/api.jbo" \
  "$ROOT/packages/web/state.jbo" \
  "$ROOT/packages/web/router.jbo" \
  "$ROOT/packages/web/render.jbo" \
  "$ROOT/packages/web/json_fmt.jbo" \
  "$ROOT/packages/web/wiki_reactive.jbo" \
  "$ROOT/packages/web/ui_kit.jbo" \
  "$ROOT/packages/web/view_chat.jbo" \
  "$ROOT/packages/web/view_tickets.jbo" \
  "$ROOT/packages/web/view_network.jbo" \
  "$ROOT/packages/web/view_knowledge.jbo" \
  "$ROOT/packages/web/view_wiki.jbo" \
  "$ROOT/packages/web/view_agents.jbo" \
  "$ROOT/packages/web/view_files.jbo" \
  "$ROOT/packages/web/view_settings.jbo" \
  > "$TMP"
"$JBO_BIN" --jbvm "$ROOT/web/commune_web.jbvm" "$TMP"
"$ROOT/scripts/wasm-sri.sh" "$ROOT/web/jbo_vm.wasm"
ls -lh "$ROOT/web/jbo_vm.wasm" "$ROOT/web/commune_web.jbvm"
