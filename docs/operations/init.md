# `ai-sdlc init` — adopter guide

**Status:** Active (AISDLC-143; interactive wizard is the default)
**Audience:** New AI-SDLC adopters bootstrapping a repo, plus operators
extending an already-initialized repo with additional features.
**Companion:** `orchestrator/src/cli/commands/init.ts`,
`orchestrator/src/cli/commands/init-features.ts`,
[`docs/operations/quality-gate.md`](./quality-gate.md)

---

## TL;DR

```bash
# Interactive bootstrap (recommended for first-time users):
ai-sdlc init

# Non-interactive bootstrap (CI / scripted setup; accepts every default):
ai-sdlc init --yes

# Bootstrap with explicit feature opt-ins (no prompts asked):
ai-sdlc init --with-dor --with-attestation --with-branch-protection

# Bootstrap with the full GitHub Actions workflow bundle (AISDLC-261):
ai-sdlc init --with-workflows

# Extend an already-initialized repo with one feature (idempotent):
ai-sdlc init --add classifier

# Add the GitHub Actions workflow bundle to a pre-261 repo:
ai-sdlc init --add workflows

# Overwrite existing workflow files with the current templates:
ai-sdlc init --add workflows --force
```

The wizard guides you through five feature toggles (DoR, attestation,
review classifier, branch protection, GitHub Actions workflows) on top of
an always-on baseline. After it runs, you'll see a "next steps" summary
listing the operator actions needed to finish wiring the chosen features.

---

## What the wizard asks

When you run `ai-sdlc init` with no flags, the wizard prompts for five
features in this order. Every prompt defaults to **Yes** — pressing Enter
accepts the prescriptive default ratified in Q1 of the
[quality-gate redesign](./quality-gate.md).

| # | Prompt | If yes, scaffolds |
|---|---|---|
| 1 | "Will this repo use Definition-of-Ready gates?" | `.ai-sdlc/dor-config.yaml`, `.github/workflows/dor-ingress.yml` |
| 2 | "Do you want attestation infrastructure (audit-only)?" | `.ai-sdlc/trusted-reviewers.yaml` (empty stub), `.ai-sdlc/verdicts/.gitkeep`, a no-op block in the pre-push hook (`.husky/pre-push` or `.git/hooks/pre-push`) |
| 3 | "Add review classifier for cost-optimized reviews?" | `.ai-sdlc/review-classifier.yaml` (stub; runtime ships in AISDLC-141) |
| 4 | "Apply recommended branch protection?" | PUT `/repos/{owner}/{repo}/branches/main/protection` via `gh api` (required checks: `ai-sdlc/pr-ready`, `codecov/patch`) |
| 5 | "Scaffold GitHub Actions workflows (gate, review, attestation, auto-merge)?" | `.github/workflows/ai-sdlc-gate.yml`, `.github/workflows/verify-attestation.yml`, `.github/workflows/ai-sdlc-review.yml`, `.github/workflows/auto-enable-auto-merge.yml` (AISDLC-261) |

## Always-scaffolded baseline

Independent of any wizard answer, every run of `ai-sdlc init` writes:

