#!/usr/bin/env bash
# Generated from ai-sdlc-plugin/scripts/resolve-pipeline-cli.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
# AISDLC-272: Resolve the pipeline-cli bin directory across all install topologies.
#
# Outputs the resolved PIPELINE_CLI_BIN path to stdout (no trailing newline).
# Exits 0 on success, 1 when no usable install is found.
#
# Resolution order (first match wins):
#
#   0. AISDLC-716: the current repository contains the pipeline-cli workspace
#      package itself (dogfood) → use THAT repo's build, never the plugin cache:
#      the main checkout's pipeline-cli (dist present and not older than src),
#      else the worktree's; a missing or stale build is rebuilt (AISDLC-1001), and a
#      failed build exits 1; there is no cache fallback for this topology. Adopter repos have no such workspace and skip
#      this step entirely. AISDLC-791: when the main checkout has the hierarchy
#      source (src/hierarchy/up.ts) its dist/hierarchy/up.js must exist and be at
#      least as new, or the script exits 1 with the build command: a worktree's
#      older build must never launch sessions. The chosen dist's mtime and the
#      commit the checkout is on are printed to stderr.
#
#   1. CLAUDE_PLUGIN_DIR set + node_modules/@ai-sdlc/pipeline-cli/bin exists
#      → Standard marketplace install with bundled deps. Use it.
#
#   2. CLAUDE_PLUGIN_DIR set + node_modules missing
#      → Broken/incomplete install. Try to self-heal via install-runtime-deps.sh,
#        then retry. If self-heal fails, fall through.
#
#   3. CLAUDE_PLUGIN_ROOT set (text Claude Code substitutes; not exported to the Bash tool) + node_modules exists
#      → Use CLAUDE_PLUGIN_ROOT as the install dir (same directory, different var).
#
#   4. Plugin cache probe: ~/.claude/plugins/cache/<marketplace>/ai-sdlc/<version>/
#      → Walk all marketplace caches, find the highest installed version that has
#        node_modules/@ai-sdlc/pipeline-cli/bin. Use it.
#
#   5. Monorepo dogfood fallback: $(pwd)/pipeline-cli/bin
#      → Works when run from within the ai-sdlc monorepo. Fails in adopter projects.
#
#   AISDLC-1271: topologies 1, 3 and the self-location fallback also compare the
#   installed version of each exact-pinned runtimeDependencies entry to plugin.json
#   (local files only). A mismatch self-heals; if it persists the script exits 1
#   naming the package, installed version, pin and directory.
#
#   6. Nothing found → print actionable error to stderr, exit 1.
#
# Usage (called from execute.md path-resolution preamble):
#
#   PIPELINE_CLI_BIN=$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh") || exit 1
#
# Flags (AISDLC-988, AISDLC-1001):
#   --strict  (or AI_SDLC_RESOLVE_STRICT=1) accepted for compatibility. Inside a repo
#             that ships pipeline-cli/src the resolver now ALWAYS builds a missing or
#             stale repo build once (ensure-pipeline-cli-built.sh) and never falls
#             back to the plugin cache; a failed build exits 1 with the build error.
#             The plugin-cache fallback remains only for consumer repos.
#
# Environment variables read:
#   CLAUDE_PLUGIN_DIR  — set by Claude Code harness for marketplace installs
#   CLAUDE_PLUGIN_ROOT — not exported to the Bash tool; may be set by a caller (same dir as CLAUDE_PLUGIN_DIR
#                         when both are set)
#
# The script is idempotent and safe to call multiple times.

set -euo pipefail

# AISDLC-1389: the script never exits non-zero without an `ERROR —` line on stderr.
# Every failure path calls _error; the EXIT trap is the safety net for any path that
# does not (a `set -e` abort, a future `exit 1`), naming the exit code and the line
# of the last failed command.
_ERROR_SAID=""
_FAILED_LINE=""
_error() {
  echo "resolve-pipeline-cli.sh: ERROR — $*" >&2
  _ERROR_SAID=1
}
trap '_FAILED_LINE=$LINENO' ERR
trap '_rc=$?; if [ "$_rc" -ne 0 ] && [ -z "$_ERROR_SAID" ]; then echo "resolve-pipeline-cli.sh: ERROR — exited $_rc without a diagnostic${_FAILED_LINE:+ (last failed command at line $_FAILED_LINE)}; rerun with: bash -x \"${BASH_SOURCE[0]}\"" >&2; fi' EXIT

STRICT="${AI_SDLC_RESOLVE_STRICT:-}"
for arg in "$@"; do
  [ "$arg" = "--strict" ] && STRICT=1
done

PIPELINE_CLI_REL="node_modules/@ai-sdlc/pipeline-cli/bin"

