# AI-SDLC Plugin

Claude Code plugin providing governance rules, review subagents, and MCP tools for the AI-SDLC framework.

## Subagents (`agents/`)

Plugin subagents are `.md` files with YAML frontmatter declaring tool grants, the harness, and the agent role.

> **Harness note:** Claude Code filters the `Agent` tool out of plugin subagent sessions one level deep — plugin subagents cannot spawn other subagents. The `/ai-sdlc:execute` slash command (main session) spawns the developer + reviewers directly.

### Developer

| Agent | Harness | Description |
|-------|---------|-------------|
| `developer` | `claude-code` | Implements backlog tasks end-to-end: plan, code, verify, commit, push, open PR |

### Reviewers — Claude variants (default)

Run inside Claude Code sessions. Spawned by `/ai-sdlc:execute` Step 7b.

| Agent | Model | Description |
|-------|-------|-------------|
| `code-reviewer` | sonnet | Code quality review: bugs, logic errors, conventions |
| `test-reviewer` | sonnet | Test coverage review: existence, quality, edge cases |
| `security-reviewer` | opus | Security review: OWASP vulnerabilities, injection, secret exposure |

### Reviewers — Codex variants (cross-harness)

Shell out to `codex exec` internally. Use when the developer ran on Claude Code (cross-harness independence) or when Codex is preferred for cost/latency reasons.

**Spawning:** `Agent(subagent_type='ai-sdlc:code-reviewer-codex')` in a slash command body, or by choosing the `-codex` suffix in the `/ai-sdlc:execute` harness selection step.

| Agent | Harness | Description |
|-------|---------|-------------|
| `code-reviewer-codex` | `codex` | Code quality review via Codex CLI (`codex exec --model o4-mini`) |
| `test-reviewer-codex` | `codex` | Test coverage review via Codex CLI (`codex exec --model o4-mini`) |

> **Why no `security-reviewer-codex`?** Security review stays on Claude Opus (per `feedback_subagent_model_selection.md`) for its reasoning-heavy OWASP analysis. Codex variants are alternatives only for code/test review where o4-mini is adequate.

All Codex reviewer variants return the **same JSON envelope** as their Claude counterparts:

```json
{
  "approved": true,
  "findings": [
    { "severity": "minor", "file": "src/foo.ts", "line": 42, "message": "..." }
  ],
  "summary": "Overall assessment in 1-2 sentences"
}
```

This makes harness selection transparent to the Step 8 verdict aggregator — no parsing changes needed.

### Utility agents

| Agent | Harness | Description |
|-------|---------|-------------|
| `rebase-resolver` | `claude-code` | Resolves mechanical rebase conflicts (CHANGELOG, lock files, prettier drift) |
| `refinement-reviewer` | `claude-code` | Stage B Definition-of-Ready evaluator (RFC-0011 Phase 2b semantic gates) |

## Slash Commands (`commands/`)

| Command | Description |
|---------|-------------|
| `/ai-sdlc:execute <task-id>` | Full pipeline: worktree → developer → 3 reviewers → PR |
| `/ai-sdlc:orchestrator-tick`, `dispatch-worker`, `execute-parallel*` | Retired (AISDLC-763): one-paragraph pointers to [`cli-hierarchy`](../docs/operations/cli-hierarchy.md). |
| `/ai-sdlc:review-pr` | Standalone review pass on the current branch |
| `/ai-sdlc:rebase <pr>` | Mechanical rebase + re-sign of an open PR |
| `/ai-sdlc:triage` | Issue triage (DOR evaluation + PPA trust) |
| `/ai-sdlc:pipeline-status` | Pipeline status summary |
| `/ai-sdlc:cleanup [<task-id>]` | Remove stale worktrees |

## Skills (`skills/`)

| Skill | Description |
|-------|-------------|
| `ai-sdlc-governance` | Auto-loaded governance rules, blocked actions, and pre-commit checklist |
| `decision-rubric` | Five-part rubric (problem → research → options → recommendation + counter-argument → question) for putting non-trivial design/policy decisions to the operator; applies to open questions from any work item (RFC, backlog task, GitHub/Jira/Linear issue) |

## macOS: `CLAUDE_CODE_SHELL`

macOS ships bash 3.2 as `/bin/bash`; on macOS, set `CLAUDE_CODE_SHELL` to a newer shell (for example `export CLAUDE_CODE_SHELL=/opt/homebrew/bin/bash` or `/bin/zsh`) before starting Claude Code if it refuses a command block with exit 126. The `/ai-sdlc:execute` blocks are one-line script calls written to run under bash 3.2 regardless.

## Install topologies + path resolution (AISDLC-245.4, AISDLC-272, AISDLC-557)

Slash command bodies invoke `@ai-sdlc/pipeline-cli` CLIs and plugin-internal scripts. They must work across **six distinct install topologies**:

| # | Topology | `CLAUDE_PLUGIN_DIR` | `CLAUDE_PLUGIN_ROOT` | `pipeline-cli` location |
|---|----------|---------------------|----------------------|-------------------------|
| 1 | Remote marketplace install (bundled deps) | Set — deps present | Set | `$CLAUDE_PLUGIN_DIR/node_modules/@ai-sdlc/pipeline-cli/` |
| 2 | Local marketplace install (no npm install) | Set — **deps missing** | Set | Self-heal via `install-runtime-deps.sh`, then probe cache |
| 3 | Marketplace (env injection variant) | Unset | Set — deps present | `$CLAUDE_PLUGIN_ROOT/node_modules/@ai-sdlc/pipeline-cli/` |
| 4 | Plugin cache probe (env unset) | Unset | Unset | `~/.claude/plugins/cache/<mp>/ai-sdlc/<version>/node_modules/@ai-sdlc/pipeline-cli/` (read-only — never self-heals) |
| 5 | Dogfood monorepo (this repo) | Unset | Unset | `$(pwd)/pipeline-cli/` relative to repo root |
| 6 | **Self-location fallback (AISDLC-557, last resort)** | Unset | Unset | Self-heal against the directory `resolve-pipeline-cli.sh` itself lives in |

> **Why topology 2 exists:** The local marketplace installer (`/claude plugin install` against a local `marketplace.json`) copies plugin files to `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/` but does NOT run `npm install`. So `runtimeDependencies` declared in `plugin.json` are never installed for local marketplace setups. The `scripts/install-runtime-deps.sh` self-heal script fills this gap.

