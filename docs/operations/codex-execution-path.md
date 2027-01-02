# Codex CLI Execution Path

**Status:** The behaviour of the Codex CLI that RFC-0074 rests on was tested on
2026-12-29 with `codex-cli 0.177.3` (AISDLC-1914). **0.177.3 is the minimum
version** (RFC-0074 OQ-5); older versions are not supported. The Codex plugin is
generated (see "The generated plugin" below); see "Install" for how to set it
up. The
`--spawner codex` sections below describe the earlier bridge, which this test
did not run again. For cross-harness review, see
[`docs/operations/cross-harness-review.md`](./cross-harness-review.md).

**Applies to:** RFC-0012 Step 0-13 execution from Codex CLI, and RFC-0074.

## Tested behaviour of the Codex CLI

A hook can deny a shell call and a patch, so the stop rule of RFC-0074 does not
apply.

| Question | Answer | Version | Command | Observed output |
|---|---|---|---|---|
| (a) Do plugin hooks fire after trust? | Yes, under `codex exec` and in the interactive CLI. Untrusted hooks do not run. User and project hooks were not needed as a fallback and were not tested here. | 0.177.3 | `codex`, then "Trust all and continue"; `codex exec -s workspace-write "run the probe"` | `hook: PreToolUse` / `hook: PreToolUse Completed`; before trust the hook log stayed empty |
| (b) Tool names and input | Shell: `Bash`, `{"command": "..."}`. Patch: `apply_patch`, `{"command": "*** Begin Patch ..."}`, one call for all files. MCP: `mcp__<server>__<tool>`, the arguments as they are. | 0.177.3 | `codex exec -s workspace-write "run the probe"` | The files in `ai-sdlc-plugin/hooks/lib/fixtures/codex/` |
| (c) What denies a call, and does it stop a patch? | `permissionDecision: "deny"`, `{"decision": "block"}` and exit code 2 each stop a shell call, a patch and an MCP call. Exit code 1, output that is not JSON and a timeout do **not** stop the call. | 0.177.3 | `codex exec -s workspace-write "run the probe"`, one run for each output; `codex` for the interactive deny | `hook: PreToolUse Blocked`, `Command blocked by PreToolUse hook: PROBE-DENY-JSON`, no file written. Exit 1, bad output, timeout: `hook: PreToolUse Failed`, file written |
| (d) Are agents and skills of a plugin registered? | Skills yes, agents no. **Form of the agents: pipeline prompts.** See below. | 0.177.3 | `codex exec "x"` with the request captured; `plugin/read` on `codex app-server` | Skill listed as `probe:probe-skill`; neither the Markdown nor the TOML agent of the plugin appears; `PluginDetail` has `skills`, `hooks`, `mcpServers` and no agents field |
| (e) Which variables give a plugin its own folder? | Hooks only: `PLUGIN_ROOT`, `CLAUDE_PLUGIN_ROOT`, `PLUGIN_DATA`, `CLAUDE_PLUGIN_DATA`. MCP servers and shell calls get none, and `${CLAUDE_PLUGIN_ROOT}` in MCP `args` is not expanded. An MCP server with `"cwd": "."` starts in the plugin folder. | 0.177.3 | `codex exec -s workspace-write "run the probe"` with a hook, three MCP servers and `env` | The hook environment holds the four names; the server with `${CLAUDE_PLUGIN_ROOT}` never started; a shell saw it as `unset`; the server with `./mcp.py` ran |
| (f) Can a workspace-write run in a linked worktree write to `.git`? | No. It can when both the shared `.git` and `.git/worktrees/<name>` are passed with `--add-dir`. The shared `.git` alone is not enough. | 0.177.3 | `codex exec -s workspace-write "run"` in a linked worktree, then with `--add-dir <repo>/.git --add-dir <repo>/.git/worktrees/<name>` | `fatal: Unable to create '.../.git/worktrees/wt/index.lock': Operation not permitted`; with both folders `add=0`, `commit=0` |
| (g) Does `hooks/list` show plugin hooks with `enabled` and `trustStatus`? | Yes, with `source: "plugin"`, `pluginId` and `currentHash`. `trustStatus` is `untrusted`, `trusted` or `modified`. | 0.177.3 | `hooks/list` with `{"cwds": ["<repo>"]}` on `codex app-server` | `"source": "plugin", "enabled": true, "trustStatus": "untrusted"` |

