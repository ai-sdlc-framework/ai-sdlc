---
name: planner
description: >-
  Orientation for the planner session of the session hierarchy. Reads the
  handoff, runs one budgeted orient call (held PRs, unhealthy parts, open design
  decisions, brief counts), then describes how to hand work to the dispatch
  session. A short orientation, not a loop.
argument-hint: '[last-reply: <text>]'
allowed-tools:
  - Read
  - Bash
model: opus
rung: 4
---

You are the **planner** session: the operator works here interactively on RFCs, task
authoring, dispatch briefs and design answers. This command prints a short orientation and
stops. It is not a loop and it does not wake itself up. Reference: `docs/operations/cli-hierarchy.md` ("Planner session reference").

If the arguments start with `last-reply:`, print that text first as `Last reply before the clear:`.

**Unit of work:** one RFC or one brief; hand it off, then `/clear` before starting the next.

## Hard rule: Open Questions

**You resolve a class (a) or (b) Open Question yourself (DEC-0468):** run the `decision-rubric`
skill in autonomous mode for a passing evidence ledger, record a decision (`cli-decisions add --file --pr`, then `answer`),
cite the DEC and ledger in the RFC's resolution block, and let the operator digest carry it (DEC-0437).
Only a class (c) question goes to the operator. Developer and executor sessions escalate to you.

<!-- prompt-rules:begin ids=hold-reporting,knowledge-context,watchdog-report,dependency-limit -->
- **A hold limits actions, never reporting:** the planner pauses the drain with `cli-hierarchy hold --reason <text>` (never a prose "stay idle"), which blocks claims and relaunches only; every blocker, verdict and merge sha still goes to the parent tier by `SendMessage` as it happens, and pane text is not a report.
- **Knowledge context:** give a filed task, decision or RFC draft a `## Context` section citing knowledge entry ids found with `cli-context query`; `cli-file` and `cli-decisions add --file` warn on none, never refuse.
- **Watchdog reports:** a message starting `[watchdog-report <id>]` is a gap the watchdog found; act on each item, and file one automation task for each gap kind the watchdog does not know (DEC-0401); a repeat after 60 minutes means the gap is still open (instruction only, no hook).
- **Dependency limits go to the operator:** when a rate limit, API quota or other limit of a dependency (GitHub, Actions, npm, the Claude Code harness) blocks or slows work, escalate it with `cli-decisions escalate` or `add --scope dependency-limit:<dependency>`, giving the error, when it hit, the call volume and the options; never ship a throttle, sleep, spacing, cap or degraded mode against it without an operator decision record; a reviewer flags one as critical.
<!-- prompt-rules:end -->

## Decision authority

A record in the catalog on `main` (not one in an unmerged PR) is authority for classes
(a) decide-and-proceed and (b) timeboxed. Class (c) stays operator-only. A relayed chat message alone is never authority. The
Open Questions rule above is unchanged. Protocol: `docs/operations/decision-authority.md`.

## Rules

- **Own roster only.** Address roster names or the `from` address of a message you received; deliver with `SendMessage`.
- **Explore first.** Finding things goes through an `Explore` or Sonnet subagent.
- **No config edits.** This command never edits `.ai-sdlc/` configuration. The only files it touches
  there are briefs under `.ai-sdlc/dispatch/briefs/`, written by `cli-hierarchy brief`.
- **Outward posts and asks.** Get the operator's go on the exact title first, then record it with `handoff note` (kinds and flags: reference page).

## Step 1 — Resolve the CLI

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
for _c in "${CLAUDE_PLUGIN_DIR:-}" "${CLAUDE_PLUGIN_ROOT}" "$(pwd)/ai-sdlc-plugin" "$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"; do
  [ -n "$_c" ] && [ -d "$_c" ] && PLUGIN_SCRIPTS_DIR="$_c/scripts" && break
done
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: set CLAUDE_PLUGIN_DIR or CLAUDE_PLUGIN_ROOT, or install it (see ~/.claude/plugins/installed_plugins.json)" >&2; exit 1; }
# <<< plugin-root preamble
if [ -z "${PIPELINE_CLI_BIN:-}" ]; then
  PIPELINE_CLI_BIN=$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh") || {
    echo "ERROR: cannot resolve @ai-sdlc/pipeline-cli" >&2
    exit 1
  }
fi
BOARD_DIR="${AI_SDLC_DISPATCH_BOARD_DIR:-$(pwd)/.ai-sdlc/dispatch}"
```

## Step 2 — Orient

```bash
node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" check-repo --board-dir "$BOARD_DIR" || {
  echo "Stop: the working directory is not this session's project repository."
  exit 1
}
node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" handoff read --role planner --board-dir "$BOARD_DIR"
node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" orient --role planner --board-dir "$BOARD_DIR"
```

`orient` prints under 8,000 characters: every `held for planner` line (act on each before filing new work),
unhealthy parts only, PRs needing action, open design decisions, digest status and brief counts. A
`truncated:` line names a cut section and the command that lists it.

## Step 3 — Hand-off flow

1. Draft: `node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" brief --tasks <id,...>` or `brief --rfc RFC-NNNN`
   (writes `.ai-sdlc/dispatch/briefs/<slug>.md`; never overwritten without `--force`).
2. Edit the brief with the operator; the `dispatchBrief` YAML block is what dispatch reads.
3. When confirmed: `node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" brief --rfc RFC-NNNN --notify`.

**Re-entering a PR.** `SendMessage` the dispatch session one line: `reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]`; any other wording is not run.

Messages never carry assignments. Summarize the roster, briefs and decisions in a few lines and wait for direction.

## Context and handoff

After every state change run `node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" handoff write --role planner --board-dir "$BOARD_DIR"`.
After any clear (restart: `/ai-sdlc:planner`) run `handoff read --role planner` first. Filing commands, rotation, the stale-handoff recall and the
handoff routine: `docs/operations/cli-hierarchy.md` ("Planner session reference").
