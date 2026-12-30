# `ai-sdlc doctor` — project config-health audit

**Status:** Active (AISDLC-578, extends the attestation-governance check shipped in AISDLC-560)
**Audience:** AI-SDLC operators and adopters auditing an installed project's configuration.
**Companion command:** `/ai-sdlc doctor` (slash command wrapper)
**Code surface:** `orchestrator/src/cli/commands/doctor.ts` (command + entry point), `orchestrator/src/cli/commands/doctor-checks.ts` (check registry)

---

## TL;DR

```bash
ai-sdlc doctor              # read-only audit, human-readable table
ai-sdlc doctor --format json   # machine-readable result set
ai-sdlc doctor --codex-denied-call  # also make one harmless Codex call the guards must deny
ai-sdlc doctor --fix        # apply the safe/mechanical auto-fixes, then re-report
ai-sdlc doctor --strict     # exit non-zero on warn severity too (default: only fail exits non-zero)
```

`/ai-sdlc init` (plugin command, `cli-init` in pipeline-cli; scaffolds everything in the required-config manifest) scaffolds a correct project once. Nothing re-validates the
setup afterward — config drifts, runtime/plugin versions lag, files get
hand-edited, and some failure modes (a missing/malformed
`.ai-sdlc/agent-role.yaml`, for example) fail silently. `ai-sdlc doctor` is
the "go looking for drift" command: it audits the live project against
what a compliant install should look like and reports pass/warn/fail per
check with a one-line remediation.

