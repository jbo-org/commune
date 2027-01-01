#!/usr/bin/env bash
set -euo pipefail
WASM="${1:-web/jbo_vm.wasm}"
if [ ! -f "$WASM" ]; then
  echo "missing wasm file: $WASM" >&2
  exit 1
fi
HASH="$(openssl dgst -sha256 -binary "$WASM" | openssl base64 -A)"
echo "sha256-$HASH" > "${WASM}.sri"
echo "sha256-$HASH  $WASM"