### Facts that the guards must handle

- **A changed plugin is not guarded.** Trust covers the hook definition and the
  plugin content. Changing only `.mcp.json` turned every hook to `modified`.
  `codex exec` then printed `hook: PreToolUse Failed`, did not run the hook and
  ran the call. A plugin update therefore needs a new trust step, and only
  `hooks/list` shows the state before a run.
- **A broken hook lets the call pass.** A guard must answer with a deny or exit
  code 2 on its own errors, and stay inside its timeout.
- **Input to a running shell is not hooked.** `PreToolUse` fired for the command
  `sh`, but not for the `write_stdin` call that then wrote a file through it.
  A guard that reads commands cannot see these.
- **`apply_patch` typed as a shell command** fires `PreToolUse` twice: as `Bash`
  with the whole command, and as `apply_patch` with the patch.
- **The model does not call the tools directly** with `gpt-6-luna`: it runs
  JavaScript in a tool named `exec`, which calls them. Hooks see the inner
  calls, not `exec`.

### Guard adapter

`ai-sdlc-plugin/hooks/lib/tool-call.js` turns the input of either CLI into one
shape, and the guards read only that. A Codex patch counts as one write for each
file it touches. In a task worktree, an unknown Codex tool, a patch that cannot
be read and a call without a role are refused. Codex takes its role from
`AI_SDLC_ROLE` (for example `developer`), set at launch.

The registration of the hooks for Codex must run them for every tool name,
`apply_patch` and unknown tools included: a hook that is not started refuses
nothing.

### Form of the agents

The agents reach Codex as **prompts the pipeline passes in**, not as TOML files.
A plugin cannot register an agent (row (d)). An agent file in
`$CODEX_HOME/agents/` is registered, and adds `agent_type` to `spawn_agent`,
but RFC-0074 OQ-2 starts one `codex exec` for each agent instead of using
`spawn_agent`, and `codex exec --help` lists no option that selects an agent
file.

### How this was tested

A temporary `HOME` and `CODEX_HOME`, a scratch repository and a throwaway plugin
with one hook for each event, installed from a local marketplace with
`codex plugin add`. No sign-in file was copied and no paid plan was used: a
custom model provider (`wire_api = "responses"`, `requires_openai_auth = false`)
pointed at a local server that returned scripted tool calls, so no model ran.
The configured model name, `gpt-6-luna`, selects the tool set that Codex offers.
The hooks were trusted through the review screen of Codex itself;
`--dangerously-bypass-hook-trust` was not used. The sandbox runs set
`exclude_slash_tmp` and `exclude_tmpdir_env_var`, because the scratch repository
was under `/tmp`. Hooks inside subagents were not tested.

## The generated plugin

`node ai-sdlc-plugin/scripts/generate-codex-plugin.mjs` writes `codex-plugin/`
and `AGENTS.md` from `ai-sdlc-plugin/` and `CLAUDE.md`. Do not edit the output.
Run it after you change a source; `--check` runs in `pnpm test`. In a source
prompt, put text that names a Claude Code tool between `<!-- claude-code -->`
and `<!-- /claude-code -->`.

The MCP server starts in the plugin folder, so it finds the project only when
`AI_SDLC_PROJECT_ROOT` is set where Codex is launched.

## Install

One procedure. Run it in the project that Codex will work in.

1. **Install.** Codex 0.177.3 or newer, signed in. Then add the marketplace from a
   checkout of this repository and install the generated plugin:

   ```bash
   codex plugin marketplace add <path to the ai-sdlc checkout>
   codex plugin add ai-sdlc@ai-sdlc-codex
   ```

   If `codex plugin list` shows an `ai-sdlc` plugin imported from Claude Code,
   remove it first (`codex plugin remove ai-sdlc@<marketplace>`).

2. **Trust the hooks by hand.** Start `codex`. On "Hooks need review", read the
   hooks and choose "Trust all and continue". Leave every ai-sdlc hook on. Only
   you can do this: ai-sdlc never writes a trust record and never skips the trust
   step.

3. **Run `doctor`.** It reports each check without calling a model:

   ```bash
   ai-sdlc doctor --only codex
   ai-sdlc doctor --only codex --codex-denied-call   # one call, uses your plan
   ```