| Path | Purpose |
|---|---|
| `.ai-sdlc/pipeline.yaml` | Default pipeline definition (org/repo substituted from `git remote get-url origin`) |
| `.ai-sdlc/agent-role.yaml` | Default agent-role policy (configurable via `--role coding\|research\|meta`) |
| `.ai-sdlc/quality-gate.yaml` | Default quality-gate config |
| `.ai-sdlc/autonomy-policy.yaml` | Default autonomy-policy config |
| `.github/workflows/ai-sdlc-gate.yml` | The single rollup `ai-sdlc/pr-ready` PR-ready gate (Q1 prescriptive default) |
| `CLAUDE.md` | Recommendation pointer block (idempotent — won't duplicate if you already have one) |

## Flag reference

| Flag | Behavior |
|---|---|
| `--yes` / `-y` | Accept ALL defaults; no prompts. Required for CI/scripted bootstrap. |
| `--with-dor` | Scaffold DoR without prompting (other features still prompted unless `--yes` is also set). |
| `--with-attestation` | Scaffold attestation infra without prompting. |
| `--with-classifier` | Scaffold classifier config stub without prompting. |
| `--with-branch-protection` | Apply branch protection without prompting (requires `gh` on PATH). |
| `--with-workflows` | Scaffold the full GitHub Actions workflow bundle (gate, review, attestation, auto-merge) without prompting (AISDLC-261). |
| `--with-signal-ingestion` | Scaffold the RFC-0030 signal-ingestion config stub at `.ai-sdlc/signal-ingestion.yaml` (AISDLC-348). Disabled by default; opt in via `AI_SDLC_SIGNAL_INGESTION` during the soak window. |
| `--force` | Overwrite existing workflow files. Only applies to `.github/workflows/` files — non-workflow files are always skipped for safety. Use with `--with-workflows` or `--add workflows` (AISDLC-261). |
| `--add <feature>` | Extend an already-initialized repo with a single feature. `<feature>` is one of `dor`, `attestation`, `classifier`, `branch-protection`, `workflows`, `signal-ingestion`. Idempotent — files that already exist are left untouched (except with `--force` for `workflows`). The baseline scaffold is NOT re-written in `--add` mode. |
| `--dry-run` | Print what would happen without writing files. For branch protection this prints the JSON body of the `gh api` request. |
| `--skip-mcp` | Skip MCP server auto-configuration (Claude Code, Cursor, etc.). |
| `--cursor` | Force-install Cursor MCP config even if Cursor isn't detected on this machine. |
| `--role <tier>` | Agent-role tool tier: `coding` (default), `research` (adds WebFetch + WebSearch), `meta` (adds Task + Skill). |
| `-d, --dir <path>` | Config directory name (default `.ai-sdlc`). |

## Idempotency guarantees

Re-running `ai-sdlc init` on an already-initialized repo is safe:

- **Existing files are skipped.** Each scaffolded path is checked for
  existence before writing; the wizard logs `skip <path> (already exists)`
  and moves on.
- **Append-once for shared files.** `.husky/pre-push` and `CLAUDE.md` are
  appended to (not overwritten) and use sentinel markers
  (`# ai-sdlc:attestation-sign-block`, `<!-- ai-sdlc:recommendation-pointer -->`)
  so re-running the wizard never duplicates content.
- **Branch protection is a PUT.** GitHub's API treats `PUT
  branches/{branch}/protection` as upsert — re-applying the recommended
  rule overwrites with the same payload.

This is what makes `--add <feature>` safe to run after an initial
bootstrap: you can opt into a feature later without worrying about
clobbering the original install.

## Recommended bootstrap sequences

### First-time setup, interactive

```bash
cd my-new-repo
git init                          # required for org/repo detection
git remote add origin git@github.com:my-org/my-new-repo.git
ai-sdlc init                      # walk the wizard
git add <paths>   # copy the exact `git add` command init prints under "Next steps"
git commit -m "chore: bootstrap AI-SDLC config"
```

### First run after installing the plugin

```bash
/ai-sdlc setup   # init + MCP advisor + doctor, idempotent, one report
```

### First-time setup, non-interactive (CI / Terraform / scripts)

```bash
ai-sdlc init --yes --skip-mcp
git add <paths>   # copy the exact `git add` command init prints under "Next steps"
git commit -m "chore: bootstrap AI-SDLC config"
```

### Adopting attestation later

```bash
ai-sdlc init --add attestation
```

This adds three things:

- `.ai-sdlc/trusted-reviewers.yaml`, a stub with an empty `reviewers: []` list. An existing file is not overwritten.
- `.ai-sdlc/verdicts/.gitkeep`. An existing file is not overwritten.
- A no-op `ai-sdlc:attestation-sign-block` in `.husky/pre-push`, or in the git hooks directory when the repo does not use husky. A missing hook is created. An existing hook is changed: the block is appended unless one is already there, an older block that runs the removed signer script is removed first, and the file is made executable. The hook is not installed when `core.hooksPath` leads outside the project (`AI_SDLC_ALLOW_GLOBAL_HOOKS=1` overrides this) or a symlink redirects it outside.

The command also changes other files:

- `.gitignore` gains any missing AI-SDLC runtime entries.
- `.vscode/settings.json` gains missing excludes for `.worktrees` and `node_modules`, and is created if absent. A file that is not plain JSON is left alone.
- An unedited legacy `.github/workflows/verify-attestation.yml` is deleted and an unedited old `.github/workflows/ai-sdlc-gate.yml` is rewritten. Edited copies are left unchanged and reported.

No key is needed: attestation envelopes are no longer signed or verified, and the merge gate reads the review verdict record (`cli-attestation verdict-check`).

### Adopting branch protection later (with a dry-run preview)

```bash
ai-sdlc init --add branch-protection --dry-run    # see the JSON body
ai-sdlc init --add branch-protection              # actually apply
```

### Adding the GitHub Actions workflow bundle to a pre-261 repo (AISDLC-261)

If you initialized before AISDLC-261 shipped and don't have the full
workflow bundle in `.github/workflows/`, run:

```bash
# Dry-run first to see what would be written:
ai-sdlc init --add workflows --dry-run

# Write the 4 workflow files (skips any that already exist):
ai-sdlc init --add workflows

# Overwrite ALL 4 workflow files with the current templates:
ai-sdlc init --add workflows --force
```

The four files written:

| File | Purpose |
|---|---|
| `.github/workflows/ai-sdlc-gate.yml` | Single rollup `ai-sdlc/pr-ready` check |
| `.github/workflows/verify-attestation.yml` | DSSE attestation verifier (audit-only) |
| `.github/workflows/ai-sdlc-review.yml` | PR review status poster (stub — wire your reviewers) |
| `.github/workflows/auto-enable-auto-merge.yml` | Arms auto-merge on every same-repo PR |

After scaffolding:
1. Enable "Allow auto-merge" in GitHub Settings → General.
2. Add an `AI_SDLC_PAT` repository secret with write access (used by `auto-enable-auto-merge.yml`).
3. Commit and push the 4 workflow files.

The first pull request that adds `.ai-sdlc/` to a project is merged by a person.
The merge policy is read only from the default branch, and `.ai-sdlc/agent-role.yaml`
is not there yet, so the merge helper refuses (fail-closed). Every later pull request
goes through `cli-merge-if-eligible`. The `enable-auto-merge` job also fails with a
line naming `AI_SDLC_PAT` until that secret exists.

## Scaffolded workflows follow the package manager

When `package.json` exists, init writes the setup, install and script steps of the repository's package manager into `ai-sdlc-gate.yml` and `dor-ingress.yml` (lockfile first, then the `packageManager` field, pnpm when neither says; npm uses `npm ci`, yarn uses `--immutable` with `.yarnrc.yml` or yarn 2+, bun uses `oven-sh/setup-bun`) and prints the manager. It also prints a line when `package.json` has no `test:coverage` script, because the Coverage job fails without it. The text below describes the pnpm template, which a pnpm repository and a repository without `package.json` get unchanged. The scaffolded `ai-sdlc-gate.yml` has `lint`, `build-test` and `coverage` jobs that run `pnpm install --frozen-lockfile` and pnpm scripts, and the `ai-sdlc/pr-ready` rollup needs all three. `dor-ingress.yml` has the same setup and install steps. The templates are the same for every project type.

A repository without `package.json` (for example a Python project) must replace the pnpm setup, install and script steps in those jobs with its own commands (for example the `uv` commands in `.ai-sdlc/verification.yaml`), or the jobs fail and `ai-sdlc/pr-ready` never goes green. When init scaffolds these workflows into a repository without `package.json`, it prints a note naming each affected workflow.

## Verification commands (`.ai-sdlc/verification.yaml`)

The developer prompt (Step 5), the verify gate, the Step 10 summary and the Step 11 PR body read the verification commands from a `verification:` block, so a non-Node repo needs no `package.json` shim.

```yaml
verification:
  build: "uv build"
  test: "uv run pytest"
  lint: "uv run ruff check ."
  format: "uv run ruff format --check ."
```

- No file (or no `verification:` block): the pnpm defaults apply (`pnpm build`, `pnpm test`, `pnpm lint`, `pnpm format:check`).
- An omitted key is skipped; Step 10 and the PR body print `skipped (not configured)` for it.
- `ai-sdlc init` writes the file with detected defaults: `package.json` gives the commands of the package manager it uses (lockfile first: `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lockb` or `bun.lock`; then the `packageManager` field; pnpm when neither says), `pyproject.toml` gives the `uv` commands above. It never overwrites an existing file, and writes nothing when neither manifest exists.
- The resolver is `resolveVerification` in `pipeline-cli/src/steps/verify-defaults.ts`.
- To make your own script block a merge, and for what happens with a broken file, see [Scripted checks as merge gates](./scripted-checks.md).

## Verifying the install

```bash
ai-sdlc health    # validates config files + reports drift
```

## Troubleshooting

### "gh repo view failed"

Branch-protection apply requires `gh` authenticated against the target
repo. Run `gh auth login` and re-run with `ai-sdlc init --add
branch-protection`.

### "no git origin remote detected"

`pipeline.yaml` will use the literal `your-org` placeholder. Add a remote
with `git remote add origin <url>` and re-run `ai-sdlc init` (existing
files will be skipped; you'll need to either delete `pipeline.yaml` to
trigger a re-write or manually substitute the placeholder).

### Wizard hangs

You're running in a non-TTY environment (CI, container, redirected
stdin). Pass `--yes` (or any combination of `--with-X` flags that
covers the prompts) to bypass interactive input.

### Want to skip a feature later?

Delete the scaffolded files. The features are file-presence-driven —
remove `.ai-sdlc/dor-config.yaml` + `.github/workflows/dor-ingress.yml`
to disable DoR; etc.

## Design notes

- **Q1 (prescriptive default).** The baseline gate workflow is
  scaffolded UNCONDITIONALLY because every adopter benefits from the
  single rollup `ai-sdlc/pr-ready` check. There's no `--without-gate`
  flag — operators who want to opt out can delete the file.
- **Q3 (attestation).** `init` scaffolds no attestation
  verifier workflow. The gate workflow's `verdict-check` job reads the review
  verdict record; see [`quality-gate.md`](./quality-gate.md).
- **Q4(b) (interactive default + `--yes` escape hatch).** The wizard is
  the default to give first-time adopters a guided bootstrap; `--yes`
  exists for CI/scripted use. `--with-X` flags are for operators who
  know exactly which features they want without the wizard preamble.
- **Adopter-first design.** Per the
  [`feedback_design_for_adopters_first`](#) memory, the framework
  defaults must work in a brand-new repo with no prior configuration —
  hence the always-on baseline + idempotent re-runs.

## See also

- [`docs/operations/quality-gate.md`](./quality-gate.md) — the
  `ai-sdlc/pr-ready` rollup architecture this init scaffolds.
- [`docs/operations/cli-hierarchy.md`](./cli-hierarchy.md) — day-2
  operations for AI-SDLC repos.
- The `init-features.ts` source — for adopters extending the wizard
  with custom features (the `FeatureTemplateSet` interface is the
  extension point).

## Task prefix

The readiness gates (3, 5 and 7) and the file-existence resolver build their task-id pattern from `task_prefix` in `backlog/config.yml` (AISDLC-1360); without it they use `AISDLC`.