> **Why topology 6 exists (AISDLC-557):** a second adopter report found that when `CLAUDE_PLUGIN_DIR` and `CLAUDE_PLUGIN_ROOT` are BOTH unset, self-heal was completely unreachable — topologies 1-3 are the only ones that ever attempt it, and topology 4 (cache probe) deliberately stays read-only (see the security note in `resolve-pipeline-cli.sh` — that's the PR #482 fix for the cache-WALK vulnerability, which is a different failure mode from this one). Topology 6 derives the plugin dir from `resolve-pipeline-cli.sh`'s own on-disk location as a genuine last resort, so self-heal gets a chance to run even when neither env var made it through. This does NOT reintroduce the PR #482 vulnerability: topology 6 only ever targets the exact directory the currently-executing script lives in — no directory is walked, compared, or selected the way the removed cache-walk topology did.

### Resolution algorithm

`scripts/resolve-pipeline-cli.sh` tries each topology in order and exits 0 with the path on the first match, or exits 1 with a clear actionable error naming the broken topology:

```
1. $CLAUDE_PLUGIN_DIR/node_modules/@ai-sdlc/pipeline-cli/bin exists → use it
2. $CLAUDE_PLUGIN_DIR set but deps missing → self-heal via install-runtime-deps.sh
3. $CLAUDE_PLUGIN_ROOT/node_modules/@ai-sdlc/pipeline-cli/bin exists → use it
4. Plugin cache (AISDLC-1327), in this order:
   a. the install entry of this project in ~/.claude/plugins/installed_plugins.json
      (key starts with `ai-sdlc@`; the `project`/`local` entry whose projectPath is the
      project dir or its nearest ancestor, else the `user` entry; used only when its
      installPath exists)
   b. last resort, stderr says no install entry matched:
      ~/.claude/plugins/cache/*/ai-sdlc/*/node_modules/... → use highest version
5. $(pwd)/pipeline-cli/bin exists → use it (dogfood monorepo)
6. Self-location fallback: neither env var set → self-heal against the dir
   this script itself lives in, then retry (AISDLC-557, last resort)
7. Nothing found → exit 1 with actionable error + PIPELINE_CLI_BIN override hint
```

### Usage in slash command bodies

**Rule: never hardcode `node pipeline-cli/bin/cli-XXX.mjs` or `node ai-sdlc-plugin/scripts/XXX.mjs` in a slash command body.** Use the portable preamble. It resolves the plugin root in this order and stops at the first folder that exists on disk: `CLAUDE_PLUGIN_DIR`, `CLAUDE_PLUGIN_ROOT`, `./ai-sdlc-plugin` (the monorepo), then the install entry of the current project in `~/.claude/plugins/installed_plugins.json` (a `project` or `local` entry for the working directory or its nearest ancestor, else the `user` entry; skipped when its `installPath` is missing). When none exists it prints one line naming both variables and the registry file and exits non-zero. The block is identical in every command (`commands/plugin-root-preamble.test.mjs` enforces it):

```bash
# PLUGIN_SCRIPTS_DIR — resolves plugin-internal scripts (compute-slug.mjs etc.):
# Must be set FIRST — resolve-pipeline-cli.sh lives under PLUGIN_SCRIPTS_DIR.
# >>> plugin-root preamble
unset PLUGIN_SCRIPTS_DIR
for _c in "${CLAUDE_PLUGIN_DIR:-}" "${CLAUDE_PLUGIN_ROOT}" "$(pwd)/ai-sdlc-plugin" "$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"; do
  [ -n "$_c" ] && [ -d "$_c" ] && PLUGIN_SCRIPTS_DIR="$_c/scripts" && break
done
[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: set CLAUDE_PLUGIN_DIR or CLAUDE_PLUGIN_ROOT, or install it (see ~/.claude/plugins/installed_plugins.json)" >&2; exit 1; }
# <<< plugin-root preamble

# PIPELINE_CLI_BIN — resolves across all 5 install topologies (AISDLC-272).
# Override: export PIPELINE_CLI_BIN=/path/to/pipeline-cli/bin to skip resolution.
if [ -z "${PIPELINE_CLI_BIN:-}" ]; then
  PIPELINE_CLI_BIN=$(bash "$PLUGIN_SCRIPTS_DIR/resolve-pipeline-cli.sh") || exit 1
fi
```

Then invoke CLIs as:

```bash
# pipeline-cli binary
node "$PIPELINE_CLI_BIN/cli-deps.mjs" preflight "$TASK_ID" ...

# plugin-internal script
node "$PLUGIN_SCRIPTS_DIR/compute-slug.mjs" "$TASK_FILE"
```

### Manual self-heal (local marketplace installs)

If you installed via a local marketplace and `@ai-sdlc/pipeline-cli` is missing:

```bash
bash ~/.claude/plugins/cache/ai-sdlc-local/ai-sdlc/<version>/scripts/install-runtime-deps.sh
```

Or override `PIPELINE_CLI_BIN` in your shell before launching Claude Code:

```bash
export PIPELINE_CLI_BIN=/path/to/ai-sdlc/pipeline-cli/bin
```

**Note on `CLAUDE_PLUGIN_ROOT`:** for plugin-internal scripts already using `${CLAUDE_PLUGIN_ROOT}` (e.g. `sign-attestation.mjs` invocations in `/ai-sdlc:execute` Step 10.5 and `/ai-sdlc:rebase`), leave those unchanged — Claude Code substitutes the plain `${CLAUDE_PLUGIN_ROOT}` text in command and agent bodies, but does not export the variable to the Bash tool environment, so never write the `${CLAUDE_PLUGIN_ROOT:-...}` or `$CLAUDE_PLUGIN_ROOT` forms there.

### Troubleshooting: pin bumped but runtime still stale after `/plugin update` (AISDLC-608)

**Symptom:** you (or an adopter) bump the plugin version — raising a `runtimeDependencies` pin
in `plugin.json`, e.g. `@ai-sdlc/pipeline-cli` from `>=0.24.0` to `>=0.24.1` — run
`/plugin update`, but the installed `node_modules/@ai-sdlc/pipeline-cli` stays on the
already-installed 0.24.0. Tools keep behaving as if the fix that motivated the bump never
shipped.

**Why this happens:** `/plugin update` swaps the plugin's files (including the new pin in
`plugin.json`) but Claude Code does **not** invoke `npm install` as part of that swap, and it
cannot be hooked directly (not exposed to plugins). The only lever the plugin has is its own
`SessionStart` hook (`hooks/session-start.js`), which runs a version-convergence check
(`scripts/check-stale-runtime-deps.mjs`, AISDLC-580) and self-heals automatically — but only
the next time a session actually starts. Two things can additionally mask this:

- **A slow-but-reachable registry check.** The stale-check's `npm view` round-trip is
  bounded by a timeout; a genuine timeout must not be mistaken for "confirmed up to date" —
  if you see a session-start banner reading `⚠ ai-sdlc could not confirm runtime deps are up
  to date (registry check timed out)`, that's exactly this case (AISDLC-608 AC-1). It is
  advisory, not a hard failure — use the recovery command below to force a definitive answer.
- **A mid-session `/plugin update`.** Since only `SessionStart` can trigger the self-heal, a
  pin bump applied while a session is already running won't take effect until you reload or
  start a new session.

**Recovery — force a clean re-resolve on demand.** Run this from your project directory in
any terminal. `CLAUDE_PLUGIN_ROOT` is not set in your own shell, so the first line looks up the
install Claude Code uses for this project in `~/.claude/plugins/installed_plugins.json` (the
same lookup as the command preamble above):

