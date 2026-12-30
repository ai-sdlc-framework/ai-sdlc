#!/bin/bash
# Generated from ai-sdlc-plugin/hooks/question-gate.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
#
# AI-SDLC operator-question gate (PreToolUse, AskUserQuestion; AISDLC-1443).
#
# Delegates to the Node.js script. Kill switch: AI_SDLC_QUESTION_GATE=off.
#

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$SCRIPT_DIR/question-gate.js"

if [ ! -f "$SCRIPT" ]; then
  exit 0
fi

exec node "$SCRIPT"