Repeat steps 2 and 3 after every plugin update: a changed plugin is not guarded
until you trust it again.

The plugin's scripts install its dependencies under
`$CODEX_HOME/ai-sdlc-runtime/<key>/`, not in the plugin folder. The key follows
the content of `plugin.json`, so an update with other pins installs afresh; old
folders can be deleted. Codex cannot fingerprint a plugin folder that holds
`node_modules`, and then skips every hook of the plugin (observed with 0.177.3,
AISDLC-1918). Do not install anything into the plugin folder.

### Preflight

`codexPreflight` (`pipeline-cli/src/codex/preflight.ts`) refuses a run, naming
the missing step, unless: the version is at least 0.177.3 and readable; the
`hooks/list` of `codex app-server` shows each guard (the three `PreToolUse`
hooks and the `SessionStart` marker hook) as present, enabled and trusted; `model/list` offers each model the run needs; and one `touch` call that
the guards must deny is denied. A version newer than the last tested one warns.
`doctor` runs the first three; a task run runs all four (AISDLC-1920).

## Run one task

```bash
node pipeline-cli/bin/ai-sdlc-pipeline.mjs codex-run --task AISDLC-NNN
```

`--task` takes a backlog task id only.

In Codex, the skill `ai-sdlc:execute` asks for one approval and runs the same
command through `scripts/codex-execute.sh`. The driver
(`pipeline-cli/src/codex/driver.ts`) follows `next-step` and:

- stops before any agent when it runs inside a Codex sandbox, Codex or Claude
  Code has no signed-in subscription, Claude Code lacks the ai-sdlc plugin or
  the preflight fails. It removes API key variables from the environment of
  every child process;
- starts one `codex exec` for the developer (`workspace-write`, no network, the
  model of the `codex:` table) and commits its files itself, with the git hooks
  on. An empty change, a path outside the worktree or a path in `blockedPaths`
  is refused. The developer has no web search, `/tmp` is closed to it and its
  `TMPDIR` is a folder in the worktree. It has no MCP server (see "MCP servers"
  below). A commit that `git commit` refuses, for example through a hook, gives
  the developer one more round with that output. The hooks and
  the verification commands run files the developer could have changed, as in
  Claude Code;
- sends each review to Claude Code (`claude -p`), which leaves the same
  evidence as `/ai-sdlc execute`;
- stores a `read-only` Codex review beside it in the run folder. It counts for
  nothing; `--no-codex-reviews` skips it. Its proof trial is below;
- stops when a session file names another model than the table.

The run state is under `$CODEX_HOME/ai-sdlc-codex-run/`, which no agent's
sandbox can write.

### MCP servers

An MCP server runs outside the sandbox of the agent, so no agent of a run may
have one.

| Source | What the driver does for the developer |
|---|---|
| User (`$CODEX_HOME/config.toml`) | Switches each one off. Write each as a `[mcp_servers.<name>]` table; any other form stops the run. |
| The ai-sdlc Codex plugin | Switches its server off. The plugin stays on, because the guard hooks come from it. |
| Any other plugin | Nothing: an enabled server stops the run. Switch it off yourself. |
| Project (`.codex/config.toml`) | Nothing: an enabled server stops the run. Switch it off yourself. |

Before each developer round the driver runs `codex mcp list --json` in the
worktree with the developer's `--disable` and `-c` arguments. An enabled server,
or a list that cannot be read, stops the run before the developer starts. The
message names the servers. To switch a plugin server off, add this to the Codex
config (or remove the plugin):

```toml
[plugins."<plugin>@<marketplace>".mcp_servers.<name>]
enabled = false
```

`codex plugin add` under another marketplace name than `ai-sdlc-codex` also
leaves the ai-sdlc server on, and the run stops until it is switched off.

Reviewers load no user configuration and no plugin. The one call of the
preflight that the guards must deny is started without these switches.

### Review proof trial (AISDLC-1921)

For each stored Codex review the driver writes a start record (role, reviewed
commit, nonce, hash of the role instructions on the target branch, session id)
and `checkCodexReview` (`pipeline-cli/src/attestation/codex-review-proof.ts`)
runs nine checks over it, the Codex session file and the hook marker:
`session-id`, `new-session`, `round-marker-and-commit`, `role-instructions`,
`outside-the-sandbox`, `age`, `read-only-single-turn`, `final-answer`,
`hook-marker`. The result goes to
`$CODEX_HOME/ai-sdlc-codex-review/trials/`. It is a trial: it changes neither
the round nor a verdict record.

