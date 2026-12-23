# Release Flow — release-please Rolling PR

> Triggered by: AISDLC-401 (parallel-merge CHANGELOG collision rate after AISDLC-400 queue drop)

> Backing out a bad release or plugin pin: see [`rollback.md`](rollback.md).

## Model: rolling release PR

AI-SDLC uses [release-please](https://github.com/googleapis/release-please) in its
**rolling release PR** mode. The key invariant:

- **Regular feature PRs MUST NOT modify CHANGELOG.md.**
- **Only the rolling release PR** (`chore: release main`, maintained by
  `googleapis/release-please-action`) ever touches CHANGELOG.md.

This model eliminates the class of parallel-merge conflicts where two feature PRs
land simultaneously and both edit the `## Unreleased` section of a CHANGELOG —
a collision rate that became visible once the merge queue was dropped (AISDLC-400).

## How it works

1. **Developer pushes a feature branch** with conventional-commit messages
   (`feat:`, `fix:`, `chore:`, etc.). The CHANGELOG.md files stay untouched.

2. **PR merges to `main`** via the standard review flow. The squash-commit's
   subject line carries the conventional-commit prefix — this is what
   release-please reads.

3. **`release.yml` fires** on every push to `main`. It runs
   `googleapis/release-please-action@v4`, which:
   - Parses the new commit messages since the last release tag.
   - Opens or updates the single rolling PR titled `chore: release main` on
     the `release-please--branches--main` branch.
   - The rolling PR accumulates: version bumps in `package.json` files +
     CHANGELOG.md entries for each package.

   **Single PR (DEC-0278, AISDLC-1142):** the plugin joins the `node-packages`
   linked-versions group, so one release PR bumps the runtime packages, the
   plugin `version` fields and the two `runtimeDependencies` pins
   (`@ai-sdlc/orchestrator`, `@ai-sdlc/pipeline-cli`) to the same exact version
   through `json` `extra-files`. There is no post-release pin-sync job and no
   bot PR to attest; `release-please-config.test.mjs` fails when either plugin
   manifest pin differs from the `pipeline-cli` version in
   `.release-please-manifest.json`. The release branch receives exactly one
   push (release-please's own). The cache-rebuild step retries a failed
   install, since the registry can lag `publish` by minutes.

   **SDK version constants (AISDLC-1342):** the release PR may also change
   `sdk-go/aisdlc.go` and `sdk-python/src/ai_sdlc/__init__.py` (the `extra-files`
   of `sdk-go` and `sdk-python`), and in each only the quoted version on the one
   line marked `x-release-please-version`. Any other change, a missing or second
   marker, or a non-version value is refused by the release content check.
   **Rule for a new `extra-files` entry:** add its path to
   `RELEASE_FILE_ALLOWLIST` in `pipeline-cli/src/governance/release-merge.ts`
   and give it a content rule in `validateReleaseContent`; a test fails when a
   path in `release-please-config.json` is not on the allowlist. `sdk-go` sets
   `bump-minor-pre-major`, so a breaking change bumps its minor while below 1.0
   (DEC-0413).

4. **Operator merges the rolling release PR** when ready to cut a release.
   After merge, `release.yml`'s `publish-npm` job runs and pushes to npm.

## npm authentication (trusted publishing, AISDLC-1542)

`publish-npm` authenticates to npm by trusted publishing (OIDC): the job's
`id-token: write` permission is the credential, and no npm token is stored.
`pnpm publish` shells out to npm, so the job installs a pinned npm that supports
it (11.5.1 or later, see <https://docs.npmjs.com/trusted-publishers>) and passes
it with `--npm-path`. Prepending it to `PATH` is not enough: pnpm puts Node's own
directory, with the bundled npm, ahead of `PATH`.

Every published package needs a trusted publisher on npmjs.com: repository
`ai-sdlc-framework/ai-sdlc`, workflow file `release.yml`, no environment. Add it
for a new publishable package before its first CI publish. Renaming
`release.yml` or adding a job `environment` breaks publishing until every
package's publisher is updated.

npm does not verify a trusted publisher when it is saved, and a new publisher
**expires unless its first publish succeeds within 2 days**
([npm docs](https://docs.npmjs.com/trusted-publishers)). So create a new
package's publisher only when its release is ready to merge.

### Trusted publisher check (`npm-trust-check`, AISDLC-1702)

The `release.yml` job `npm-trust-check` runs on every push to `main` and on
manual runs, and `publish-npm` does not start when it fails. It publishes
nothing and installs nothing: for every non-private workspace package
`scripts/check-npm-trusted-publishers.mjs` requests a GitHub OIDC token and
exchanges it at npm
(`POST /-/npm/v1/oidc/token/exchange/package/<name>`, success is 201), the step
`npm publish` performs first. npm matches the workflow file name, so the check
only means something from `release.yml`.

| Result | Effect |
|---|---|
| 201 | accepted |
| Other 4xx (except 408 and 429) | job fails and names each rejected package with the fix |
| 408, 429, 5xx, redirect or other status, network error | warning, job passes |

npm does not document which status means "no matching trusted publisher". A
successful exchange shows that npm accepts this workflow for the package; it does
not prove that the later publish succeeds.

A newly public package keeps the job red from the push that adds it until its
publisher exists. If the check stops a release publish, fix the publisher, then
run `gh workflow run release.yml --ref main -f force_publish=true`.

## What contributors do (and don't do)

| Do | Don't |
|---|---|
| Write conventional-commit messages (`feat:`, `fix:`, etc.) | Edit CHANGELOG.md manually |
| Let release-please manage version bumps | Manually bump versions in package.json |
| Merge the rolling release PR when ready to ship | Merge the release PR before tests pass |

## How to trigger a release PR refresh

If the rolling release PR is stale (was closed, or you need to add a commit to the
next release after a long quiescent period), trigger a manual run:

```bash
gh workflow run release.yml --ref main
```

This runs `release-please-action` immediately, which opens a fresh rolling PR (or
updates the existing one if the branch still exists).

## Packages tracked by release-please

All packages listed in `release-please-config.json` under `packages:`. Each package
has a `release-type` (`node`, `python`, `go`, `simple`) and a corresponding entry in
`.release-please-manifest.json` that tracks the last-released version.

The `node-workspace` plugin keeps all `node`-type packages in sync (they share a
version number via the `linked-versions` plugin grouping `node-packages`).

## Troubleshooting

**The rolling PR is not picking up my commit.**
Ensure your merge-to-main commit subject starts with a recognized conventional-commit
type (`feat`, `fix`, `perf`, `revert`). Types like `chore`, `refactor`, `test`,
`ci`, `docs` are valid but hidden in the changelog (configured in `changelog-sections`
of `release-please-config.json`).

**I need to add a pre-release entry.**
Use a conventional-commit message with `!` for breaking changes (`feat!:`) or the
standard types. release-please will categorize it automatically.

**The rolling PR has a CHANGELOG conflict with a regular PR.**
This means a regular PR touched CHANGELOG.md. Identify the offending commit with:

```bash
git log --oneline --diff-filter=M -- '*/CHANGELOG.md' origin/main..HEAD
```

Then remove those CHANGELOG changes from the regular PR and push. The rolling PR
will reconstruct them from commit history.

## Hook-level control and CI re-check

Landing a release is a planner or dispatch decision (DEC-0042). The role check inside
`cli-merge-if-eligible --source-kind release` is a mistake guard (DEC-0038), so the boundary lives
in the PreToolUse role tool policy (`ai-sdlc-plugin/hooks/lib/role-tool-policy.js`, AISDLC-717):

- The executor default rule `release-merge` refuses a Bash command that INVOKES
  `cli-merge-if-eligible` unless every source-kind option (`--source-kind`, `--sourceKind`,
  `--source_kind`, pair or `=` form) carries a literal non-release value (`backlog`, `gh-issue`,
  `decisions-sync`, `docs`, `deps`, `envelope`). A hidden value (`$K`), a missing value or no source-kind option
  fails closed. Detection is the same as the executor `cli-decisions` rule: command position, node
  path form, runners; any `sh -c`, `eval`, `xargs` or `node -e` wrapper that mentions the command is
  refused; a `grep` or `cat` that only mentions the command passes.
- The refusal says: releases are run by the planner or dispatch session; escalate to your dispatch
  session. It never sends the agent to the operator.
- Planner and dispatch roles have no default rules, so planner-run releases work with nothing
  configured. `--source-kind backlog` for an executor's own task PR is unaffected.
- CI job `release-content` (in `ai-sdlc-gate.yml`, part of the `ai-sdlc/pr-ready` rollup) runs
  `cli-release-content-check` on every push to `release-please--branches--main`. It re-runs the
  release content allowlist (paths and version-only content), so a release PR armed for auto-merge
  cannot merge content that was not eligible when it was armed. The failure message names the
  offending path.
