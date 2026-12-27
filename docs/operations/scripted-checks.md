# Scripted checks as merge gates

**Audience:** adopters who want their own script to block a merge.
**Companion:** [`init.md`](./init.md), [`quality-gate.md`](./quality-gate.md),
`pipeline-cli/src/steps/verification-config.ts`,
`pipeline-cli/src/steps/verify-defaults.ts`

A scripted check runs in one of two places (DEC-0669). There is no reviewer
plugin interface in version 1 of RFC-0038.

| | Verification command | Required CI check |
|---|---|---|
| Runs | Inside the pipeline, after the developer agent returns | On the pull request |
| Gives | Early feedback: a failure goes back to the developer | The block that holds |
| Covers | `/ai-sdlc execute` runs only | Every pull request to the protected branch |

Use the verification command for early feedback. **A rule that must not vanish
belongs in a required CI check.** Using both, with one script, is normal.

## Exit codes

By convention (DEC-0672):

| Exit code | Meaning |
|---|---|
| `0` | The check passed. |
| `1` | A rule was broken. |
| `2` | The check itself broke. |

Every non-zero code blocks. The difference between `1` and `2` is for the person
reading the output. **A script must exit non-zero on any error**, because a crash
that exits `0` looks like a pass. In a shell script, start with
`set -euo pipefail`, and map your own failures to `2`:

```bash
#!/usr/bin/env bash
# scripts/check-rules.sh
set -euo pipefail
trap 'exit 2' ERR

if git grep -n 'FIXME-BLOCKER' -- src; then
  echo 'rule broken: remove FIXME-BLOCKER before merge' >&2
  exit 1
else
  status=$?
  # git grep exits 1 for "no match"; any other code means the search failed.
  [ "$status" -eq 1 ] || exit 2
fi
```

## As a verification command

Add the script to one of the commands in `.ai-sdlc/verification.yaml`:

```yaml
verification:
  build: "pnpm build"
  test: "pnpm test"
  lint: "pnpm lint && ./scripts/check-rules.sh"
  format: "pnpm format:check"
```

- **Only `build`, `test`, `lint` and `format` are read.** Another key, such as
  `rules:`, is ignored, and nothing says so.
- **A present block runs only the keys it lists.** An omitted key, or a value that
  is empty or not a string, is skipped. A block with none of the four keys runs
  nothing.
- Join commands with `&&`. With `;` or a pipe, a failing exit code can be lost.
- Each command runs with `sh -c` in the task worktree, in the order build, test,
  lint, format. The first failure stops the run. A command that times out (20
  minutes by default) counts as failed.
- The result is filed under the first of the words `build`, `test`, `lint` or
  `format` found in the command text, so keep those words out of script names.
- The configuration is read from the project checkout the run was started in, not
  from the task branch. The script file it calls is the task branch's copy.

The run that executes these commands and gates on them is `next-step`, which
`/ai-sdlc execute` drives. `ai-sdlc-pipeline execute` lists them in the developer
prompt, but its own verify gate does not read this file. Neither covers a commit
that a person pushes by hand.

### A broken file falls back to the defaults

In each of these cases the pipeline uses `pnpm build`, `pnpm test`, `pnpm lint`
and `pnpm format:check`, **without a warning**:

- the file is missing;
- the file cannot be read;
- the file is not valid YAML;
- there is no `verification:` value, or it is not a mapping (a string or a list).

Your own command then stops running. This is why the verification command alone
is not enough for a rule that must hold.

## As a required CI check

Adding a workflow does not block anything. The check blocks a merge only when the
protected branch requires it.

### 1. Add the job

```yaml
# .github/workflows/scripted-checks.yml
name: Scripted checks
on:
  pull_request:

permissions:
  contents: read

jobs:
  scripted-checks:
    name: scripted-checks
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: ./scripts/check-rules.sh
```

Do not add `paths`, `paths-ignore` or a job `if:`. A workflow that never starts
leaves a required check pending, and a job that is skipped counts as passed.
Do not set `continue-on-error`.

### 2. Make it required for merge

The required context is the job `name`, here `scripted-checks`. Choose one way.

**Through the `ai-sdlc/pr-ready` rollup.** If your repository already requires
`ai-sdlc/pr-ready`, move the job into `.github/workflows/ai-sdlc-gate.yml` and
add it to the `needs:` list of the `pr-ready` job. Do not add it to
`allowed-skips`. Branch protection does not change. Check that the branch really
requires `ai-sdlc/pr-ready`.

**As its own required check.** In GitHub, open Settings, then Branches, edit the
rule for `main`, turn on "Require status checks to pass before merging" and add
`scripted-checks`. Or, when the rule already requires status checks:

```bash
# POST adds the context and keeps the ones already there.
gh api -X POST repos/<org>/<repo>/branches/main/protection/required_status_checks/contexts \
  -f 'contexts[]=scripted-checks'
```

Verify the result:

```bash
gh api repos/<org>/<repo>/branches/main/protection/required_status_checks --jq .contexts
```

`ai-sdlc init --add branch-protection` replaces the branch rule with the
recommended one. Run the two commands above again after it.

### What the CI check does not protect against

On `pull_request`, the workflow and the script come from the pull request's own
code, so a pull request can change them. Require review for changes to both (for
example with `CODEOWNERS`), or have the job run the base branch's copy of the
script.

## Reading the dependency graph

A script that needs the task dependency graph runs `cli-deps` itself (DEC-0670).
No variable or context object passes the graph to it. `cli-deps` ships with
`@ai-sdlc/pipeline-cli`:

```bash
# Open tasks whose dependencies are all completed (JSON on stdout).
npx --no-install cli-deps frontier

# Every task with its dependencies, written as JSONL under
# $ARTIFACTS_DIR/_deps/ (default ./artifacts). The output names the file.
npx --no-install cli-deps snapshot
```

`snapshot` writes nothing and still exits `0` when
`AI_SDLC_DEPS_COMPOSITION=off`. Check for `"written": true` in its output.

Two limits:

- **The backlog can be stale.** `cli-deps` reads the task files on disk, and a
  task worktree can be older than `main`. Fetching alone does not change those
  files. To read the backlog of `main`, check it out and point `cli-deps` at it:

  ```bash
  set -euo pipefail
  dir="$(mktemp -d)"
  git fetch origin main || exit 2
  git worktree add --detach "$dir/main" origin/main || exit 2
  trap 'git worktree remove --force "$dir/main"' EXIT
  npx --no-install cli-deps frontier --work-dir "$dir/main" || exit 2
  ```

  A CI checkout is shallow by default; the `git fetch` above is still needed.

- **No labels.** `cli-deps` prints no task labels. A rule about labels reads the
  frontmatter of the task files in `backlog/tasks/` and `backlog/completed/`.
