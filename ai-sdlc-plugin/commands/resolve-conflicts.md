---
name: resolve-conflicts
description: /ai-sdlc resolve-conflicts <pr-number> — manually invoke the ci-conflict-resolver agent against a single PR. Manual surface (AISDLC-460) for the same agent the dispatch state machine reaches. Use when CI failed on a stale base and you'd like the rebase + re-arm to happen now rather than waiting for the next dispatch tick.
argument-hint: <pr-number>
allowed-tools:
  - Read
  - Bash
  - Agent(ci-conflict-resolver)
model: sonnet
rung: 4
---

Manually invoke the `ci-conflict-resolver` subagent for PR
#$ARGUMENTS. This is the AISDLC-460 manual escape hatch — the dispatch
state machine will pick it up on a later tick anyway, but the operator sometimes
wants to drive the rebase + re-arm immediately (e.g. an auto-merge-armed
PR is stuck and you want it cleared before walking away).

<!-- claude-code -->
## Why this lives in a slash command (not the agent directly)

Plugin subagents cannot use the `Agent` tool (the harness filters it
out one level deep — empirical proof in AISDLC-69.2 / AISDLC-98). The
slash command body runs in the main Claude Code session which DOES have
`Agent`, so it can spawn `ci-conflict-resolver` directly. This is the
same architecture pattern as `/ai-sdlc rebase` and `/ai-sdlc execute`.

<!-- /claude-code -->

## Hard rules (NEVER violate)

1. **Merging follows `governance.allowMerge` in `.ai-sdlc/agent-role.yaml`, rendered into the session hard rules; when it permits merging, the only path is `cli-merge-if-eligible`; never run the raw merge command.** Do not run `gh pr merge` in any form (the hook
   denies it, `--auto` included). The re-arm path the agent owns is
   `node pipeline-cli/bin/cli-merge-if-eligible.mjs <pr> --source-kind backlog --arm`,
   which applies the repo's merge policy and trust checks before
   re-attaching the auto-merge request that the force-push cleared
   (AISDLC-356).
2. **Never force-push with plain `--force` / `-f`.** Always use
   `--force-with-lease`. The agent enforces this; this command does
   not push directly.
3. **Never push to `main` or `master`.** The agent refuses; this
   command also refuses at Step 1.
4. **Never close PRs or issues.**
5. **Never delete branches.**
6. **Edit governance config (`.ai-sdlc/**`) only when the task names the file and the change; never as a side effect.** Runtime artifacts (attestations, reviews, transcript leaves, the decision log, the dispatch board) are written through their CLIs as today. Runs marked untrusted (`AI_SDLC_UNTRUSTED_RUN`) are blocked from `.ai-sdlc/**` and `.github/workflows/**` by the hook; ask a maintainer in the PR instead of retrying. `.github/workflows/**` is only refused when the project's `.ai-sdlc/agent-role.yaml` lists it under `blockedPaths` — not blocked by default.
7. **Never write GitHub Actions CI-skip magic tokens.** (AISDLC-88.)

## Step 0 — Validate input

```bash
PR=$ARGUMENTS
if [ -z "$PR" ] || ! echo "$PR" | grep -qE '^[0-9]+$'; then
  echo "ERROR: pass a PR number, e.g. /ai-sdlc resolve-conflicts 1234"
  exit 1
fi
```

## Step 1 — Locate PR + worktree

```bash
gh pr view "$PR" --json number,title,headRefName,headRefOid,body,state,mergeStateStatus,statusCheckRollup \
  > /tmp/resolve-conflicts-pr-${PR}.json

BRANCH=$(jq -r '.headRefName' /tmp/resolve-conflicts-pr-${PR}.json)
HEAD_SHA=$(jq -r '.headRefOid' /tmp/resolve-conflicts-pr-${PR}.json)
TITLE=$(jq -r '.title' /tmp/resolve-conflicts-pr-${PR}.json)

# Refuse on main/master (Hard Rule 3).
if [ "$BRANCH" = "main" ] || [ "$BRANCH" = "master" ]; then
  echo "ERROR: refusing to operate on protected branch $BRANCH"
  exit 1
fi

TASK_ID_LOWER=$(echo "$BRANCH" | sed -E 's|^ai-sdlc/([a-z]+-[0-9.]+).*|\1|')
WORKTREE_PATH=".worktrees/$TASK_ID_LOWER"

if [ ! -d "$WORKTREE_PATH" ]; then
  git fetch origin "$BRANCH"
  mkdir -p .worktrees
  git worktree add "$WORKTREE_PATH" "origin/$BRANCH"
fi

# The sweep removes node_modules and build output from delivered worktrees
# (AISDLC-1646): put them back and mark the worktree in use.
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
for _c in "${CLAUDE_PLUGIN_DIR:-}" "${CLAUDE_PLUGIN_ROOT}" "$(pwd)/ai-sdlc-plugin" "$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"; do
  [ -n "$_c" ] && [ -d "$_c" ] && PLUGIN_SCRIPTS_DIR="$_c/scripts" && break
done
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: set CLAUDE_PLUGIN_DIR or CLAUDE_PLUGIN_ROOT, or install it (see ~/.claude/plugins/installed_plugins.json)" >&2; exit 1; }
# <<< plugin-root preamble
if [ -z "${PIPELINE_CLI_BIN:-}" ]; then
  PIPELINE_CLI_BIN=$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh") || { echo "ERROR: @ai-sdlc/pipeline-cli not found; export PIPELINE_CLI_BIN=/path/to/pipeline-cli/bin" >&2; exit 1; }
fi
node "$PIPELINE_CLI_BIN/ai-sdlc-pipeline.mjs" reuse-worktree "$TASK_ID_LOWER" \
  --worktree-path "$WORKTREE_PATH"
```