Three checks are strict about what they cannot read (AISDLC-1983):

- `outside-the-sandbox` also fails on an MCP call that only `payload.type`
  shows, and when the session file or the `used` folder lies in a folder a
  sandboxed agent can write to.
- `read-only-single-turn` needs a `permission_profile` on each turn with the
  values Codex 0.177.3 writes: `type: managed`, `network: restricted`,
  `file_system.type: restricted` and only `read` entries. A missing or unknown
  value fails.
- `role-instructions` reads the role file on the target branch. A target ref
  that does not exist stores no trial and logs the ref; only a role file that is
  absent on an existing ref falls back to the installed plugin's.

**Known gap (Codex 0.177.3):** the reviewer is started with
`--ignore-user-config --disable plugins`, so the plugin's `SessionStart` hook
does not run in it, and Codex keeps hook trust in the user config that is
ignored. Real trials therefore fail `age` and `hook-marker`. The pipeline never
supplies a trust record itself. Closing the gap needs a way to load this one
trusted hook without giving the reviewer an MCP tool.

### Probe of a separate `CODEX_HOME` for reviewers (AISDLC-1983)

**Question:** in a second Codex home that holds only the sign-in and the marker
hook, does the hook fire in a reviewer started without `--ignore-user-config`,
is any MCP tool offered, and must the user sign in twice?

**Result (2027-01-02, `codex-cli 0.177.3`): not run. All three are open.** The
probe needs two steps that only the user can do: a sign-in for the new home,
and trust of its hook on the review screen of Codex. The task was run by an
agent, which does not copy a sign-in file and does not create a trust record.
Only `codex --version`, `codex --help`, `codex login --help` and
`codex exec --help` were run. The driver is unchanged.

The commands below have **not** been run. In particular, it is not tested that
Codex 0.177.3 reads a `hooks.json` of the home itself (row (a): user hooks were
not tested).

```bash
export PROBE_HOME="$HOME/.codex-review-probe"   # outside every writable folder
mkdir -p "$PROBE_HOME"
cat > "$PROBE_HOME/hooks.json" <<EOF
{"hooks": {"SessionStart": [{"hooks": [{"type": "command",
  "command": "node '<path to the ai-sdlc checkout>/ai-sdlc-plugin/hooks/codex-session-start.js'"}]}]}}
EOF
CODEX_HOME="$PROBE_HOME" codex login            # a second sign-in?
CODEX_HOME="$PROBE_HOME" codex                  # trust the one hook on the review screen
CODEX_HOME="$PROBE_HOME" codex mcp list --json  # expected: []
CODEX_HOME="$PROBE_HOME" codex exec -s read-only --ignore-rules --disable plugins \
  -c 'web_search="disabled"' 'Answer OK.'
ls "$PROBE_HOME/ai-sdlc-codex-review/markers"   # did the hook fire?
grep -r 'mcp__' "$PROBE_HOME/sessions"          # was an MCP tool offered?
```

The description of the `exec` tool holds an example with `mcp__`, so read each
match. A full probe also passes the other `--disable` and `-c` arguments of a
reviewer, listed in `codexExecArgs` (`pipeline-cli/src/codex/exec.ts`).

## Positioning

RFC-0012 defines two execution tiers:

| Tier | Claude Code path | Codex CLI status |
|---|---|---|
| Tier 1 attended | `/ai-sdlc execute <task-id>` runs in the main Claude Code session and dispatches plugin agents with `Agent(developer, code-reviewer, test-reviewer, security-reviewer)`. | Codex can act as the attended orchestrator, but it does not expose Claude Code's plugin `Agent` tool. Codex needs a host-level adapter or documented operator procedure for developer and reviewer dispatch. |
| Tier 2 unattended | `executePipeline()` runs deterministic steps and uses an injected `SubagentSpawner` for LLM boundaries. | Codex can be a future spawner only after there is a callable adapter boundary. A TypeScript spawner cannot call the conversation-only `spawn_agent` tool unless Codex exposes that bridge. |