# AISDLC-557: derive the plugin dir from THIS script's own on-disk location,
# for use as a last-resort self-heal fallback (topology 4.5 below) when
# neither CLAUDE_PLUGIN_DIR nor CLAUDE_PLUGIN_ROOT is set. Only meaningful
# when this script lives at "<plugin-dir>/scripts/resolve-pipeline-cli.sh"
# (the layout every install topology uses); leaves SELF_PLUGIN_DIR empty
# otherwise so the fallback is a clean no-op.
SELF_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF_PLUGIN_DIR=""
if [ "$(basename "$SELF_SCRIPT_DIR")" = "scripts" ]; then
  SELF_PLUGIN_DIR="$(dirname "$SELF_SCRIPT_DIR")"
fi

# Helper: check if a candidate bin dir is usable (has at least one cli-*.mjs).
_is_usable() {
  local candidate="$1"
  [ -d "$candidate" ] && ls "$candidate"/cli-*.mjs &>/dev/null 2>&1
}

# AISDLC-385: also check for plugin-mcp-server bundle. Self-heal should
# trigger if EITHER dep is missing (not just pipeline-cli). Otherwise an
# upgrade where pipeline-cli is already installed but mcp-server is not
# (e.g. operator ran `pnpm clean` then resumed without `npm install`)
# leaves the MCP server silently unreachable at Claude Code startup.
_mcp_usable() {
  local plugin_dir="$1"
  [ -f "$plugin_dir/node_modules/@ai-sdlc/plugin-mcp-server/dist/bin.js" ]
}

# Combined self-heal trigger: returns 0 (needs heal) if pipeline-cli OR
# mcp-server is missing in the plugin dir.
#
# AISDLC-580 review follow-up (round 2): this gate is PURE FILE-EXISTENCE by
# design — it runs on effectively every /ai-sdlc command invocation, so it
# must stay a filesystem stat, not a network call. An earlier revision of
# this fix wired in the shared check-stale-runtime-deps.mjs version check
# here too (mirroring install-runtime-deps.sh and session-start.js), but
# that added 1-3 `npm view` network round-trips to EVERY command — up to
# ~6s of added latency per invocation when offline/slow, an unacceptable
# regression for a script on this hot path. The version-aware self-heal
# already runs ONCE PER SESSION in hooks/session-start.js (which IS the
# sanctioned place for the network check — session start already tolerates
# multi-second one-time cost) and install-runtime-deps.sh's own convergence
# check remains the source of truth for the manual/self-heal invocation
# path. Per-command network checks here would be redundant with both and
# slow — removed.
_deps_complete() {
  local plugin_dir="$1"
  _is_usable "$plugin_dir/$PIPELINE_CLI_REL" && _mcp_usable "$plugin_dir" && [ -z "$(_pin_mismatch "$plugin_dir")" ]
}

# AISDLC-1271: the installed version of every runtimeDependencies entry with an
# EXACT pin must equal that pin. Local files only (plugin.json + each installed
# package.json): no network, so it is safe on this hot path. Prints
# "<package> <installed> <pin>" for the first mismatch, nothing when all match.
# A range pin, a missing plugin.json, an unreadable package.json or a missing node
# skips the comparison (the existence checks above stay the only gate).
_pin_mismatch() {
  local plugin_dir="$1"
  command -v node >/dev/null 2>&1 || return 0
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const dir = process.argv[1];
    const exact = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
    let deps;
    try {
      const manifest = path.join(dir, ".claude-plugin", "plugin.json");
      const file = fs.existsSync(manifest) ? manifest : path.join(dir, "plugin.json");
      deps = JSON.parse(fs.readFileSync(file, "utf-8")).runtimeDependencies;
    } catch { process.exit(0); }
    if (!deps || typeof deps !== "object") process.exit(0);
    for (const [name, pin] of Object.entries(deps)) {
      if (typeof pin !== "string" || !exact.test(pin)) continue;
      let installed;
      try {
        installed = JSON.parse(fs.readFileSync(path.join(dir, "node_modules", name, "package.json"), "utf-8")).version;
      } catch { continue; }
      if (typeof installed === "string" && installed !== pin) {
        process.stdout.write(name + " " + installed + " " + pin);
        process.exit(0);
      }
    }
  ' "$plugin_dir" 2>/dev/null || true
}

_note_mismatch() {
  local mm
  mm="$(_pin_mismatch "$1")"
  [ -z "$mm" ] || echo "resolve-pipeline-cli.sh: runtime dependency out of date in $1 ($mm: package installed pin) — running self-heal" >&2
}

