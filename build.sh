#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_JBO_BIN="$REPO_ROOT/../compiler/build/jbo"
if [[ ! -x "$DEFAULT_JBO_BIN" ]] && command -v jbo >/dev/null 2>&1; then
    DEFAULT_JBO_BIN="$(command -v jbo)"
fi
JBO_BIN="${JBO_BIN:-$DEFAULT_JBO_BIN}"

if [[ ! -x "$JBO_BIN" ]]; then
    echo "Error: jbo compiler not found. Build ../compiler or set JBO_BIN." >&2
    exit 1
fi

"$JBO_BIN" build --manifest "$REPO_ROOT/jbo.package.json" "${1:-communed}"
if [[ "${1:-communed}" == "communed" && -x "$REPO_ROOT/scripts/build-wasm-frontend.sh" ]]; then
    JBO_BIN="$JBO_BIN" "$REPO_ROOT/scripts/build-wasm-frontend.sh" || true
fi