```bash
PLUGIN_DIR="$(node -e 'const f=require("fs"),p=require("path"),r=(d)=>{try{return f.realpathSync(d)}catch(e){return d}};try{const g=JSON.parse(f.readFileSync(p.join(require("os").homedir(),".claude/plugins/installed_plugins.json"))).plugins,s=[];for(const k in g)if(k.startsWith("ai-sdlc@"))s.push(...g[k]);const o=[];for(let d=process.cwd(),u;u!==d;d=p.dirname(d)){u=d;for(const e of s)if(e.scope!="user"&&e.scope!="managed"&&e.projectPath&&r(e.projectPath)==d)o.push(e)}for(const e of s)if(e.scope=="user")o.push(e);console.log(o.find((e)=>f.existsSync(e.installPath)).installPath)}catch(e){}' 2>/dev/null)"
bash "${PLUGIN_DIR:?ai-sdlc plugin not found in ~/.claude/plugins/installed_plugins.json}/scripts/install-runtime-deps.sh" "$PLUGIN_DIR" --force
```

`--force` (alias `--reinstall`) unconditionally removes every managed `@ai-sdlc/*`
runtime-dep directory and reinstalls against the pins currently declared in `plugin.json` —
bypassing both the file-existence idempotence gate and the version-convergence check
entirely, so it always converges regardless of what's currently installed. Reload or restart
your Claude Code session afterward so the already-running MCP server / pipeline-cli process
picks up the freshly installed version.

If you see a session-start banner reading `⚠ ai-sdlc runtime deps were stale — auto-upgrading
now (...)`, no action is needed — the self-heal already ran; the banner is informational
(AISDLC-608 AC-3). Run the `--force` command above only if a tool still behaves unexpectedly
after that session starts.

**Enforcement:** `ai-sdlc-plugin/commands/execute.test.mjs` contains assertions (AISDLC-245.4 + AISDLC-272 suites) that scan the command body for bare `node pipeline-cli/bin/...` invocations and fail the test run if found. `ai-sdlc-plugin/scripts/resolve-pipeline-cli.test.mjs` tests each topology in isolation. When adding a new slash command, copy the path-resolution preamble above and add a similar regression test.

## Review verdict gate (RFC-0061)

Adopters no longer need a signing key. Attestation signing is gone: the merge gate
reads the review verdict record (`cli-attestation verdict-check`), and a v6 envelope
is refused with `attestation-schema-v6-refused`. The `init-signing-key` command and the
keyring prerequisite were removed in RFC-0061 phase 3.

## Pre-push hook and the verdict record (RFC-0061, AISDLC-1261)

`/ai-sdlc:execute` Step 10 writes reviewer verdicts to
`.ai-sdlc/verdicts/<task-id>.json`; the merge gate reads that review verdict
record (`cli-attestation verdict-check`). Nothing is signed at push time, and
`check-attestation-sign.sh` no longer ships.

`ai-sdlc init --with-attestation` / `--add attestation` still writes a
sentinel-keyed (`# ai-sdlc:attestation-sign-block`) no-op block into
`.husky/pre-push` (or `.git/hooks/pre-push`), so re-runs stay idempotent. A
hook written by an older release that still names the removed script is
reported by `ai-sdlc doctor` as `pre-push: stale attestation-sign reference`;
`doctor --fix` or a re-run of `init` rewrites it.

## `ai-sdlc init` — CI-safe by default (AISDLC-263)

`ai-sdlc init` runs the interactive feature wizard by default. When `process.stdin` is not a TTY (CI runners, agent bash sessions, Docker containers without `-it`, piped input), the wizard automatically falls through to `--yes` defaults — all features on — rather than hanging or throwing an unhandled error.

```bash
# These all work without hanging or prompting:
ai-sdlc init               # in any CI step / agent bash
ai-sdlc init < /dev/null   # explicit non-TTY simulation
```

When auto-fall-through fires, the CLI prints:

```
Non-TTY stdin detected — auto-accepting all feature defaults (equivalent to --yes).
Pass --yes explicitly to suppress this message.
```

To be explicit, pass `--yes` (recommended for CI scripts — makes intent clear and suppresses the auto-fall-through log line):

```bash
ai-sdlc init --yes
```

## Cross-harness review

See `docs/operations/cross-harness-review.md` for the bidirectional convention, cost/latency comparison, and Codex CLI prerequisites.

## MCP Server (`mcp-server/`)

The plugin bundles an MCP server (`@ai-sdlc/plugin-mcp-server`) exposing task management and verdict aggregation tools. See `mcp-server/src/tools/` for the tool definitions.

## Testing

```bash
# Agent definition tests (Node built-in runner)
node --test ai-sdlc-plugin/agents/agents.test.mjs

# Command body tests
node --test ai-sdlc-plugin/commands/execute.test.mjs

# Path resolution topology tests (AISDLC-272)
node --test ai-sdlc-plugin/scripts/resolve-pipeline-cli.test.mjs

# MCP server tests (Vitest)
pnpm --filter @ai-sdlc/plugin-mcp-server test
```