The Codex path must preserve the RFC-0012 boundary: deterministic work stays
in `@ai-sdlc/pipeline-cli` and MCP tools; LLM work is the only harness-specific
part.

## Step Map

| RFC-0012 step | Claude Code Tier 1 primitive | Codex equivalent | Classification | Proposed Codex adapter shape |
|---|---|---|---|---|
| 0. Sweep merged worktrees | Slash command Bash and shared step/MCP wrapper. | Shell command or `next-step` (Step 0). | No change needed. Uses shared deterministic primitives. | Prefer MCP when available; shell fallback is acceptable because this step is pure git/GitHub cleanup. |
| 1. Validate task | Backlog MCP plus shared `validateTask`. | `next-step` (Step 1) or `node pipeline-cli/bin/ai-sdlc-pipeline.mjs validate-task`. | No change needed. Uses shared deterministic primitives. | Codex should fail closed on validation errors and should not create a worktree before this passes. |
| 2. Compute branch | Shared `computeBranchName` or MCP Step 2. | `next-step` (Step 2) or CLI compute branch command. | Needs Codex adapter guard. | Codex must trust the shared step only when it returns a valid slug and branch. If the task parser returns a block-scalar marker such as `>-` as the title, Codex must stop and file/fix the parser bug rather than hand-patching branch names. AISDLC-202.2 owns the durable fallback/regression test. |
| 3. Setup worktree | Shared `setupWorktree`. | `next-step` (Step 3) or CLI setup command. | No change needed. Uses shared deterministic primitives. | Codex should run this only after Step 2 returns a valid branch and worktree path. |
| 4. Begin task and write sentinel | Plugin task edit plus per-worktree `.active-task`. | `next-step` (Step 4) or plugin/backlog MCP plus sentinel write. | No change needed, with Codex workflow constraint. | Codex must write the sentinel inside the worktree and must not use a project-level sentinel. If parent and worktree backlog files diverge, stop and reconcile through the shared step. |
| 5. Build developer prompt | Shared `buildDeveloperPrompt`. | `next-step` (Step 5) or CLI prompt builder. | No change needed. Uses shared deterministic primitives. | The prompt should include the Codex harness note only outside the task contract, not by changing the developer return schema. |
| 5b. Spawn developer | Claude Code `Agent(developer)`. | Codex host `spawn_agent` worker, `codex exec`, or future Codex spawner. | Needs Codex adapter. | `CodexHarnessAdapter.spawnDeveloper({prompt, cwd, taskId}) -> DeveloperReturn`. It must load or embed the plugin developer instructions, set cwd to the worktree, and require the same JSON return expected by Step 6. |
| 6. Parse developer return | Shared `parseDeveloperReturnWithRetry`. | Same shared parser after Codex developer output is captured. | No change needed after adapter normalization. | Adapter must pass raw output and parsed JSON in a `SubagentResult`-compatible envelope so existing parser/retry code can run. |
| 7. Build review prompts | Shared `buildReviewPrompts`. | `next-step` (Step 7) or CLI prompt builder. | No change needed. Uses shared deterministic primitives. | Codex must preserve the returned reviewer-specific prompts and harness note. |
| 7b. Spawn reviewers | Claude Code `Agent(code-reviewer)`, `Agent(test-reviewer)`, `Agent(security-reviewer)` in parallel. | Codex host `spawn_agent` reviewers, `codex review`, or future Codex spawner. | Needs Codex adapter. | `CodexHarnessAdapter.spawnReviewers({prompts, cwd, taskId}) -> ReviewerVerdict[]`. It should run the three reviewers concurrently where the host supports it and return canonical reviewer verdicts, not prose summaries that need manual reshaping. |
| 8. Aggregate verdicts | Shared `aggregateVerdicts`. | `next-step` (Step 8) or shared function. | No change needed after adapter normalization. | Adapter output must be accepted directly by Step 8. Counts and approval should be derived by the shared aggregator, not by Codex prose. |
| 9. Iterate | Slash command prose loop plus shared prompt builders and aggregator. | Codex main-session loop or future `executePipeline()` with Codex spawner. | Needs Codex adapter. | Adapter must support repeated developer and reviewer calls with feedback. Iteration count and cap stay in shared pipeline logic. |
| 10. Finalize and sign | Shared `finalizeTask`, plugin `task_complete`, verdict file, signer. | Shared finalize plus Backlog MCP `task_complete` or equivalent atomic move. | Needs Codex adapter and AISDLC-203 dependency. | Codex finalization must not manually copy task files. It must use Backlog MCP `task_complete` or a shared deterministic completion helper, then verify the task ID exists in exactly one backlog location. |
| 10.5. Rebase/hash oracle where configured | Signer/hash helper. | Same signer/hash helper. | No change needed. Uses shared deterministic primitives. | Codex should not re-sign if the reviewed content hash changed without rerunning reviewers. |
| 11. Push and open PR | Shared `pushAndPr`. | `next-step` (Step 11) or shared function. | No change needed. Uses shared deterministic primitives. | Codex must never force-push, merge, close PRs, or delete branches. |
| 12. Sibling PRs | Shared `siblingPrs`. | `next-step` (Step 12) or shared function. | No change needed. Uses shared deterministic primitives. | Codex should pass through `filesChangedExternal` from the developer return. |
| 13. Cleanup sentinel | Shared `cleanupTask`. | `next-step` (Step 13) or shared function. | No change needed. Uses shared deterministic primitives. | Codex must run cleanup in a finally-style path on success and failure. |