# AISDLC-1271: after a self-heal attempt, a directory that still holds a mismatched
# runtime dependency is never used: print package, installed version, pin and
# directory, then exit 1 (no bin path on stdout).
_exit_if_mismatch() {
  local plugin_dir="$1" mm
  mm="$(_pin_mismatch "$plugin_dir")"
  [ -z "$mm" ] && return 0
  set -- $mm
  _error "$1 is installed at version $2 but plugin.json pins $3 in $plugin_dir; self-heal did not converge. Run: bash \"$plugin_dir/scripts/install-runtime-deps.sh\" \"$plugin_dir\""
  exit 1
}

# ── Topology 0 (AISDLC-716): the repo's own pipeline-cli build ──────────────
# A fix merged to main must be visible to executor sessions without waiting for
# a plugin release, so inside a repo that ships the pipeline-cli workspace the
# repo's own build beats the plugin cache. Everything diagnostic goes to stderr;
# stdout stays path-only. Never fails the script (safe under set -e).
# AISDLC-1389: a workspace ships the sources (pipeline-cli/src). A vendored package copy
# (package.json + bin, no src) is an adopter install: ensure-pipeline-cli-built.sh exits 2
# for it ("the caller keeps its own fallback"), so it must not enter this branch.
_is_pipeline_cli_workspace() {
  local pkg="$1/pipeline-cli/package.json"
  [ -d "$1/pipeline-cli/src" ] && [ -f "$pkg" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"@ai-sdlc/pipeline-cli"' "$pkg"
}

# 0 when pipeline-cli/dist exists and no source file is newer than its newest output.
_repo_build_fresh() {
  local cli="$1/pipeline-cli" newest
  [ -d "$cli/dist" ] || return 1
  newest="$(find "$cli/dist" -type f -print0 2>/dev/null | xargs -0 ls -t 2>/dev/null | head -1 || true)"
  [ -n "$newest" ] || return 1
  [ -z "$(find "$cli/src" "$cli/package.json" -type f \( -name '*.ts' -o -name package.json \) ! -name '*.test.ts' -newer "$newest" -print -quit 2>/dev/null)" ]
}

# AISDLC-791: portable mtime (BSD stat, then GNU stat) of a path, for the diagnostic line.
_mtime() {
  # GNU stat first: on GNU, `stat -f` succeeds but prints filesystem status, not an mtime.
  local epoch
  if epoch="$(stat -c '%Y' "$1" 2>/dev/null)" && [ -n "$epoch" ]; then
    date -u -d "@$epoch" '+%Y-%m-%dT%H:%M:%S' 2>/dev/null || echo "$epoch"
  else
    stat -f '%Sm' -t '%Y-%m-%dT%H:%M:%S' "$1" 2>/dev/null || echo unknown
  fi
}

REPO_WORKTREE_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -n "$REPO_WORKTREE_ROOT" ] && _is_pipeline_cli_workspace "$REPO_WORKTREE_ROOT"; then
  REPO_MAIN_ROOT=""
  GIT_COMMON="$(git rev-parse --git-common-dir 2>/dev/null || true)"
  if [ -n "$GIT_COMMON" ]; then
    GIT_COMMON="$(cd "$GIT_COMMON" 2>/dev/null && pwd || true)"
    [ "$(basename "$GIT_COMMON")" = ".git" ] && REPO_MAIN_ROOT="$(dirname "$GIT_COMMON")"
  fi
  REBUILD_HINT="run: pnpm --filter @ai-sdlc/pipeline-cli build"
  # AISDLC-1001: a missing or stale repo build is built here (once), never replaced by
  # the plugin cache; a failed build exits 1 with the build error line.
  ENSURE_BUILT="$SELF_SCRIPT_DIR/ensure-pipeline-cli-built.sh"
  # AISDLC-1024: the pipeline hotfix lane pins the build. AI_SDLC_PIPELINE_REF=<sha>
  # builds (or reuses) pipeline-cli at that commit in a detached scratch worktree under
  # <main>/.ai-sdlc/pipeline-builds/<sha>/ (outside .worktrees/) and prints that bin.
  # Unset keeps the default: this repo's HEAD build.
  if [ -n "${AI_SDLC_PIPELINE_REF:-}" ]; then
    ANCHOR="${REPO_MAIN_ROOT:-$REPO_WORKTREE_ROOT}"
    FULL_REF="$(git -C "$ANCHOR" rev-parse --verify "${AI_SDLC_PIPELINE_REF}^{commit}" 2>/dev/null || true)"
    if [ -z "$FULL_REF" ]; then
      _error "AI_SDLC_PIPELINE_REF=$AI_SDLC_PIPELINE_REF is not a commit in $ANCHOR; unset it to use HEAD"
      exit 1
    fi
    PIN_DIR="$ANCHOR/.ai-sdlc/pipeline-builds/$FULL_REF"
    if [ ! -d "$PIN_DIR/pipeline-cli" ]; then
      mkdir -p "$ANCHOR/.ai-sdlc/pipeline-builds"
      git -C "$ANCHOR" worktree prune >&2 2>&1 || true
      if ! git -C "$ANCHOR" worktree add --detach "$PIN_DIR" "$FULL_REF" >&2 2>&1; then
        _error "could not create the scratch worktree $PIN_DIR for $FULL_REF"
        exit 1
      fi
    fi
    if [ ! -d "$PIN_DIR/node_modules" ]; then
      echo "resolve-pipeline-cli.sh: installing dependencies for pinned build $FULL_REF" >&2
      if ! (cd "$PIN_DIR" && pnpm install --frozen-lockfile >&2); then
        _error "pnpm install failed in $PIN_DIR"
        exit 1
      fi
    fi
    bash "$ENSURE_BUILT" "$PIN_DIR" >&2 || { _error "pinned build at $FULL_REF failed"; exit 1; }
    echo "resolve-pipeline-cli.sh: using PINNED pipeline-cli build $FULL_REF ($PIN_DIR/pipeline-cli) from AI_SDLC_PIPELINE_REF, not HEAD" >&2
    printf '%s' "$PIN_DIR/pipeline-cli/bin"
    exit 0
  fi
  for BUILD_ROOT in "$REPO_MAIN_ROOT" "$REPO_WORKTREE_ROOT"; do
    [ -n "$BUILD_ROOT" ] && _is_pipeline_cli_workspace "$BUILD_ROOT" || continue
    # Build the first checkout that exists; the main checkout wins when it is a workspace.
    ENSURE_RC=0
    bash "$ENSURE_BUILT" "$BUILD_ROOT" >&2 || ENSURE_RC=$?
    [ "$ENSURE_RC" -eq 0 ] && break
    # AISDLC-1389: this exit used to print nothing of its own and relied on the child's stderr.
    _error "ensure-pipeline-cli-built.sh exited $ENSURE_RC for $BUILD_ROOT/pipeline-cli; the repo build is unusable and the plugin install is never used here. $REBUILD_HINT"
    exit 1
  done
  # AISDLC-791: a main checkout that ships the hierarchy source must hold a build of it.
  if [ -n "$REPO_MAIN_ROOT" ] && _is_pipeline_cli_workspace "$REPO_MAIN_ROOT" \
    && [ -f "$REPO_MAIN_ROOT/pipeline-cli/src/hierarchy/up.ts" ]; then
    MAIN_UP_JS="$REPO_MAIN_ROOT/pipeline-cli/dist/hierarchy/up.js"
    if [ ! -f "$MAIN_UP_JS" ] || [ "$REPO_MAIN_ROOT/pipeline-cli/src/hierarchy/up.ts" -nt "$MAIN_UP_JS" ]; then
      _error "the main checkout's build at $REPO_MAIN_ROOT/pipeline-cli/dist/hierarchy/up.js is missing or older than src/hierarchy/up.ts; a build that old would start hierarchy sessions without the launch env the lease-push hook requires. In $REPO_MAIN_ROOT $REBUILD_HINT"
      exit 1
    fi
  fi
  REPO_WARN=""
  for entry in "main checkout:$REPO_MAIN_ROOT" "worktree:$REPO_WORKTREE_ROOT"; do
    LABEL="${entry%%:*}"
    ROOT="${entry#*:}"
    [ -n "$ROOT" ] || continue
    [ "$LABEL" = "main checkout" ] && [ "$ROOT" = "$REPO_WORKTREE_ROOT" ] && continue
    _is_pipeline_cli_workspace "$ROOT" || continue
    if _is_usable "$ROOT/pipeline-cli/bin" && _repo_build_fresh "$ROOT"; then
      echo "resolve-pipeline-cli.sh: using this repo's own pipeline-cli build ($LABEL: $ROOT/pipeline-cli), not the plugin cache" >&2
      BUILT_FILE="$ROOT/pipeline-cli/dist/hierarchy/up.js"
      [ -f "$BUILT_FILE" ] || BUILT_FILE="$ROOT/pipeline-cli/dist"
      echo "resolve-pipeline-cli.sh: dist mtime $(_mtime "$BUILT_FILE"); checkout HEAD $(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)" >&2
      printf '%s' "$ROOT/pipeline-cli/bin"
      exit 0
    fi
    REPO_WARN="${REPO_WARN:+$REPO_WARN; }$LABEL build at $ROOT/pipeline-cli is missing or older than its sources"
  done
  # AISDLC-1001: the monorepo never runs on the plugin-cache CLI.
  _error "${REPO_WARN:-the repo pipeline-cli build is unusable}; refusing to fall back to the plugin install. $REBUILD_HINT"
  exit 1
