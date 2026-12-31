#!/usr/bin/env bash
# Generated from ai-sdlc-plugin/scripts/codex-execute.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
# AISDLC-1920 (RFC-0074): start the Codex driver. Usage: codex-execute.sh <task-id>
# Run it outside every sandbox. Bash 3.2 safe.
set -u
[ -n "${1:-}" ] || { echo "usage: codex-execute.sh <task-id>" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
PIPELINE_CLI_BIN=$(bash "$here/choose-pipeline-cli-bin.sh") || exit 1
export CLAUDE_PLUGIN_DIR="$here/.."
exec node "$PIPELINE_CLI_BIN/ai-sdlc-pipeline.mjs" codex-run --task "$1"