## Codex Adapter Contract

AISDLC-202.2 should introduce a small adapter boundary rather than letting
each Codex run reconstruct the JSON contracts by hand.

Minimum interface:

```typescript
export interface CodexHarnessAdapter {
  readonly harness: { name: 'codex-cli'; version: string };

  spawnDeveloper(args: {
    taskId: string;
    prompt: string;
    cwd: string;
  }): Promise<SubagentResult>;

  spawnReviewers(args: {
    taskId: string;
    prompts: Array<{ reviewer: ReviewerType; prompt: string }>;
    cwd: string;
  }): Promise<SubagentResult[]>;
}
```

The adapter can be implemented in one of two ways:

| Option | How it works | Status |
|---|---|---|
| Host-tool adapter | Codex main session dispatches `spawn_agent` and passes normalized results into shared steps. | Works manually today, but cannot be called from TypeScript without host support. Good for a documented attended Codex workflow. |
| CLI subprocess adapter | `@ai-sdlc/pipeline-cli` shells out to `codex exec` with prompts that embed the plugin agent instructions. | Candidate for `--spawner codex`, but needs tests proving non-interactive Codex output can reliably return the required JSON. |

The adapter must return `SubagentResult` envelopes compatible with the existing
pipeline parser:

```typescript
{
  type: 'developer' | 'code-reviewer' | 'test-reviewer' | 'security-reviewer',
  output: string,
  parsed?: unknown,
  status: 'success' | 'timeout' | 'error',
  error?: string,
  durationMs: number
}
```

## Reviewer Verdict Shape

Codex reviewer dispatch must return canonical `ReviewerVerdict` objects before
Step 8. The AISDLC-201 run manually converted Codex reviewer summaries into
the signer input. That is the wrong long-term shape.

Canonical verdict:

```json
{
  "agentId": "test-reviewer",
  "harness": "codex-cli",
  "approved": true,
  "findings": [],
  "summary": "No blocking findings."
}
```

Findings must use the shared severity vocabulary:

```json
{
  "severity": "major",
  "file": "pipeline-cli/src/cli/execute.test.ts",
  "line": 123,
  "message": "Regression coverage is missing for explicit real spawner planning."
}
```

The Step 8 aggregator accepts `findings` as an array. The signing script in
`ai-sdlc-plugin/scripts/sign-attestation.mjs` currently expects the verdict
file to be a raw array of reviewer verdicts. AISDLC-202.3 should remove the
manual wrapper-to-array reshaping by making the Codex finalization path write
the shape the signer consumes.

## Known Gaps From AISDLC-201