fi

# ── Codex plugin (AISDLC-1918) ──────────────────────────────────────────────
# Its dependencies live outside the plugin folder, and no Claude Code install is
# used in their place: the plugin's own pins apply.
if [ -n "$SELF_PLUGIN_DIR" ] && [ -f "$SELF_PLUGIN_DIR/.codex-plugin/plugin.json" ]; then
  . "$SELF_SCRIPT_DIR/lib/codex-runtime-dir.sh"
  RUNTIME_DIR="$(codex_runtime_dir "$SELF_PLUGIN_DIR")"
  if ! _deps_complete "$RUNTIME_DIR"; then
    bash "$SELF_SCRIPT_DIR/install-runtime-deps.sh" "$SELF_PLUGIN_DIR" >&2 || true
  fi
  if _deps_complete "$RUNTIME_DIR"; then
    printf '%s' "$RUNTIME_DIR/$PIPELINE_CLI_REL"
    exit 0
  fi
  _error "the runtime dependencies in $RUNTIME_DIR are missing or differ from the plugin pins. Run: bash \"$SELF_SCRIPT_DIR/install-runtime-deps.sh\" \"$SELF_PLUGIN_DIR\""
  exit 1
fi

# ── Topology 1: CLAUDE_PLUGIN_DIR set + deps bundled ────────────────────────
if [ -n "${CLAUDE_PLUGIN_DIR:-}" ]; then
  CANDIDATE="$CLAUDE_PLUGIN_DIR/$PIPELINE_CLI_REL"
  # AISDLC-385: fast-path requires BOTH pipeline-cli AND mcp-server present.
  if _deps_complete "$CLAUDE_PLUGIN_DIR"; then
    printf '%s' "$CANDIDATE"
    exit 0
  fi

  # ── Topology 2: CLAUDE_PLUGIN_DIR set + deps missing (broken install) ─────
  # Attempt self-heal: run install-runtime-deps.sh if it ships with the plugin.
  # AISDLC-385: triggers when EITHER pipeline-cli OR mcp-server is missing.
  SELF_HEAL_SCRIPT="$CLAUDE_PLUGIN_DIR/scripts/install-runtime-deps.sh"
  if [ -f "$SELF_HEAL_SCRIPT" ]; then
    MISSING="pipeline-cli"
    _is_usable "$CANDIDATE" && MISSING="plugin-mcp-server"
    echo "resolve-pipeline-cli.sh: @ai-sdlc/$MISSING missing in $CLAUDE_PLUGIN_DIR — attempting self-heal..." >&2
    _note_mismatch "$CLAUDE_PLUGIN_DIR"
    if bash "$SELF_HEAL_SCRIPT" "$CLAUDE_PLUGIN_DIR" >&2 || { _exit_if_mismatch "$CLAUDE_PLUGIN_DIR"; false; }; then
      _exit_if_mismatch "$CLAUDE_PLUGIN_DIR"
      if _deps_complete "$CLAUDE_PLUGIN_DIR"; then
        echo "resolve-pipeline-cli.sh: self-heal succeeded" >&2
        printf '%s' "$CANDIDATE"
        exit 0
      fi
    fi
    echo "resolve-pipeline-cli.sh: self-heal did not produce a complete install — continuing fallback chain" >&2
  fi
