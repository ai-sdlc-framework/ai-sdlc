# Model routing

**Audience:** operators who decide which model runs which agent role.
**RFC:** [`RFC-0050`](../../spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md) (Usage Ledger and Evidence-Based Model Routing)
**Companion:** [`usage-ledger.md`](usage-ledger.md) covers the usage data this evidence is built from.

Model routing lets a repository say which model each agent role uses, and gather evidence on whether a cheaper model does the job as well. The weekly proposal (`cli-usage route propose`) is described in [Weekly proposal](#weekly-proposal). Turning an approved proposal into a pull request (`cli-usage route apply`) and the automatic revert are described in [Approving a proposal and the automatic revert](#approving-a-proposal-and-the-automatic-revert).

Commands are written as `cli-usage` and `ai-sdlc-pipeline`. From a repository checkout, run `node pipeline-cli/bin/cli-usage.mjs` and `node pipeline-cli/bin/ai-sdlc-pipeline.mjs` in their place. The examples use synthetic data.

No prompt, response, file content or tool output is stored by any of this. The assignment log, scorecards and replay results hold ids, counts, model names and verdict counts only.

---

## Without a table

A repository with no `.ai-sdlc/model-routing.yaml` on its base branch behaves as it always has: developer, code reviewer and test reviewer use `sonnet`, and the security reviewer uses `opus`. Nothing changes until you commit a table.

The defaults are the family aliases `sonnet` and `opus`, not versioned ids: the harness resolves an alias to the current release, so a new Sonnet or Opus release is picked up without a code change (AISDLC-690). **To pin a version**, name the full id in a table cell, an override, or the relevant environment variable (for example `AI_SDLC_REVIEWER_MODEL`, `ANTHROPIC_MODEL`, `AI_SDLC_MODEL`); a table may list aliases, pinned ids, or a mix in `strength`, and the security reviewer floor compares by model family. Direct-API paths, which cannot rely on an alias, take their default id from one central module (`reference/src/models/claude-model-ids.ts`). Versioned ids below appear only as recorded evidence.

```console
$ ai-sdlc-pipeline resolve-model developer --task-id DEMO-1 --skip-log
{
  "model": "sonnet",
  "arm": "default",
  "reason": "default"
}
```

## The table

The table lives at `.ai-sdlc/model-routing.yaml`. It is read from the base branch only (`origin/main`), using `git show`, never from the working tree. A pull request therefore cannot route its own development or review to a different model by editing the table in its own diff. The change has to land on the base branch first.

```yaml
apiVersion: ai-sdlc.io/v1alpha1
kind: ModelRouting
metadata:
  name: model-routing
spec:
  strength: [haiku, sonnet, opus]
  exploreShare: 0.5 # 0.10 is a more realistic share; 0.5 lets small examples show both arms
  salt: demo-1
  cells:
    developer:
      chore: { model: sonnet, candidates: [haiku] }
      '*': { model: sonnet }
    code-reviewer:
      '*': { model: sonnet }
    security-reviewer:
      '*': { model: opus }
```

| Field                | Meaning                                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `strength`           | Every model in the table, weakest first. This order defines what "stronger" means. Every model named in a cell or in `candidates` must appear here                                                             |
| `exploreShare`       | Share of eligible tasks sent to a candidate instead of the cell's model, from 0 to 1. Default 0                                                                                                                |
| `salt`               | Mixed into the assignment hash. Changing it reshuffles which tasks are explored                                                                                                                                |
| `cells`              | Role, then task class, then a cell. Use `'*'` as the class to cover every class of that role                                                                                                                   |
| `cell.model`         | The model for the role and class                                                                                                                                                                               |
| `cell.candidates`    | Models that may receive the exploration share. Not allowed on `security-reviewer`                                                                                                                              |
| `evidence`           | Optional notes on what justified a cell, keyed `<role>.<taskClass>`                                                                                                                                            |
| `cell.evidence`      | Optional reference (a path or identifier, never content, up to 500 characters) to the evidence that justified the cell's current model                                                                         |
| `cell.previousModel` | Optional. The model the cell used before the change `cell.evidence` records. Must appear in `strength`. Nothing reads it for routing; the weekly proposal uses it to report a change that is no longer cheaper |

Task class is the estimation class in the task's frontmatter `class:` field (`bug`, `feature`, `chore`), or `uncategorized` when none is recorded. The schema is [`model-routing.v1.schema.json`](../../spec/schemas/model-routing.v1.schema.json).

The security reviewer floor is relative to the table's own `strength` order, so reordering `strength` changes what the floor means.

**A broken table is ignored, not half-applied.** If the file is missing, is not valid YAML, fails the schema, names a model that is not in `strength`, puts `candidates` on the security reviewer, or sets the security reviewer to a model weaker than `opus`, the built-in defaults apply to every role:

```console
$ ai-sdlc-pipeline resolve-model developer --task-id DEMO-3 --task-class chore --source-kind backlog --skip-log
{
  "model": "sonnet",
  "arm": "default",
  "reason": "default"
}
```

(That output is from the table above with `candidates` added to the security reviewer. DEMO-3 is explored under the valid table, so the `default` arm here shows the whole table was ignored.)

## The Codex table

A run in Codex ([`RFC-0074`](../../spec/rfcs/RFC-0074-codex-cli-port.md)) cannot use the names `haiku`, `sonnet` and `opus`. The same file holds a second table for it, under the top-level key `codex`, beside `spec`:

```yaml
codex:
  strength: [gpt-6-luna, gpt-6.2-sol, gpt-6.3-astra] # weakest first
  cells:
    developer:
      '*': { model: gpt-6.2-sol }
    security-reviewer:
      '*': { model: gpt-6.3-astra }
```

In this repository every agent under `ai-sdlc-plugin/agents/` has a cell, and a test fails when one is missing. The starting values map `haiku` to `gpt-6-luna`, `sonnet` to `gpt-6.2-sol` and `opus` to `gpt-6.3-astra`. When Codex retires a model, edit the name in this table; no release is needed.

The table is optional, and it is read from the base branch only, like the Claude table. It is checked in the same way: every model is in `strength`, and the security reviewer uses the last (strongest) model of `strength` and has no `candidates`.

It differs in one point: there is no default. A Codex lookup (`codexModel` in `pipeline-cli/src/routing/role-model.ts`) returns no model and an error that names the cause:

| Cause                             | Meaning                                                     |
| --------------------------------- | ----------------------------------------------------------- |
| `no-table`                        | No `.ai-sdlc/model-routing.yaml` on the base branch         |
| `invalid-yaml`                    | The file is not valid YAML                                  |
| `schema-invalid`                  | The file fails the schema                                   |
| `no-codex-table`                  | The file has no `codex` key                                 |
| `model-not-in-strength`           | A Codex cell names a model that is not in `codex.strength`  |
| `security-reviewer-not-strongest` | The security reviewer is not on the strongest listed model  |
| `security-reviewer-candidates`    | The security reviewer cell has `candidates`                 |
| `no-cell`                         | The table has no `'*'` cell for the role                    |

A broken `codex` table does not change the Claude lookup.

## How a model is chosen

`resolveModel` is consulted wherever a model is chosen for a role: the step tools that build developer and reviewer prompts, and the spawner's per-role defaults. The first match wins:

1. **Override.** A valid entry in the overrides file (see [Overrides](#overrides)).
2. **Exploration.** An eligible task whose draw falls inside `exploreShare` (see below).
3. **The table cell** for the role and task class.
4. **The wildcard cell** (`'*'`) for the role.
5. **The built-in default** for the role.

You can ask for any resolution directly:

```console
$ ai-sdlc-pipeline resolve-model developer --task-id DEMO-1 --task-class chore --source-kind backlog
{
  "model": "sonnet",
  "arm": "table",
  "reason": "table"
}
```

The `arm` is `table`, `explore`, `override` or `default`. Options: `--task-id`, `--task-class`, `--source-kind backlog|gh-issue`, `--iteration`, `--artifacts-dir` and `--skip-log` (resolve without writing the assignment log).

## Exploration

A cell with `candidates` sends a share of eligible tasks to a candidate. This is how the framework gathers evidence on whether a cheaper model is good enough.

```console
$ ai-sdlc-pipeline resolve-model developer --task-id DEMO-3 --task-class chore --source-kind backlog
{
  "model": "haiku",
  "arm": "explore",
  "reason": "explore"
}
```

The assignment is deterministic. A hash of the task id, the role and the table's `salt` picks both the arm and, if there are several, the candidate. The same task always resolves the same way, so an assignment can be audited afterwards and a task keeps its arm across later iterations.

**Who is eligible**

- Tasks from the backlog (`--source-kind backlog`) that have a task id, for a role whose cell lists `candidates`.

**Who is never explored**

- Work from external issues (`gh-issue`) is never explored:

  ```console
  $ ai-sdlc-pipeline resolve-model developer --task-id DEMO-2 --task-class chore --source-kind gh-issue
  {
    "model": "sonnet",
    "arm": "table",
    "reason": "table"
  }
  ```

- The security reviewer is never explored. `candidates` on that role makes the whole table invalid.
- A task with no task id.
- A role or class whose cell has no `candidates`.

**Turning exploration off.** Remove `candidates` from the cells (or set `exploreShare` to 0). Resolution then returns the table cell for every task. Land the change on the base branch like any table edit.

## The assignment log

Every resolution made with a task id is appended to `$ARTIFACTS_DIR/_routing/assignments.jsonl`, one line each:

```json
{
  "ts": "2026-10-01T16:29:13.882Z",
  "taskId": "DEMO-3",
  "role": "developer",
  "taskClass": "chore",
  "iteration": 1,
  "model": "haiku",
  "arm": "explore",
  "reason": "explore"
}
```

This log is what makes an outcome attributable to a model and separates an explored comparison from a pinned one. Writing it never changes the model that is returned, and a write failure is ignored.

**One artifacts directory.** The model resolver, `cli-usage scorecard`, `cli-usage replay-corpus build` and `cli-usage replay` all use `<project>/.ai-sdlc/artifacts` by default, so the assignment log the resolver writes is the one the scorecard reads. That directory is ignored by the scaffold: `ai-sdlc init` and `ai-sdlc execute` add `.ai-sdlc/artifacts/` to the runtime block of `.gitignore` (an earlier-initialised repository gains it on the next `execute` run), and `ai-sdlc doctor` warns when a repository's `.gitignore` lacks it. `/ai-sdlc execute` anchors the default at the project root (the parent of the shared git directory, from `git rev-parse --path-format=absolute --git-common-dir`), not at the task worktree, so a run from `.worktrees/<task>/` writes its assignment log to `<project>/.ai-sdlc/artifacts` and the log survives worktree cleanup; steps 05 and 07 resolve the same path. `ARTIFACTS_DIR` is the explicit override on every route: set it to use another directory, and set it to the same value for every command. A worktree-local `.ai-sdlc/artifacts` directory from an earlier run is left in place and is not read; move it by hand if you want to keep it. There is no fallback to the old `<project>/artifacts` location: a log or corpus left there is not read, so move it into the new directory if you want to keep it. The scorecard and the replay commands print the directory they resolved (`Artifacts directory: <path>`), so a wrong one is visible.

Replay refuses to write under `<project>/.ai-sdlc`, which holds committed configuration and signed records, with one exception: the `artifacts` subdirectory and everything inside it. The check follows symlinks, so a symlinked `.ai-sdlc` or `.ai-sdlc/artifacts`, or a link inside `artifacts` that leads elsewhere, is refused.

## Overrides

The resolver also reads `$ARTIFACTS_DIR/_routing/overrides.json`:

```json
{
  "version": 1,
  "overrides": [
    { "role": "developer", "taskClass": "chore", "model": "opus", "reason": "why it is needed" }
  ]
}
```

An override can only select a stronger model. It is honoured only when its model is in the table's `strength` list and is strictly stronger than the cell's own model; any other entry is ignored. With the table above, an override of the code reviewer to `haiku` (weaker than the cell's `sonnet`) changes nothing, while the developer override to `opus` takes effect:

```console
$ ai-sdlc-pipeline resolve-model developer --task-id DEMO-3 --task-class chore --source-kind backlog --skip-log
{
  "model": "opus",
  "arm": "override",
  "reason": "override"
}

$ ai-sdlc-pipeline resolve-model code-reviewer --task-id DEMO-3 --task-class chore --source-kind backlog --skip-log
{
  "model": "sonnet",
  "arm": "table",
  "reason": "table"
}
```

Each entry the automatic revert writes carries a `reason`: the observed and the evidence approval rates and the task count, so a later table change can confirm the override is still needed. Give a `reason` in a hand-written entry too; an entry without one is still honoured.

A missing or unreadable overrides file is treated as empty. The hierarchy tick writes it when it reverts a cell (see [Approving a proposal and the automatic revert](#approving-a-proposal-and-the-automatic-revert)).

---

## Scorecards

`cli-usage scorecard` joins the usage ledger, the reviews ledger (`.ai-sdlc/reviews/`) and the assignment log by task and role. For each role, model and task class it reports the number of tasks, the first-pass approval rate, mean iterations, mean blocking findings, mean units per task and how many tasks were explored. Run it from the repository you want to score; it reads only that repository's framework-scope usage.

```console
$ cli-usage scorecard
Artifacts directory: <project>/.ai-sdlc/artifacts
role          model              class          tasks  first_pass  mean_iter  mean_blocking  mean_units  explored  model_source    note
developer     claude-sonnet-4-6  uncategorized  1      100% (1/1)  1.0        0.0            65,600      0         usage-majority  insufficient
main-session  claude-haiku-4-5   uncategorized  1      -           -          -              200,567     0         usage-majority  insufficient
Cells with fewer than 30 tasks are insufficient and are not used for a table change.
Tasks with usage but no review outcome (excluded from approval rates): 0.
Units are weighted tokens. The weights are a proxy for how the provider counts consumption, not a published conversion. Weights derived from the price history (reference model claude-sonnet-4-20250514).
```

First-pass approval means every reviewer approved at iteration 1 with no critical or major finding. Every rate is shown with its count.

**`insufficient`** marks a cell with fewer than 30 tasks (the default; `scorecardMinTasks` in the [usage config](usage-ledger.md#configuration) changes it). An insufficient cell is shown for information and must not be used to change the table: a handful of tasks cannot tell a real difference from chance.

`model_source` says how the row's model was determined: from the assignment log when the task has an entry there, otherwise from the model that made most of the task's calls.

| Flag                       | Meaning                                                   |
| -------------------------- | --------------------------------------------------------- |
| `--role <name>`            | Only this role, for example `developer`                   |
| `--since <date>`           | Include calls at or after this ISO date                   |
| `--format text\|json\|csv` | Output format                                             |
| `--replay-results <file>`  | Add reviewer rows from a replay results file (repeatable) |
| `--write-evidence <dir>`   | Write one JSON evidence file per cell into the directory  |

`--write-evidence` writes the numbers behind each row, which is what a table change should cite in the table's `evidence` field.

## Reviewer replay

Reviewer models cannot be compared on live work without risk, so they are compared offline. Replay runs a reviewer role with a candidate model over past reviewed commits and scores its verdict (block or approve) against what the review history says happened.

**Spending usage.** A replay makes real model calls and spends your allotment. It takes an explicit item count and unit budget, refuses to run without `--confirm-spend`, and stops when either cap is reached. `--dry-run` lists what would run and calls no model.

### 1. Build the corpus

```console
$ cli-usage replay-corpus build
Artifacts directory: <project>/.ai-sdlc/artifacts
Replay corpus: 4 item(s) (known-defect 1, clean 3).
Skipped: not-resolved=0 not-first-pass-clean=3 duplicate=0 invalid-record=0 unreachable=0 empty-diff=0
Wrote <artifacts>/replay/corpus.json
```

The corpus is built from the reviews ledger of the current checkout. Each reviewed commit gets a label:

- **`known-defect`**: a reviewer role recorded a critical or major finding on the commit, and a later iteration of the same task was approved by every recorded reviewer with no critical or major finding. This is an inference from the ledger, not proof that the finding was a real defect or that the later change fixed it.
- **`clean`**: approved on the first pass with no critical or major finding.

Commits already on the base ref (an empty diff) are skipped. Options: `--base-ref <ref>` (default `origin/main`) and `--out <file>`.

### 2. Preview a replay

```console
$ cli-usage replay --role code --model claude-haiku-4-5 --max-items 5 --max-units 100000 --dry-run
Artifacts directory: <project>/.ai-sdlc/artifacts
Dry run: no model is called. 2 of 2 corpus item(s) for role code would be replayed with claude-haiku-4-5.
  DEMO-1  3b2eac4a68dd  known-defect
  DEMO-2  cf24ccfb6f7e  clean
Estimate: no reviewer usage is on record, so no unit estimate is available.
```

### 3. Budget flags

| Flag                                       | Meaning                                                         |
| ------------------------------------------ | --------------------------------------------------------------- |
| `--role code\|test\|security\|correctness` | Reviewer role to replay (required)                              |
| `--model <id>`                             | Candidate model (required)                                      |
| `--reference-model <id>`                   | Also replay a reference model on the same items                 |
| `--cli claude\|codex`                      | CLI that runs the candidate (default `claude`)                  |
| `--reference-cli claude\|codex`            | CLI that runs the reference model (default `claude`)            |
| `--max-items <n>`                          | Stop after this many corpus items (required)                    |
| `--max-units <n>`                          | Stop once this many weighted units are spent (required)         |
| `--corpus <file>`                          | Corpus file (default `<artifacts>/replay/corpus.json`)          |
| `--dry-run`                                | List the items and an estimate; call no model                   |
| `--confirm-spend`                          | Authorize the printed capped unit cost. Required for a real run |
| `--off-peak`                               | Run only inside an off-peak window                              |
| `--off-peak-window <TZ@HH-HH[@Day,Day]>`   | An off-peak window, repeatable                                  |

Without `--confirm-spend` a run prints the cap and stops:

```console
$ cli-usage replay --role code --model claude-haiku-4-5 --max-items 5 --max-units 100000
Spend cap: up to 100,000 units (--max-units); no reviewer usage is on record, so there is no estimate. 2 item(s) x 1 model(s).
Artifacts directory: <project>/.ai-sdlc/artifacts
Refusing to spend model usage without --confirm-spend. No model was called.
```

With `--off-peak` and at least one `--off-peak-window` (for example `UTC@22-06`), a run started outside the window is deferred and calls no model. The cost line is printed before the deferral, so a missing `--confirm-spend` is never hidden by a wait.

### What a replay reports

For each model, a replay scores recall on known-defect commits (the share it blocked), the false-block rate on clean commits (the share it blocked wrongly) and units per review. Results are written to `<artifacts>/replay/results-<role>-<run>.json`. Feed them to `cli-usage scorecard --replay-results <file>` to see reviewer rows next to the developer rows.

`--cli codex` runs the candidate in Codex, so one report can hold a Codex candidate and a Claude reference over the same items. The two model ids must differ. Each score records its CLI (`cli`). Weighted units for a model with no price row count at the reference weight.

```console
$ cli-usage replay --role security --cli codex --model gpt-6-luna --reference-model claude-opus-5-2 --max-items 5 --max-units 100000 --confirm-spend
```

Replay reviews are never written to the reviews ledger, the transcript leaves or any attestation, and the usage ingester skips transcripts made during a replay so the spend is not counted twice.

### Sandbox and its limits

Each replayed review runs `claude -p` with read-only tools only (Read, Grep, Glob), no MCP, user-level settings only, no slash commands, no session transcript and prompts denied. It never uses `bypassPermissions`. If the installed `claude` lacks any of these flags, the command refuses to run. The commit is checked out in a throwaway local clone with no remote, hooks off and user git config off. Every `.claude/`, `.mcp.json` and `CLAUDE.md` the commit carries is stripped, symlinks become plain files, and `CLAUDE_PROJECT_DIR`, `CLAUDECODE` and `AI_SDLC_*` are dropped from the environment. Only the diff comes from the replayed commit, and it is marked untrusted in the prompt.

The residual risk is stated in `cli-usage replay --help`: the session is still a model reading untrusted code with read-only tools. A malicious diff could try to mislead the verdict or ask the model to echo file contents it can read inside the clone. The isolation is the CLI's own permission layer plus a throwaway clone. It is not an operating-system sandbox. The session still loads your user-level Claude settings (`--setting-sources=user`), so any user-level Read allow rules or additional directories you have configured apply, and what the session can read may be wider than the clone. Replay only commits from repositories you trust.

### Codex sandbox

Each Codex review is one `codex exec --ephemeral --ignore-user-config --ignore-rules` in the same throwaway clone, with hooks, plugins, apps and subagents disabled, so no MCP server, project configuration or user hook loads. `AGENTS.md`, `.codex/` and `.agents/` of the replayed commit are removed. The role instructions come from `codex-plugin/agents/` or `ai-sdlc-plugin/agents/` of your current checkout; without them the run is refused.

The read-only sandbox is a permission profile: the session reads the clone (not its `.git`, which holds the later fix commits), the Codex binary directory and minimal system paths, writes nothing and has no network. `--sandbox read-only` is deliberately not passed, because it overrides the profile and lets the session read the whole disk. Before a run, `codex sandbox` probes the profile without calling a model. A missing flag or feature, or a probe that reads or writes what it must not, refuses the run. Tested with the standalone install of Codex 0.177.3 on macOS.

Residual risk: Codex still loads what your `CODEX_HOME` adds outside `config.toml` (for example user skills), and the model reads untrusted code with a shell.

---

## Weekly proposal

`cli-usage route propose` evaluates every cell of the table and, when a cheaper model clears the bar, files **one** Decision (RFC-0035) listing every qualifying change. It never edits the table.

```console
$ cli-usage route propose
Filed DEC-0007 listing 1 change(s).
  1. developer / *: claude-sonnet-4-6 -> claude-haiku-4-5. claude-haiku-4-5: 24/30 first-pass approved (80.0%); claude-sonnet-4-6: 32/40 (80.0%); 0.0 points below. Evidence: _routing/evidence/2026-10-05/developer.uncategorized.claude-haiku-4-5.json, _routing/evidence/2026-10-05/developer.uncategorized.claude-sonnet-4-6.json
```

**The bar.** A candidate listed in a cell's `candidates` qualifies only when all of these hold:

- **Developer cells:** at least 30 compared tasks, and a first-pass approval rate no more than 5 points below the cell's current model over the same scorecard period. Exactly 5 points below is allowed.
- **Reviewer cells:** from one replay run, recorded for this repository, that scored both models, at least 30 replayed items, recall no more than 5 points lower and false-block rate no more than 5 points higher.
- **Strictly cheaper** than the current model at current prices, through the unit weights (derived from the active price rows; a `modelFamilies` entry in the usage config takes precedence over the derived weight). A candidate that is equally priced, dearer, or has no price on record never qualifies.
- **The evidence is attributable to this repository.** Records are selected by the stable repository identity (`repoId`), exactly as `cli-usage scorecard` and its evidence files do, so a checkout of the same directory name elsewhere never contributes. Evidence that includes any record recorded before repository identity existed (`legacyRecords`) or with an identity that could not be determined (`unavailableRecords`) never qualifies, and so does a repository whose own identity cannot be resolved; the output says `evidence not attributable to this repository`. Replay results are attributable only when the results file carries this repository's `repoId`; `cli-usage replay` now writes it. A results file with no `repoId` (older runs must be re-run) or a different one is ignored and the output says `replay evidence not attributable to this repository`. Malformed scores (missing or non-numeric `reviews`, `recall`, `falseBlockRate`, or rates outside 0 to 1) never qualify. There is no cutoff date: a single such record in the window blocks the proposal until it ages out of `--since` or the window excludes it.

The security reviewer never gets candidates. Both numbers can be changed per run with `--min-tasks` (default: the usage config's `scorecardMinTasks`, 30) and `--margin-points` (default 5). Both must be finite numbers of 0 or more, otherwise the run fails; an invalid usage-config `scorecardMinTasks` falls back to 30 with a warning. A run with `--min-tasks` below 30 or `--margin-points` above 5 prints a warning, so the documented bar is not weakened silently.

**One open proposal at a time.** Proposal Decisions carry the scope `routing:model-proposal`. While one is still open (not answered, superseded or archived), a new run files nothing and says so. With nothing qualifying it files nothing and says so. Silence leaves the table unchanged. A declined proposal can be proposed again the following week if the same changes still qualify.

The Decision lists each change with its counts and rates and the evidence files. It holds counts, ids and attribution only: no prompt, response, file content or task id. The evidence files are the scorecard's per-cell files, written under `$ARTIFACTS_DIR/_routing/evidence/<date>/` when a Decision is filed; for a reviewer change it cites the replay results file. The Decision states the `repoId` the evidence was resolved for, in its text and in its machine-readable block (top level and on each change), so the approval step can check it. The block also records `source: framework-calibration` and `by: framework:route-propose`, and is always the LAST fenced `json` block of the body.

**Consumers must verify.** `cli-usage route apply` does not trust the Decision body: re-derive the evidence (scorecard and replay for the stated `repoId`) and check the Decision's recorded source and actor instead of parsing claims out of the text. Evidence references are emitted only when they are plain relative paths (letters, digits, `.`, `_`, `-`, `/`; no `..`); others are skipped with a warning. The Decision Catalog must be on (`AI_SDLC_DECISION_CATALOG`, on by default); with it off nothing is filed.

| Flag                  | Meaning                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| `--dry-run`           | Evaluate and print (including `catalog-disabled` and `proposal-open`); file nothing and write no evidence |
| `--json`              | Print the result as JSON                                                                                  |
| `--since <date>`      | Include calls at or after this ISO date                                                                   |
| `--min-tasks <n>`     | Compared tasks or replay items a candidate needs                                                          |
| `--margin-points <n>` | Allowed gap to the current model, in percentage points                                                    |

The orchestrator tick runs it at most once per ISO calendar week (UTC), recording the week in `$ARTIFACTS_DIR/_routing/proposal-state.json`. A failure is logged as a warning and never stops the tick; the week is recorded when the attempt starts, so a failing run is not retried until next week.

Cells that carry `cell.previousModel` are also checked: when that earlier model is now cheaper than (or as cheap as) the cell's model at current prices, the output lists the cell as information only. `cli-usage route apply` writes `cell.evidence` and `cell.previousModel`; set them by hand only if you apply a change yourself.

---

## Approving a proposal and the automatic revert

The table changes only by pull request. Approving a proposal opens that pull request; the orchestrator tick moves a cell back to a stronger model if the change turns out worse.

### 1. Approve the Decision

Silence leaves the table unchanged: a proposal nobody answers has no effect, and nothing edits the table by itself. The operator answers the proposal Decision with one of its options: `approve-all`, `decline`, or `approve-<n>` for a single change (offered when the proposal lists more than one). Answering is a Decision Catalog action done by the operator or the planner, not by a developer agent.

### 2. Turn it into a pull request

`cli-usage route apply` trusts nothing in the Decision. It checks that the framework filed it and the operator answered it, re-reads the evidence files against their recorded digests, re-derives the evidence for this repository and refuses when the change no longer qualifies. Every check runs before the first write. The edit happens in a fresh worktree on a new branch cut from `origin/main`, and the command opens the pull request.

```console
$ cli-usage route apply --decision DEC-0099
Refused: decision not found: DEC-0099
$ cli-usage route apply --decision DEC-0099 --json
{
  "outcome": "refused",
  "reason": "decision not found: DEC-0099"
}
```

A refusal exits 1 and changes nothing. On success the output is `Opened <pr-url> on branch <branch>.` followed by one `<role> / <class>: <from> -> <to>` line per applied change, and a `not approved:` line for each change the answer left out. The pull request records, per cell, `cell.previousModel` (the model before the change) and `cell.evidence` (a copy of the evidence under `.ai-sdlc/routing-evidence/<decision>/`). In a table that uses family aliases the alias is written; `--pin` writes the versioned id and adds it to `strength` instead. Merge the pull request through the normal path.

| Flag                | Meaning                                         |
| ------------------- | ----------------------------------------------- |
| `--decision DEC-NN` | The answered proposal Decision (required)       |
| `--pin`             | Write the versioned id and add it to `strength` |
| `--json`            | Print the result as JSON                        |

### 3. Automatic revert to a stronger model

Every hierarchy tick starts a detached `model-routing` job (`cli-hierarchy tick-job model-routing`, not for hand use). The job runs the price refresh (at most once a day; when every source fails, `pricing.feed` is reported `degraded` and the tick still succeeds), this revert check, and the [weekly proposal](#weekly-proposal) (at most once a week). The revert checks each cell that carries `cell.evidence` and `cell.previousModel`. When the cell's model, over at least **30 tasks** since the change, shows a first-pass approval rate more than **5 points** below the rate recorded in the evidence that justified the change, the cell goes back to its previous model through `$ARTIFACTS_DIR/_routing/overrides.json` (see [Overrides](#overrides)). The revert emits a `ModelRoutingOverrideApplied` event and files one informational Decision with scope `routing:model-revert`; nothing needs answering. The override stays until the table cell changes, at which point the next tick drops it. A failure in this step is logged and never stops the tick.

**Overrides can only select a stronger model.** The revert never moves a cell to a cheaper or equal one, and the resolver ignores any such override entry.

The 30-task and 5-point values are the defaults. For the proposal, `--min-tasks` and `--margin-points` change them per run (see [Weekly proposal](#weekly-proposal)); the proposal is computed at current prices and reports any cell whose applied change is no longer cheaper.

---

## Troubleshooting

| Symptom                                                             | Cause                                                                                                         | Fix                                                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Every role resolves with `arm: default`                             | No valid table on the base branch                                                                             | Commit `.ai-sdlc/model-routing.yaml` to `origin/main`, and check it against the rules in [The table](#the-table)                            |
| Table edit has no effect on a branch                                | The table is read from the base branch, not the working tree                                                  | Land the change on `origin/main`                                                                                                            |
| No task is ever explored                                            | No `candidates`, `exploreShare` is 0, or the task is not from the backlog                                     | Check the cell, the share and `--source-kind`                                                                                               |
| An override is ignored                                              | Its model is not in `strength`, or is not stronger than the cell's model                                      | Choose a stronger model that is in `strength`                                                                                               |
| `route propose` says `evidence not attributable to this repository` | The usage evidence includes legacy or unavailable-id records, or this repository has no identity (no commits) | Nothing to change in the table; check `cli-usage scorecard` for `legacyRecords` / `unavailableRecords`, or narrow the window with `--since` |
| `route propose` says a proposal is still open | An earlier proposal Decision has not been answered | Answer it with `cli-decisions`, or leave it: silence changes nothing |
| Scorecard shows `insufficient` | Fewer than 30 tasks in the cell | Gather more tasks; do not change the table on this evidence |
| Scorecard shows no explored tasks | The assignment log is in a different directory from the one the scorecard reads, for example `ARTIFACTS_DIR` was set for one command only, or the log is in the old `<project>/artifacts` | Compare the `Artifacts directory:` line with where the log is, and set `ARTIFACTS_DIR` to one directory for every command |
| `The corpus has no items for role <role>.` | No reviewed commits for that role in the reviews ledger | Build the corpus from a checkout with review history |
| `Refusing to spend model usage without --confirm-spend.` | A real replay needs explicit authorization | Review the printed cap, then add `--confirm-spend` |

## Related

- [`usage-ledger.md`](usage-ledger.md): the usage ledger, reports and allotment tracking.
- [`RFC-0050`](../../spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md): the design and its rationale.
