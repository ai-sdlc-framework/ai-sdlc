#!/usr/bin/env bash
# Generated from ai-sdlc-plugin/scripts/persist-reviewer-artifacts.sh by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
# persist-reviewer-artifacts.sh — coordinator-side persistence of reviewer
# transcripts + verdicts under `.ai-sdlc/` (AISDLC-599).
#
# WHY THIS EXISTS: Step 7c of `/ai-sdlc execute` reads each reviewer's
# transcript at `.ai-sdlc/transcripts/<task-id-lower>/<agent>.jsonl` and
# verdict at `.ai-sdlc/verdicts/<agent>-<task-id-lower>.json`, then
# `emit-leaf`s them for v6 signing. Those files CANNOT be written by the
# reviewer subagents themselves — `ai-sdlc-plugin/hooks/enforce-blocked-actions.js`
# ALWAYS refuses Write/Edit under `.ai-sdlc/**`, including for subagents the
# coordinator just spawned. That block stays absolute (AISDLC-599 design
# decision: coordinator-persists, not "narrow the block").
#
# So the coordinator (the main `/ai-sdlc execute` session, NOT a subagent)
# does this work itself, via shell (`cp`/`cat`/`mkdir -p`) — NOT via the
# Write/Edit tools, which enforce-blocked-actions.js refuses regardless of
# caller. Bash `cp`/heredoc IS permitted; that is the load-bearing fact this
# script depends on.
#
# The reviewer's real transcript is NOT anything the subagent writes — it is
# the harness-captured JSONL Claude Code itself records per-subagent-run at
# `~/.claude/projects/<project-slug>/<session-uuid>/subagents/agent-<agent-id>.jsonl`.
# Resolving by `find ~/.claude/projects -name agent-<id>.jsonl` sidesteps the
# unreliable worktree-topology project-dir derivation (newest-mtime wins on
# ties, since a stale duplicate from an earlier run may still exist on disk).
#
# Usage:
#   persist-reviewer-artifacts.sh \
#     --worktree <path> \
#     --task-id <id> \
#     --reviewer <name> \
#     --agent-id <harness-agent-id> \
#     --verdict-file <path-to-verdict-json> \
#     [--nonce-marker <literal>]
#
# --nonce-marker (AISDLC-701): the literal `cli-attestation nonce-marker` prints.
# When given, the resolved harness transcript must contain it; otherwise nothing
# is persisted and the script exits 4. Without it the behaviour is unchanged.
#
# Exit codes:
#   0  success — transcript copied + verdict written
#   1  usage error (missing required flag)
#   2  no harness transcript found for --agent-id under ~/.claude/projects
#   3  --verdict-file does not exist / is not readable
#   4  --nonce-marker given but the harness transcript does not contain it
#
# Idempotent: re-running with the same args overwrites cleanly.

set -euo pipefail

CLAUDE_PROJECTS_DIR="${AI_SDLC_CLAUDE_PROJECTS_DIR:-$HOME/.claude/projects}"

WORKTREE=""
TASK_ID=""
REVIEWER=""
AGENT_ID=""
VERDICT_FILE=""
NONCE_MARKER=""

while [ $# -gt 0 ]; do
  case "$1" in
    --worktree)
      WORKTREE="$2"
      shift 2
      ;;
    --task-id)
      TASK_ID="$2"
      shift 2
      ;;
    --reviewer)
      REVIEWER="$2"
      shift 2
      ;;
    --agent-id)
      AGENT_ID="$2"
      shift 2
      ;;
    --verdict-file)
      VERDICT_FILE="$2"
      shift 2
      ;;
    --nonce-marker)
      NONCE_MARKER="$2"
      shift 2
      ;;
    *)
      echo "persist-reviewer-artifacts.sh: unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [ -z "$WORKTREE" ] || [ -z "$TASK_ID" ] || [ -z "$REVIEWER" ] || [ -z "$AGENT_ID" ] || [ -z "$VERDICT_FILE" ]; then
  echo "usage: persist-reviewer-artifacts.sh --worktree <path> --task-id <id> --reviewer <name> --agent-id <harness-agent-id> --verdict-file <path>" >&2
  exit 1
fi

if [ ! -f "$VERDICT_FILE" ]; then
  echo "persist-reviewer-artifacts.sh: verdict file not found or unreadable: $VERDICT_FILE" >&2
  exit 3
fi

# Defense-in-depth (AISDLC-599 review): REVIEWER and TASK_ID are interpolated
# into destination paths under .ai-sdlc/; a '/' or '..' would let cp escape the
# transcripts/verdicts subtrees. Callers pass a fixed vocabulary (plugin agent
# names + AISDLC-NNN ids), so this only enforces an invariant that is already
# true — but enforce it rather than assume it. AGENT_ID is interpolated into a
# `find -name` glob, so reject glob metacharacters that would broaden the match.
case "$REVIEWER" in
  */* | *..*)
    echo "persist-reviewer-artifacts.sh: invalid --reviewer '${REVIEWER}' (must not contain '/' or '..')" >&2
    exit 1
    ;;
esac
case "$TASK_ID" in
  */* | *..*)
    echo "persist-reviewer-artifacts.sh: invalid --task-id '${TASK_ID}' (must not contain '/' or '..')" >&2
    exit 1
    ;;