fi

# ── Topology 3: CLAUDE_PLUGIN_ROOT set (text Claude Code substitutes; not exported to the Bash tool) ─────
if [ -n "${CLAUDE_PLUGIN_ROOT:-}" ]; then
  CANDIDATE="$CLAUDE_PLUGIN_ROOT/$PIPELINE_CLI_REL"
  # AISDLC-385: fast-path requires BOTH pipeline-cli AND mcp-server present.
  if _deps_complete "$CLAUDE_PLUGIN_ROOT"; then
    printf '%s' "$CANDIDATE"
    exit 0
  fi

  # CLAUDE_PLUGIN_ROOT is set but deps are missing — try self-heal here too.
  # AISDLC-385: triggers when EITHER pipeline-cli OR mcp-server is missing.
  SELF_HEAL_SCRIPT="$CLAUDE_PLUGIN_ROOT/scripts/install-runtime-deps.sh"
  if [ -f "$SELF_HEAL_SCRIPT" ]; then
    MISSING="pipeline-cli"
    _is_usable "$CANDIDATE" && MISSING="plugin-mcp-server"
    echo "resolve-pipeline-cli.sh: @ai-sdlc/$MISSING missing in $CLAUDE_PLUGIN_ROOT — attempting self-heal..." >&2
    _note_mismatch "$CLAUDE_PLUGIN_ROOT"
    if bash "$SELF_HEAL_SCRIPT" "$CLAUDE_PLUGIN_ROOT" >&2 || { _exit_if_mismatch "$CLAUDE_PLUGIN_ROOT"; false; }; then
      _exit_if_mismatch "$CLAUDE_PLUGIN_ROOT"
      if _deps_complete "$CLAUDE_PLUGIN_ROOT"; then
        echo "resolve-pipeline-cli.sh: self-heal (CLAUDE_PLUGIN_ROOT) succeeded" >&2
        printf '%s' "$CANDIDATE"
        exit 0
      fi
    fi
  fi