**This is a LOCAL, read-by-default audit.** No network calls except the
ones individual checks make deliberately (fetching the plugin marketplace
version, resolving an npm registry pin) — never a phone-home / telemetry
call. Upstream reporting (an opt-in, anonymized "file this as a GitHub
issue" flow) is a separate, not-yet-built RFC that extends RFC-0025; this
command's typed result shape (`anonymizableEvidence` per finding) is the
extension seam for that RFC, not an implementation of it.

## Required configuration (AISDLC-910)

One manifest (`pipeline-cli/src/config-manifest/manifest.ts`) lists every
`.ai-sdlc/` file the attestation and review pipeline reads, each with the
config version that first required it (`since`). `/ai-sdlc init` scaffolds
from it and records `configVersion` in `.ai-sdlc/config-version.yaml`;
`/ai-sdlc execute` Step 1 refuses before any worktree or dev dispatch when an
entry is missing; the `config-manifest` doctor check reports the same entries
with the same wording; SessionStart prints one line when `configVersion` is
older than the newest `since`. `doctor --fix` scaffolds entries that need no
operator input; the keyring and pipeline need `/ai-sdlc init`. Set
`AI_SDLC_SKIP_CONFIG_PREFLIGHT=1` only to bypass the preflight in an emergency.

## Check registry

Each check is an independent, pure function of `{ projectDir, adapters }`
that returns one or more typed findings:

```ts
interface DoctorCheckResult {
  id: string;
  severity: 'pass' | 'warn' | 'fail';
  title: string;
  remediation?: string;
  anonymizableEvidence?: Record<string, unknown>;
}
```

Checks currently implemented (see `DOCTOR_CHECKS` in `doctor-checks.ts`):

| id | What it audits | Reuses |
|---|---|---|
| `codex` | With `codex` installed, one result each for: version (fail below the minimum or when unreadable, warn when newer than the last tested), hooks (every guard present, enabled and trusted; only a warning while the generated plugin is not installed in Codex), models (the account offers each model of the `codex:` table; warn when the project has no table) and an old imported ai-sdlc plugin (warn). Without `codex`, one `pass` that says the checks were skipped. It calls no model; `--codex-denied-call` adds the denied-call result, which uses your Codex plan. See [Codex install](codex-execution-path.md#install) (AISDLC-1918) | `codexPreflight` in `pipeline-cli` |
| `knowledge-backend` | The RFC-0053 knowledge store backend (`knowledge.backend` in `.ai-sdlc/context.yaml`). `files` (the default) passes without running anything. For any other backend: fail when `knowledge.backendModule` does not resolve or the backend is not registered, fail when its factory does not open (or `localPaths()` throws), fail for each path it declares in `localPaths()` that is inside the repository and not git-ignored; warn when it declares no local paths; otherwise pass (AISDLC-1433). See [knowledge-store.md](knowledge-store.md#store-backend-dec-0427) | `cli-context check-backend --format json` |
| `plugin-version` | Installed plugin version vs. latest published | `ai-sdlc-plugin/hooks/check-plugin-version.js --print` (`--deps` prints only the runtime dependency lines, with no network call, AISDLC-1271) |
| `runtime-deps-pins` | `runtimeDependencies` pins resolve to what's installed; flags `^0.x` caret traps (AISDLC-574) | `ai-sdlc-plugin/scripts/check-stale-runtime-deps.mjs` (AISDLC-580) |
| `manifests-agree` | `plugin.json` and `.claude-plugin/plugin.json` agree on version + pins (AISDLC-558) | — |
| `plugin-install-entries` | WARNs on plugin install entries pinned below the newest cached version; FAILs when the project entry points at a missing folder; read-only, no fix (AISDLC-1327) | — |
| `attestation-governance` | Attestation required-but-unconfigured; branch protection requiring `ai-sdlc/attestation` directly (AISDLC-388 misconfiguration) | `checkAttestationGovernance` (AISDLC-560) |
| `marketplace-catalog-drift` | Marketplace catalog cache lags the source-of-truth version — the `/plugin` "already at latest" false negative | — |
| `npm-dist-tag-reachability` | Every `runtimeDependencies` pin actually resolves on the configured npm registry | — |
| `decision-rubric-shadow` | Warns when `~/.claude/skills/` holds a copy of the decision-rubric skill that shadows the plugin skill: a real `decision-rubric` directory, a `decision-rubric` symlink to anywhere but a plugin's `skills/decision-rubric` (a directory whose plugin root has `.claude-plugin/`), or another skill directory whose `SKILL.md` front matter says `name: decision-rubric` (a backup left in `skills/` still loads). A symlink to a plugin copy passes. The fix: replace it with that symlink (AISDLC-1451) | — |
| `orphaned-vitest-workers` | Warns on `vitest` workers with parent pid 1 older than 2 minutes (left by a killed test run) and prints the `kill` command; prints nothing when there are none (AISDLC-681) | `ps` |
| `worktree-hooks` | Warns on every worktree under `.worktrees/` whose git hooks directory (asked of git with `rev-parse --git-path hooks`, never assumed to be `.husky`) has no executable `pre-push` while the main checkout has one, and names the main checkout's hooks directory. Quiet when all are fine or when the main checkout has no `pre-push` (none expected). `--fix` runs `pnpm run prepare` in each affected worktree that has `node_modules` and reports the ones it skipped for lacking it (AISDLC-693) | `git`, `pnpm` |
| `hierarchy-launch-env` | Warns for each running `cli-hierarchy` session whose tmux `#{pane_start_command}` lacks `AI_SDLC_HIERARCHY_SESSION=<name>` and `AI_SDLC_HIERARCHY_ROLE=<role>` (the env the lease-push hook binds an executor by), and names the fix: `cli-hierarchy down --role <role>` then `up` from the main checkout's build. Quiet with no roster or when tmux cannot report the command (AISDLC-791) | `tmux` |
| `vscode-hierarchy-terminals` | Only when `TERM_PROGRAM=vscode`: warns when the hierarchy terminals extension is missing (remediation has `code --install-extension`), when it is installed but not active in this window with its current build (reload the window), and when it is active in two windows covering this repo (names both folders; set `aiSdlc.hierarchy.enabled: false` in the unwanted one). `--fix` reinstalls a stale vsix and never reloads the window (AISDLC-1118). See [VS Code users](cli-hierarchy.md#vs-code-users) | `code` |
| `stale-repo-build` | Warns when the repo's own `pipeline-cli` build is missing or older than its sources (`resolve-pipeline-cli.sh --strict` exits 1), so dispatch would run old code; names `pnpm --filter @ai-sdlc/pipeline-cli build`. Passes as not applicable in repos without the script (AISDLC-988) | `bash` |
| `gh-auth` | Fails when `gh auth status` exits non-zero; names `gh auth login` (AISDLC-1356) | `gh` |
| `backlog-tasks` | Warns when `backlog/tasks/` is missing; `--fix` creates it (AISDLC-1356) | — |
| `webhook-config` | Warns (never fails) when there is no webhook secret, the secret file is refused, or `webhook.json` records no feed. The secret is read from `~/.ai-sdlc/webhook-secrets/<board-dir-name>-<hash>`, else `AI_SDLC_WEBHOOK_SECRET`; a `tunnel` feed reads the variable only. `cli-hierarchy webhook rotate-secret` replaces it; `gh webhook forward` still receives the value as a process argument (see cli-hierarchy.md) (AISDLC-1356, AISDLC-1705) | — |
| `scheduler-alive` | Warns when the pid in `reconcile-scheduler.json` is absent or dead; names `cli-hierarchy up` (AISDLC-1356) | — |
| `node-version` | Fails when `.nvmrc` names a Node not installed under nvm, or the running Node is below `package.json` engines (AISDLC-1356) | — |
| `context-retrieval` | Warns when the load rows of the last 7 days under `.ai-sdlc/context/sessions/` number at least 20 and every one is `error` or `timeout`; gives the counts and the `cli-context` path the hook resolves, or that none was found. The hook fails open, so nothing else reports this. Passes with fewer rows or no directory; read-only (AISDLC-1766) | — |
| `review-config` | Says whether `.ai-sdlc/review-config.yaml` is present or the built-in default applies (AISDLC-1356) | — |
| `hook-env-hygiene` | Fails when a git hook in `.husky/` (only the names in githooks(5); other files are skipped) runs a command before `GIT_DIR` and `GIT_WORK_TREE` are unset (`unset`, or `env -u` on each command). It reads the hook files and never runs them; it warns when a hook has control flow or other shell it cannot follow before that point, so put the `unset` at the top (AISDLC-1129, AISDLC-1671) | — |
| `force-push-policy` | The effective `spec.governance.allowForcePush` value and where it came from: the `leaseOnOwnBranch` default (key unset or no `agent-role.yaml`), an explicit value (`never`, `leaseOnOwnBranch` or `lease`) in `.ai-sdlc/agent-role.yaml`, or a malformed value that fails closed to `never` (warn). See [governance](../api-reference/governance.md) (AISDLC-710) | — |
| `judgment-layer` | The judgment layer config (`.ai-sdlc/judgment-config.yaml`); see below | `loadJudgmentConfig` (RFC-0049) |
| `capability-liveness` | Table of registered capabilities; `fail` when a capability required in `.ai-sdlc/capabilities.yaml` (base ref only) is degraded or never observed, `warn` when one is in shadow. See [capability-liveness.md](capability-liveness.md) | `git` (RFC-0049) |

#### `judgment-layer`

Reads the judgment config from the working tree (or the file named by
`AI_SDLC_JUDGMENT_CONFIG_PATH`; `AI_SDLC_JUDGMENT=off` forces it off) and reports
four conditions. The runtime itself reads the copy committed on the base branch,
so run the check after you commit a config change.

| Result id | Severity | Meaning |
|---|---|---|
| `judgment-layer` | pass | The layer is disabled (no provider configured) and every judgment abstains. Informational. Also the result when the layer is enabled and healthy. |
| `judgment-provider-key` | warn | A provider is configured but its API key environment variable (`TYPESAFE_API_KEY` for `jev`) is not set, so every judgment abstains. |
| `judgment-provider-options` | warn | The provider's `spec.providerOptions` were rejected (an unknown key, a non-https host, a denylisted env name). The title names the cause; the layer is disabled. |
| `judgment-model-pin` | warn | A judgment is configured `enforce` while `spec.model` is missing or an alias such as `jev-latest`; the runtime runs it as `shadow`. Pin an exact version. |
| `judgment-enforce-downgrade` | warn | An `enforce` judgment the runtime would run as `shadow`, with the reason (for example `no-thresholds`, `no-promotion`, `model-alias`, `uncalibrated-provider`, or `unknown-judgment`). |

Judgment log contents: each evaluation appends one record to
`$ARTIFACTS_DIR/_judgment/log-YYYY-MM-DD.jsonl`. The state text is never written, but
`answers`, `outcome` and `incumbent` are (secret-redacted and size-capped), and the
`reason` of a `JudgmentEscalated` event is too. Judgment authors must not put state
fragments in an outcome's `decision`, `partial` or `reason`. `stateHash` is an unsalted
SHA-256 of the state: do not export the log to a place where the hash could be used to
confirm a guessed state. The answer cache (`_judgment/cache/`) only trusts files owned by
the current user with no group or other permissions; anything else is ignored.

**Deferred to a follow-up** (seed catalog items 4, 5, 6, 8, 9, 10 from the
AISDLC-578 task body): JSON-schema validation of `.ai-sdlc/agent-role.yaml`
and `.ai-sdlc/dor-config.yaml` against the existing schemas, a new
`trusted-reviewers.yaml` schema, husky pre-push snippet presence, feature-flag
sanity, and workflow-file-presence diffing against `init-templates.ts`. These
need a JSON-schema validator dependency (`ajv`) added to `orchestrator/`,
which is out of scope for this landing — see the AISDLC-578 PR body for the
explicit follow-up task reference.

### Adding a check

Append a `{ id, description, run, fix? }` object to `DOCTOR_CHECKS` in
`doctor-checks.ts`. `run` must only touch the filesystem/subprocess surface
through the injected `DoctorCheckAdapters` — never `node:fs` /
`node:child_process` directly — so it stays hermetically testable. See the
module docstring in `doctor-checks.ts` for the full contract, including the
rule that a `fix()` must be safe, mechanical, and idempotent.

## `--fix`

These checks have a mechanical auto-fix:

- `runtime-deps-pins` → re-runs `ai-sdlc-plugin/scripts/install-runtime-deps.sh`.
- `vscode-hierarchy-terminals` → reinstalls a stale or missing vsix (detail tells you to run `Developer: Reload Window`).
- `backlog-tasks` → creates `backlog/tasks/`.
- `manifests-agree` → copies `plugin.json` (the manifest release-please's
  `extra-files` config bumps directly) over `.claude-plugin/plugin.json`.

`--fix` never touches `.ai-sdlc/**` content a check didn't itself flag, and
never force-anything. Every fix is idempotent — running `--fix` twice in a
row is a no-op the second time.

## Exit code contract

- Any `fail`-severity result → exit 1.
- `warn`-severity results alone → exit 0, unless `--strict` is passed.
- `pass` only → exit 0.

## Plugin-install resolution

Several checks need to locate the installed `ai-sdlc-plugin` package tree
(the directory containing `plugin.json`, `.claude-plugin/plugin.json`, and
`hooks/`). `resolvePluginDir()` tries, in order:

1. `CLAUDE_PLUGIN_ROOT` env var.
2. `<projectDir>/ai-sdlc-plugin` (the ai-sdlc monorepo itself, or a
   `directory`-source marketplace pointed at a checked-out copy).
3. `<projectDir>/node_modules/ai-sdlc-plugin`.
4. A best-effort scan of `~/.claude/plugins/cache/*/ai-sdlc/*` for the
   marketplace-installed cache.

When none of these resolve, plugin-dependent checks degrade to `warn`
("plugin install not found — skipped") rather than `fail` — an
unresolvable plugin location is not itself a misconfiguration.

## Related

- [`docs/operations/quality-gate.md`](quality-gate.md) — the `ai-sdlc/pr-ready` aggregator that `attestation-governance`'s branch-protection sub-check reads.
- AISDLC-560 — the original single-check `ai-sdlc doctor` this task extended into a registry.
- AISDLC-574 / AISDLC-580 — the runtime-dependency pin drift + staleness detection this task's `runtime-deps-pins` check reuses.

**Every check answers (AISDLC-1356).** A check never returns nothing: with no input it reports `warn` ("not set up yet"), `fail` (unreadable) or `pass` ("not applicable"). A registry test runs each check against an empty project.