## Step 2 — Pre-classify the failure shape

Seed the agent with a coarse hint from the PR facts already fetched:

```bash
MERGE_STATE=$(jq -r '.mergeStateStatus' /tmp/resolve-conflicts-pr-${PR}.json)
CLASSIFIED_SHAPE=skip
case "$MERGE_STATE" in
  DIRTY) CLASSIFIED_SHAPE=conflict-detected ;;
  BEHIND) CLASSIFIED_SHAPE=behind-only ;;
esac
if jq -e '.statusCheckRollup[]? | select(.conclusion == "FAILURE")' /tmp/resolve-conflicts-pr-${PR}.json >/dev/null; then
  [ "$CLASSIFIED_SHAPE" = "skip" ] && CLASSIFIED_SHAPE=unclassified
fi
echo "[ai-sdlc-progress] classify: $CLASSIFIED_SHAPE"

if [ "$CLASSIFIED_SHAPE" = "skip" ]; then
  echo "PR #$PR does not need conflict resolution (SUCCESS / DRAFT / no-checks-yet)."
  exit 0
fi
```

## Step 3 — Spawn the ci-conflict-resolver subagent

Build the prompt:

```
You are resolving CI conflicts for PR #$PR (branch $BRANCH) in worktree $WORKTREE_PATH.

## PR title
$TITLE

## Head SHA at snapshot time
$HEAD_SHA

## Classified failure shape (a coarse hint)
$CLASSIFIED_SHAPE

## Your job
Rebase onto origin/main, resolve mechanical conflicts (CHANGELOG drop,
test additions, prettier drift, pnpm-lock regen, package.json bin: concat),
run verification, force-push with --force-with-lease, re-arm auto-merge.
Escalate semantic conflicts, modify-vs-delete, verification failures,
or iteration-cap-exceeded per your agent definition.

## Return shape
{
  "prNumber": $PR,
  "action": "rebased" | "escalated" | "noop-already-up-to-date" | "failed",
  "commitSha": "...",
  "pushedBranch": "...",
  "reclassifiedShape": "...",
  "escalationReason": "...",
  "verifications": { "build": "passed|failed|skipped", ... },
  "rebaseAttempts": <number>,
  "notes": "..."
}
```

Start the `ci-conflict-resolver` agent<!-- claude-code --> (`Agent(ci-conflict-resolver)`)<!-- /claude-code --> with the prompt. Surface
`[ai-sdlc-progress]` lines from the agent as they appear.

## Step 4 — Parse return + cool-down on escalation

Read the JSON returned by the subagent. Branch on `action`:

- **`rebased`** — print summary (commitSha, pushedBranch, verifications).
  Stop.
- **`noop-already-up-to-date`** — print "no rebase needed". Stop.
- **`escalated`** / **`failed`** — post one PR comment with the
  escalation reason so the operator can inspect the worktree (left clean)
  and decide next steps:

```bash
gh pr comment "$PR" --body "ai-sdlc/ci-conflict-resolver: <action> - <escalationReason>"
```

## Step 5 — Report

Print a tight summary:

- PR: `#$PR` — `$TITLE`
- Branch: `$BRANCH` (worktree at `$WORKTREE_PATH`)
- Classified shape: `$CLASSIFIED_SHAPE`
- Action: `<rebased | escalated | noop-already-up-to-date | failed>`
- Verifications: `<all clean | failed at <stage>>`
- Pushed: `<branch | no — escalation reason: <...>>`

## When the operator should invoke this manually

- **A specific armed PR is stuck and you want it cleared
  NOW** rather than waiting for the next dispatch tick.
- **The same-head loop guard routed the PR to the planner** and you've
  fixed whatever was blocking it (e.g. resolved a semantic conflict
  manually) and want to retry. Manual invocation always runs.
- **You're testing the agent's flow** end-to-end in a controlled
  setting.

## What this command DOES NOT do (intentional)

- **Never runs `gh pr merge`** (any form; re-arming is delegated to the
  agent, which uses `cli-merge-if-eligible.mjs <pr> --arm`).
- **Never deletes the worktree on escalation.** The worktree is left
  in a clean state so the operator can inspect.
- **Never force-pushes from the slash body itself.** The agent owns
  the force-push (with `--force-with-lease`) for docs, decision and deps PRs only.
  A task PR is never pushed from this path (AISDLC-1595): the agent queues the
  conflict round (`cli-dispatch reenter <pr> --executor-round`) and the ship step
  pushes the resolved head once, atomically with its verdict ref.