fi

# ── Topology 4: Plugin cache probe ──────────────────────────────────────────
# Walk ~/.claude/plugins/cache/<marketplace>/ai-sdlc/<version>/
CACHE_ROOT="${HOME}/.claude/plugins/cache"

# AISDLC-1327: ask the install entry of this project first. The registry
# records per project which version runs; the cache walk below is the last resort.
REGISTRY_FILE="${HOME}/.claude/plugins/installed_plugins.json"
REGISTRY_INSTALL=""
if [ -f "$REGISTRY_FILE" ] && command -v node >/dev/null 2>&1; then
  REGISTRY_INSTALL="$(node -e '
    const fs = require("fs"), path = require("path");
    try {
      const reg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const dir = path.resolve(process.argv[2]);
      let best, user;
      for (const [k, list] of Object.entries(reg.plugins || {})) {
        if (!k.startsWith("ai-sdlc@") || !Array.isArray(list)) continue;
        for (const e of list) {
          if (!e || typeof e.installPath !== "string") continue;
          if ((e.scope === "project" || e.scope === "local") && typeof e.projectPath === "string") {
            const base = path.resolve(e.projectPath);
            const inside = dir === base || dir.startsWith(base.endsWith("/") ? base : base + "/");
            if (inside && (!best || path.resolve(best.projectPath).length < base.length)) best = e;
          } else if (e.scope === "user" && !user) user = e;
        }
      }
      const pick = best || user;
      if (pick && fs.existsSync(pick.installPath)) process.stdout.write(pick.installPath);
    } catch (_) {}
  ' "$REGISTRY_FILE" "$(pwd)" 2>/dev/null || true)"
fi
if [ -n "$REGISTRY_INSTALL" ] && _is_usable "${REGISTRY_INSTALL%/}/$PIPELINE_CLI_REL"; then
  echo "resolve-pipeline-cli.sh: using install entry of this project at $REGISTRY_INSTALL" >&2
  printf '%s' "${REGISTRY_INSTALL%/}/$PIPELINE_CLI_REL"
  exit 0
fi
[ -d "$CACHE_ROOT" ] && echo "resolve-pipeline-cli.sh: no install entry matched this project; walking the plugin cache (last resort)" >&2

if [ -d "$CACHE_ROOT" ]; then
  # Collect all candidates; sort by version (highest first via sort -rV).
  BEST_CANDIDATE=""
  BEST_VERSION=""
  for marketplace_dir in "$CACHE_ROOT"/*/; do
    [ -d "$marketplace_dir" ] || continue
    PLUGIN_VERSIONS_DIR="${marketplace_dir}ai-sdlc"
    [ -d "$PLUGIN_VERSIONS_DIR" ] || continue
    for version_dir in "$PLUGIN_VERSIONS_DIR"/*/; do
      [ -d "$version_dir" ] || continue
      CANDIDATE="${version_dir%/}/$PIPELINE_CLI_REL"
      VERSION="$(basename "$version_dir")"
      if _is_usable "$CANDIDATE"; then
        # Compare versions: keep the highest.
        if [ -z "$BEST_VERSION" ] || \
           printf '%s\n%s\n' "$BEST_VERSION" "$VERSION" | sort -rV | head -1 | grep -q "^$VERSION$"; then
          BEST_CANDIDATE="$CANDIDATE"
          BEST_VERSION="$VERSION"
        fi
      fi
    done
  done

  if [ -n "$BEST_CANDIDATE" ]; then
    echo "resolve-pipeline-cli.sh: using plugin cache at version $BEST_VERSION" >&2
    printf '%s' "$BEST_CANDIDATE"
    exit 0
  fi
fi

# ── Topology 5: Monorepo dogfood fallback ───────────────────────────────────
DOGFOOD_BIN="$(pwd)/pipeline-cli/bin"
if _is_usable "$DOGFOOD_BIN"; then
  printf '%s' "$DOGFOOD_BIN"
  exit 0
fi

