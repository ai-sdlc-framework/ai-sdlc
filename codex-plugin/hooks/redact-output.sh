#!/bin/bash
# Generated from ai-sdlc-plugin/hooks/redact-output.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
#
# AI-SDLC output redaction hook (PostToolUse, AISDLC-1975).
#

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$SCRIPT_DIR/redact-output.js"

if [ ! -f "$SCRIPT" ]; then
  exit 0
fi

exec node "$SCRIPT"
