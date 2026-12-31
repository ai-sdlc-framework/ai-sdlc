#!/bin/bash
#
# AI-SDLC Codex SessionStart hook (AISDLC-1921): the second witness of a Codex
# review. Delegates to codex-session-start.js.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$SCRIPT_DIR/codex-session-start.js"

if [ ! -f "$SCRIPT" ]; then
  exit 0
fi

exec node "$SCRIPT"