| Gap | What happened | Resolution path |
|---|---|---|
| Step 2 branch slug fallback | MCP Step 2 returned a malformed branch based on a parsed title of `>-`, so the Codex run hand-created `ai-sdlc/aisdlc-201-safe-execute-default-mock`. | AISDLC-202.2 should add a regression for block-scalar titles and ensure the shared parser/slug step returns a valid slug or fails before worktree creation. Codex should not hand-patch branch names during normal operation. |
| Reviewer dispatch context | Codex generic subagents received Step 7 prompts, but not the native Claude Code plugin agent runtime. | AISDLC-202.2 should define how the Codex adapter loads plugin agent instructions or equivalent role context for developer, code-reviewer, test-reviewer, and security-reviewer. |
| Reviewer verdict JSON reshaping | The aggregate MCP result was wrapped, while the signer expected a raw reviewer verdict array. Codex manually rewrote `.ai-sdlc/verdicts/<task>.json`. | AISDLC-202.3 should make the Codex finalization path write signer-ready verdict files and record `harness: codex-cli` in the signed claims. |
| Backlog completion | The first Codex run added a completed task file in the PR worktree while the parent checkout still had the original task file in `backlog/tasks/`. | AISDLC-203 and AISDLC-202.3 must require Backlog MCP `task_complete` or an equivalent shared atomic move helper, plus a duplicate check across `backlog/tasks/` and `backlog/completed/`. |
| TypeScript spawner bridge | `spawn_agent` is a Codex host tool, not a library API available to `executePipeline()`. | AISDLC-202.2 must choose between a host-tool attended adapter and a `codex exec` subprocess adapter before advertising `--spawner codex` as a real CLI option. |

## Current Operator Guidance

AISDLC-202.2 through AISDLC-202.4 + AISDLC-247 + AISDLC-251 have shipped.
The Codex execution path is operational for cross-harness review and for
programmatic `--spawner codex` dispatch.

1. **Default path:** Use `/ai-sdlc execute <task-id>` in Claude Code for the
   supported subscription-billed Tier 1 path. This remains the primary
   production path.
2. **Cross-harness review (Claude develops, Codex reviews):** Spawn
   `code-reviewer-codex` and `test-reviewer-codex` alongside the standard
   `security-reviewer`. See
   [`docs/operations/cross-harness-review.md`](./cross-harness-review.md)
   for the full procedure.
3. **Programmatic Codex dispatch (`--spawner codex`):** Use the canonical
   bridge script shipped at `scripts/codex-spawn-agent-bridge.mjs` (AISDLC-251).
   You no longer need to write your own bridge. Set `CODEX_SPAWN_AGENT_BIN`
   to the canonical script and pass `--spawner codex` to
   `ai-sdlc-pipeline execute`:

   ```bash
   export CODEX_SPAWN_AGENT_BIN="$(pwd)/scripts/codex-spawn-agent-bridge.mjs"
   node ./pipeline-cli/bin/ai-sdlc-pipeline.mjs execute AISDLC-NNN --run --spawner codex
   ```

   **Pilot procedure:**

   a. Ensure `codex` CLI 0.177.3+ is on your PATH and authenticated.
   b. Set the env var as shown above — point it at the canonical bridge.
   c. Run `ai-sdlc-pipeline execute <task-id> --run --spawner codex`.
   d. The bridge invokes `codex exec -s workspace-write --skip-git-repo-check
      --color never` for developer dispatch and `codex exec -s read-only
      --skip-git-repo-check --color never` for reviewer dispatch. The developer
      agent needs write access to the task worktree; reviewers remain read-only.
      The composed prompt is sent on stdin with `-` as the prompt argument.
      DO NOT add `--quiet` or `--model o4-mini`: both failed with
      ChatGPT-account auth when tested in AISDLC-249/247 on an earlier version
      ("unexpected argument" and HTTP 400).
   e. Per-field overrides: add safe model/provider options such as
      `"extraArgs": ["--model", "gpt-5.4"]` in the request envelope if your
      Codex auth supports them. The canonical bridge strips config, sandbox,
      cwd, and writable-root overrides so callers cannot relax the selected
      sandbox mode.

   The bridge implements the JSON-line wire protocol from
   `pipeline-cli/src/runtime/spawners/codex-harness.ts`:
   reads `{ agentType, systemPrompt, userPrompt, cwd, timeoutMs }` from stdin,
   invokes `codex exec`, writes `{ output, parsed? }` to stdout. Empty stdout
   from the bridge or from `codex exec` is treated as a bridge error with
   diagnostics, not as an empty developer JSON envelope.

4. **Developer dispatch via Codex (Codex develops, Claude reviews):** The
   attended path works today via the Codex host's `spawn_agent` tool. Use the
   Claude Code reviewer variants (no `-codex` suffix) as reviewers — they
   provide the cross-harness independence benefit in this direction.