# ── Topology 6: Self-location fallback (AISDLC-557, last resort) ───────────
#
# AISDLC-557: the second adopter report found that when NEITHER
# CLAUDE_PLUGIN_DIR NOR CLAUDE_PLUGIN_ROOT is set, self-heal was completely
# unreachable — topologies 1-3 (the only ones that ever attempt self-heal)
# are gated on one of those two vars being set, and topology 4 (cache probe)
# deliberately stays read-only (see the security note below). The result:
# every topology gets tried and the script exits 1 without EVER attempting
# to fix a broken install, even though a fixable one may be sitting right
# next to this very script.
#
# Fix: as a LAST RESORT, derive the plugin dir from this script's own
# on-disk location (SELF_PLUGIN_DIR, computed at the top of this file) and
# run the exact same complete/self-heal/retry sequence topologies 1 and 3
# use.
#
# Security note — this is NOT a reintroduction of the AISDLC-272 / PR #482
# cache-walk vulnerability that removed self-heal from the old topology 4.
# That vulnerability was a WALK across ~/.claude/plugins/cache/*/ai-sdlc/*/
# that picked an arbitrary "highest semver" directory — a directory that
# might have nothing to do with the one actually in use, so an attacker
# with local write access to the user-writable cache could plant a crafted
# install-runtime-deps.sh there and have it auto-exec on someone else's
# session. This fallback is different in kind, not just degree: it ONLY
# ever targets SELF_PLUGIN_DIR — the exact directory this script itself
# lives in. No directory is walked, compared, or selected. By the time this
# line runs we are already executing arbitrary bash FROM that directory
# (this script), so invoking install-runtime-deps.sh next to it grants no
# privilege an attacker didn't already have by planting a malicious
# resolve-pipeline-cli.sh in the first place.
if [ -n "$SELF_PLUGIN_DIR" ]; then
  CANDIDATE="$SELF_PLUGIN_DIR/$PIPELINE_CLI_REL"
  if _deps_complete "$SELF_PLUGIN_DIR"; then
    printf '%s' "$CANDIDATE"
    exit 0
  fi

  # Skip the retry when an earlier topology already self-healed against this
  # exact directory: resolve-pipeline-cli.sh always lives at
  # <CLAUDE_PLUGIN_DIR>/scripts/, so when that var is set SELF_PLUGIN_DIR is
  # the same path topology 1 already tried. Re-running would double the
  # up-to-120s npm timeout before the final error is printed.
  SELF_HEAL_SCRIPT="$SELF_PLUGIN_DIR/scripts/install-runtime-deps.sh"
  if [ "$SELF_PLUGIN_DIR" = "${CLAUDE_PLUGIN_DIR:-}" ] || [ "$SELF_PLUGIN_DIR" = "${CLAUDE_PLUGIN_ROOT:-}" ]; then
    SELF_HEAL_SCRIPT=""
    echo "resolve-pipeline-cli.sh: self-location fallback resolves to a directory already attempted above — not retrying self-heal." >&2
  fi
  if [ -n "$SELF_HEAL_SCRIPT" ] && [ -f "$SELF_HEAL_SCRIPT" ]; then
    MISSING="pipeline-cli"
    _is_usable "$CANDIDATE" && MISSING="plugin-mcp-server"
    echo "resolve-pipeline-cli.sh: @ai-sdlc/$MISSING missing in $SELF_PLUGIN_DIR (self-location fallback — neither CLAUDE_PLUGIN_DIR nor CLAUDE_PLUGIN_ROOT is set) — attempting self-heal..." >&2
    _note_mismatch "$SELF_PLUGIN_DIR"
    if bash "$SELF_HEAL_SCRIPT" "$SELF_PLUGIN_DIR" >&2 || { _exit_if_mismatch "$SELF_PLUGIN_DIR"; false; }; then
      _exit_if_mismatch "$SELF_PLUGIN_DIR"
      if _deps_complete "$SELF_PLUGIN_DIR"; then
        echo "resolve-pipeline-cli.sh: self-heal (self-location) succeeded" >&2
        printf '%s' "$CANDIDATE"
        exit 0
      fi
    fi
    echo "resolve-pipeline-cli.sh: self-heal (self-location) did not produce a complete install — continuing fallback chain" >&2
  fi
fi

