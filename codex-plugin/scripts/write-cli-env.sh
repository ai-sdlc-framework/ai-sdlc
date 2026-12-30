#!/usr/bin/env bash
# Generated from ai-sdlc-plugin/scripts/write-cli-env.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
# AISDLC-1714: Claude Code keeps no shell variables between Bash calls. Resolve the
# pipeline-cli bin once and persist it, so every later command block can start with
#   . .ai-sdlc/dispatch/cli-env.sh
# Writes PIPELINE_CLI_BIN, PLUGIN_SCRIPTS_DIR and BOARD_DIR (shell-quoted) to
# <cwd>/.ai-sdlc/dispatch/cli-env.sh (untracked) and prints that path.
# Runs on bash 3.2; the written file is plain assignments, valid in bash and zsh.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -z "${PIPELINE_CLI_BIN:-}" ]; then
  PIPELINE_CLI_BIN="$(bash "$here/resolve-pipeline-cli.sh")" || {
    echo "ERROR: cannot resolve @ai-sdlc/pipeline-cli; export PIPELINE_CLI_BIN=/path/to/pipeline-cli/bin" >&2
    exit 1
  }
fi
BOARD_DIR="${AI_SDLC_DISPATCH_BOARD_DIR:-$(pwd)/.ai-sdlc/dispatch}"
out="$(pwd)/.ai-sdlc/dispatch/cli-env.sh"
mkdir -p "$(dirname "$out")" || exit 1
tmp="$out.$$"
{
  printf 'PIPELINE_CLI_BIN=%q\n' "$PIPELINE_CLI_BIN"
  printf 'PLUGIN_SCRIPTS_DIR=%q\n' "$here"
  printf 'BOARD_DIR=%q\n' "$BOARD_DIR"
} >"$tmp" && mv "$tmp" "$out" || exit 1
printf '%s\n' "$out"
