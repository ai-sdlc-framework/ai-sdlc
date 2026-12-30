#!/usr/bin/env bash
# Generated from ai-sdlc-plugin/scripts/lib/codex-runtime-dir.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
# AISDLC-1918: where a Codex plugin keeps its runtime dependencies. Sourced by
# install-runtime-deps.sh, mcp-server-launcher.sh and resolve-pipeline-cli.sh.
#
# Codex fingerprints the plugin folder before it runs a hook. A node_modules
# folder in it makes Codex skip EVERY hook of the plugin, so nothing may be
# installed there.
#
# codex_runtime_dir <plugin dir>: prints a folder outside the plugin folder and
# copies plugin.json into it. The folder is keyed by the content of plugin.json,
# so a plugin update with other pins installs afresh.
codex_runtime_dir() {
  local plugin_dir="$1" key dir
  key="$(cksum <"$plugin_dir/plugin.json" | cut -d' ' -f1)"
  [ -n "$key" ] || return 1
  dir="${CODEX_HOME:-$HOME/.codex}/ai-sdlc-runtime/$key"
  mkdir -p "$dir" && cp "$plugin_dir/plugin.json" "$dir/plugin.json" || return 1
  printf '%s' "$dir"
}
