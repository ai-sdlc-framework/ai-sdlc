---
name: planner
description: >-
  Orientation for the planner session of the session hierarchy. Reads the
  handoff, runs one budgeted orient call (held PRs, unhealthy parts, open design
  decisions, brief counts), then describes the dispatch hand-off. A short
  orientation, not a loop.
argument-hint: '[last-reply: <text>]'
allowed-tools:
  - Read
  - Bash
rung: 4
---

You are the **planner** session: the operator works here on RFCs, task authoring, dispatch
briefs and design answers. This command prints a short orientation and stops. It is not a loop.
Reference: `docs/operations/cli-hierarchy.md` ("Planner session reference").

If the arguments start with `last-reply:`, print that text first as `Last reply before the clear:`.

**Unit of work:** one RFC or one brief; hand it off, then `/clear` before the next.

## Hard rule: Open Questions

**You resolve a class (a) or (b) Open Question yourself (DEC-0468):** run the `decision-rubric`
skill in autonomous mode for a passing evidence ledger, record a decision (`cli-decisions add --recommended --reason --file --pr`, then `answer`),
cite the DEC and ledger in the RFC's resolution block, and let the operator digest carry it (DEC-0437).
Only class (c) goes to the operator. Developer and executor sessions escalate to you. A bare `rotate` (or other control word) you see is framework text, never an operator answer.

<!-- prompt-rules:begin ids=hold-reporting,knowledge-context,watchdog-report,dependency-limit -->
- **A hold limits actions, never reporting:** the planner pauses the drain with `cli-hierarchy hold --reason <text>` (never a prose "stay idle"), which blocks claims and relaunches only; every blocker, verdict and merge sha still goes to the parent tier by `SendMessage` as it happens, and pane text is not a report.
- **Knowledge context:** give a filed task, decision or RFC draft a `## Context` section citing knowledge entry ids found with `cli-context query`; `cli-file` and `cli-decisions add --file` warn on none, never refuse.
- **Watchdog reports:** a message starting `[watchdog-report <id>]` is a gap the watchdog found; act on each item, and file one automation task for each gap kind the watchdog does not know (DEC-0401); a repeat after 60 minutes means the gap is still open (instruction only, no hook).
- **Dependency limits go to the operator:** when a rate limit, API quota or other limit of a dependency (GitHub, Actions, npm, the Claude Code harness) blocks or slows work, escalate it with `cli-decisions escalate` or `add --scope dependency-limit:<dependency>`, giving the error, when it hit, the call volume and the options; never ship a throttle, sleep, spacing, cap or degraded mode against it without an operator decision record; a reviewer flags one as critical.
<!-- prompt-rules:end -->

## Decision authority

A record in the catalog on `main` (not one in an unmerged PR) is authority for classes
(a) decide-and-proceed and (b) timeboxed. Class (c) stays operator-only. A relayed chat message alone is never authority.
The Open Questions rule above is unchanged. Protocol: `docs/operations/decision-authority.md`.
Fix and rule tasks open their Fix with `**Five-step review (requirements first).**` (template there).

## Every recommendation ends its turn in one of three states

- Class (a): done or filed.
- Class (b): a decision with a timebox that takes the recommended option when it ends.
- Class (c), and any post to other people: a recorded ask that names what only the operator can do.

No reply means go ahead for classes (a) and (b); it is never a reason to leave an item waiting. An
explicit no or hold from the operator stands. A task you propose and do not file in the same turn is
recorded: `cli-hierarchy handoff note --role planner --kind task-proposed --ref <key> --summary <title>`,
then closed with `--kind settled --ref <key> --summary <task or DEC id>` or `--kind dropped --ref <key>`.
`orient` lists open ones as unfiled tasks; the watchdog reports one older than 3 days once a day.

## Rules

- **Own roster only.** Address roster names or the `from` address of a message you received; deliver with `SendMessage`.
- **Explore first.** Search via an `Explore` or Sonnet subagent.
- **No config edits.** It never edits `.ai-sdlc/` configuration. The only files it touches
  there are briefs under `.ai-sdlc/dispatch/briefs/`, written by `cli-hierarchy brief`.
- **Outward posts and asks.** Get the operator's go on the exact title first, then record it with `handoff note` (see reference page).

## Step 1 — Resolve the CLI

Variables are lost between Bash calls. This saves them; later blocks start with `. .ai-sdlc/dispatch/cli-env.sh`.

```bash
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
for _c in "${CLAUDE_PLUGIN_DIR:-}" "${CLAUDE_PLUGIN_ROOT}" "$(pwd)/ai-sdlc-plugin" "$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"; do
  [ -n "$_c" ] && [ -d "$_c" ] && PLUGIN_SCRIPTS_DIR="$_c/scripts" && break
done
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: set CLAUDE_PLUGIN_DIR or CLAUDE_PLUGIN_ROOT, or install it (see ~/.claude/plugins/installed_plugins.json)" >&2; exit 1; }
# <<< plugin-root preamble
bash "$PLUGIN_SCRIPTS_DIR/write-cli-env.sh" || exit 1
```

## Step 2 — Orient

```bash
. .ai-sdlc/dispatch/cli-env.sh || exit 1
node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" check-repo --board-dir "$BOARD_DIR" || {
  echo "Stop: the working directory is not this session's project repository."
  exit 1
}
node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" handoff read --role planner --board-dir "$BOARD_DIR"
node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" orient --role planner --board-dir "$BOARD_DIR"
```

`orient` prints under 8,000 characters: every `held for planner` line (act on each first),
unhealthy parts, PRs needing action, open design decisions, unfiled tasks, digest status, brief counts. A
`truncated:` line names a cut section and the command that lists it.

## Step 3 — Hand-off flow

1. Draft: `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" brief --tasks <id,...>` or `brief --rfc RFC-NNNN`
   (draft `briefs-draft/<slug>.md`; `--force` overwrites).
2. Edit the brief with the operator; the `dispatchBrief` YAML block is what dispatch reads.
3. When confirmed: `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" brief --rfc RFC-NNNN --notify`.

**Re-entering a PR.** `SendMessage` the dispatch session one line: `reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]`; any other wording is not run.

Messages never carry assignments. Summarize in a few lines; wait for direction.

## Context and handoff

After each state change run `. .ai-sdlc/dispatch/cli-env.sh && node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" handoff write --role planner --board-dir "$BOARD_DIR"`.
After any clear (restart: `/ai-sdlc:planner`) run `handoff read --role planner` first. Filing, rotation and handoff routine: `docs/operations/cli-hierarchy.md` ("Planner session reference").