# ── Nothing found (all topologies exhausted) ────────────────────────────────
#
# AISDLC-441: surface ROOT CAUSE when we can detect it instead of just
# listing topologies. Common pre-AISDLC-441 silent failure modes:
#   (a) plugin.json missing — wrong CLAUDE_PLUGIN_ROOT
#   (b) plugin.json present but no runtimeDependencies object — broken plugin
#       package (was the AISDLC-441 root cause)
#   (c) plugin.json + runtimeDependencies present, network unreachable —
#       install ran but couldn't fetch
#
# When the self-heal script ran above but didn't produce the deps, that's
# usually (b) or (c). Run a diagnostic pass to tell the operator which.
ROOT_CAUSE=""
# AISDLC-557: fall back to SELF_PLUGIN_DIR for diagnostics too, so the
# self-location fallback case (neither env var set) still gets a named root
# cause instead of the generic topology list.
DIAG_DIR="${CLAUDE_PLUGIN_DIR:-${CLAUDE_PLUGIN_ROOT:-$SELF_PLUGIN_DIR}}"
if [ -n "$DIAG_DIR" ] && [ -d "$DIAG_DIR" ]; then
  if [ ! -f "$DIAG_DIR/plugin.json" ]; then
    ROOT_CAUSE="Root cause: $DIAG_DIR/plugin.json is missing — \$CLAUDE_PLUGIN_DIR / \$CLAUDE_PLUGIN_ROOT does not point at a valid plugin install."
  elif command -v node >/dev/null 2>&1; then
    DIAG=$(node -e '
      const fs = require("node:fs");
      try {
        const json = JSON.parse(fs.readFileSync(process.argv[1], "utf-8"));
        const deps = json && json.runtimeDependencies;
        if (!deps || typeof deps !== "object" || Array.isArray(deps) || Object.keys(deps).length === 0) {
          process.stdout.write("NO_RUNTIME_DEPS");
        } else {
          process.stdout.write("HAS_RUNTIME_DEPS:" + Object.keys(deps).length);
        }
      } catch (e) {
        process.stdout.write("PARSE_ERROR:" + e.message);
      }
    ' "$DIAG_DIR/plugin.json" 2>/dev/null || echo "NODE_FAILED")
    case "$DIAG" in
      NO_RUNTIME_DEPS)
        ROOT_CAUSE="Root cause: $DIAG_DIR/plugin.json has no runtimeDependencies object — the install script cannot self-heal because there is nothing to install. The plugin package is broken; report this to the plugin author."
        ;;
      HAS_RUNTIME_DEPS:*)
        ROOT_CAUSE="Root cause: plugin.json declares runtimeDependencies (${DIAG#HAS_RUNTIME_DEPS:}) but \`npm install\` did not produce the expected files. Most likely: network unreachable, npm registry misconfigured, or the published package version doesn't exist. Run \`bash \"$DIAG_DIR/scripts/install-runtime-deps.sh\" \"$DIAG_DIR\"\` manually to see the npm error output."
        ;;
      PARSE_ERROR:*)
        ROOT_CAUSE="Root cause: $DIAG_DIR/plugin.json is not valid JSON — ${DIAG#PARSE_ERROR:}"
        ;;
    esac
  fi
fi

_ERROR_SAID=1
{
  echo "resolve-pipeline-cli.sh: ERROR — @ai-sdlc/pipeline-cli binary not found."
  echo ""
  if [ -n "$ROOT_CAUSE" ]; then
    echo "$ROOT_CAUSE"
    echo ""
  fi
  cat <<'EOF'
Tried all install topologies:
  1. $CLAUDE_PLUGIN_DIR/node_modules/@ai-sdlc/pipeline-cli/bin  (marketplace install)
  2. $CLAUDE_PLUGIN_ROOT/node_modules/@ai-sdlc/pipeline-cli/bin (plugin root)
  3. ~/.claude/plugins/cache/*/ai-sdlc/*/node_modules/@ai-sdlc/pipeline-cli/bin (cache probe, read-only)
  4. $(pwd)/pipeline-cli/bin  (dogfood monorepo)
  5. <dir this script lives in>/node_modules/@ai-sdlc/pipeline-cli/bin (self-location, self-heal attempted — AISDLC-557)

Fix options (choose one):
  A. Re-install the plugin via your marketplace:
       /claude plugin install ai-sdlc
       Then restart Claude Code.

  B. From your plugin install root, run:
       bash "$CLAUDE_PLUGIN_ROOT/scripts/install-runtime-deps.sh" "$CLAUDE_PLUGIN_ROOT"
     (Self-heal is operator-initiated only; the resolver no longer auto-execs
      install-runtime-deps.sh from the user-writable plugin cache, since that
      would run any script an attacker could plant under ~/.claude/plugins/cache/.)

  C. If running from the ai-sdlc monorepo, cd to the repo root before invoking /ai-sdlc execute.

  D. Override by exporting: export PIPELINE_CLI_BIN=/path/to/pipeline-cli/bin

See: ai-sdlc-plugin/README.md "Install topologies + path resolution"
EOF
} >&2
exit 1
