#!/bin/bash
#
# AI-SDLC recommendation gate (Stop; AISDLC-1798).
# Must never delay or fail a session: every error path exits 0.
#

SCRIPT_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd)" || exit 0
SCRIPT="$SCRIPT_DIR/recommendation-gate.js"

if [ ! -f "$SCRIPT" ]; then
  exit 0
fi

node "$SCRIPT" 2>/dev/null || true
exit 0