esac
case "$AGENT_ID" in
  *[!A-Za-z0-9._-]*)
    echo "persist-reviewer-artifacts.sh: invalid --agent-id '${AGENT_ID}' (allowed: A-Za-z0-9._-)" >&2
    exit 1
    ;;
esac

TASK_ID_LOWER=$(echo "$TASK_ID" | tr '[:upper:]' '[:lower:]')

# Resolve the harness-captured transcript by agent-id. Multiple matches can
# occur (a stale file from an earlier run under a different project dir, or
# a duplicate session) — newest-mtime wins, matching the disclosed-race
# heuristic AISDLC-216 already uses for `.active-task` sentinel resolution.
if [ ! -d "$CLAUDE_PROJECTS_DIR" ]; then
  echo "persist-reviewer-artifacts.sh: no such directory: $CLAUDE_PROJECTS_DIR (set AI_SDLC_CLAUDE_PROJECTS_DIR to override)" >&2
  exit 2
fi

# mtime accessor differs between GNU stat (Linux: -c '%Y') and BSD stat
# (macOS: -f '%m'). We can't rely on `stat -f '%m' || stat -c '%Y'` because on
# Linux `stat -f` means --file-system and exits 0 with NON-mtime output (so the
# `||` fallback never fires and the value isn't a clean epoch integer, breaking
# the `-gt` comparison with "integer expression expected"). Instead: try GNU
# first, validate the result is all-digits, else try BSD, validate again, else 0.
_mtime_of() {
  local m
  m=$(stat -c '%Y' "$1" 2>/dev/null)
  case "$m" in
    '' | *[!0-9]*) m=$(stat -f '%m' "$1" 2>/dev/null) ;;
  esac
  case "$m" in
    '' | *[!0-9]*) m=0 ;;
  esac
  printf '%s' "$m"
}

TRANSCRIPT_SRC=""
BEST_MTIME=-1
while IFS= read -r -d '' candidate; do
  m=$(_mtime_of "$candidate")
  m=${m:-0}
  if [ "$m" -gt "$BEST_MTIME" ]; then
    BEST_MTIME="$m"
    TRANSCRIPT_SRC="$candidate"
  fi
done < <(find "$CLAUDE_PROJECTS_DIR" -type f -name "agent-${AGENT_ID}.jsonl" -print0 2>/dev/null)

if [ -z "${TRANSCRIPT_SRC:-}" ] || [ ! -f "${TRANSCRIPT_SRC:-/nonexistent}" ]; then
  echo "persist-reviewer-artifacts.sh: no harness transcript found for agent-id '${AGENT_ID}' under ${CLAUDE_PROJECTS_DIR} (searched for agent-${AGENT_ID}.jsonl)" >&2
  exit 2
fi

# AISDLC-701: refuse a transcript that lacks the diff-binding nonce marker
# BEFORE anything is copied, so a wrong run is never persisted.
if [ -n "$NONCE_MARKER" ] && ! grep -F -q -- "$NONCE_MARKER" "$TRANSCRIPT_SRC"; then
  echo "persist-reviewer-artifacts.sh: harness transcript ${TRANSCRIPT_SRC} does not contain the nonce marker; refusing to persist" >&2
  exit 4
fi

TRANSCRIPT_DEST_DIR="$WORKTREE/.ai-sdlc/transcripts/${TASK_ID_LOWER}"
VERDICT_DEST_DIR="$WORKTREE/.ai-sdlc/verdicts"
TRANSCRIPT_DEST="$TRANSCRIPT_DEST_DIR/${REVIEWER}.jsonl"
VERDICT_DEST="$VERDICT_DEST_DIR/${REVIEWER}-${TASK_ID_LOWER}.json"

mkdir -p "$TRANSCRIPT_DEST_DIR" "$VERDICT_DEST_DIR"
cp "$TRANSCRIPT_SRC" "$TRANSCRIPT_DEST"
cp "$VERDICT_FILE" "$VERDICT_DEST"
# Record which harness agent run this transcript came from, next to the
# transcript. `cli-attestation emit-leaf` reads this sidecar to bind the leaf
# to exactly this reviewer run (its SubagentStart marker and harness
# transcript) instead of matching by timing, which cross-wired leaves when
# several reviewers finished within the same window.
printf '%s\n' "$AGENT_ID" > "$TRANSCRIPT_DEST_DIR/${REVIEWER}.agent-id"

echo "persist-reviewer-artifacts.sh: persisted ${REVIEWER} transcript (from ${TRANSCRIPT_SRC}) -> ${TRANSCRIPT_DEST}"
echo "persist-reviewer-artifacts.sh: persisted ${REVIEWER} verdict -> ${VERDICT_DEST}"
echo "persist-reviewer-artifacts.sh: recorded ${REVIEWER} agent id -> ${TRANSCRIPT_DEST_DIR}/${REVIEWER}.agent-id"
