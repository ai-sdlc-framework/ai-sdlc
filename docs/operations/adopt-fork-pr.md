# Adopting a fork contributor PR

A fork contributor's PR runs through the untrusted-contributor gate
(`.github/workflows/untrusted-pr-gate.yml`, configured by
`.ai-sdlc/untrusted-pr-gate.yaml`). The normal path needs no adoption: the
checks and the review run, a maintainer approves the head, and the PR merges
automatically. The PR's status comment says where it stands (see
[the gate runbook](untrusted-pr-gate.md)).

## When to use it

Adopting is the exception, for a PR that cannot take the normal path because it
needs a file a fork may not change. Use it only with the operator's word, and
only when the maintainer has read the fork PR and wants the change. Do not use it
to get around a review finding, and never run it automatically.

- A file outside `allowedMutationGlobs` that is not protected (for example a
  regenerated `conformance/parity/manifest.json`) can be adopted.
- A protected file cannot be adopted by the command (see below): a maintainer
  makes that change in their own commit.

The command refuses:

- a PR whose head branch is in this repository (run the normal pipeline on it);
- a PR that is closed or merged;
- a PR that changes any path in the gate's `protectedPaths`
  (`.github/**`, `.ai-sdlc/**`, a `package.json`, a lockfile,
  `ai-sdlc-plugin/agents/**`), or whose full changed-file list it cannot read.
  A cherry-pick goes through git, not the editor hooks, and an in-repo branch
  runs its workflows with repository secrets on push, so adopting such a change
  would turn the gate's hardest refusal into trusted code. A maintainer who
  wants a protected change makes it in their own commit.

After the cherry-pick the developer round runs
`git diff --name-only origin/main...HEAD` and stops before pushing if any path
is protected (the fork PR may have changed after adoption).

## How

```bash
node pipeline-cli/bin/cli-file.mjs adopt-pr <number> --id <free task id> --pr
```

The command reads the PR from GitHub and writes a backlog task that names:

- the fork PR number and URL;
- the fork head SHA;
- the PR author and the author of each commit;
- the files the PR changes.

It then files that task the way `cli-file task --pr` does: a filing PR, plus
a one-task dispatch brief on the local board. Use `--no-brief` to skip the
brief, and `--out <dir>` to keep the draft in a directory of your choice.
Without `--pr` the task is committed and pushed on its filing branch, but no
filing PR is opened.

The developer round then:

1. runs `git fetch origin pull/<number>/head` and checks that `FETCH_HEAD` is
   the recorded head SHA (if the PR moved, it stops and reports it);
2. cherry-picks the listed commits, which keeps the contributor as the commit
   author;
3. puts any extra change, such as a regenerated file, in a separate commit;
4. opens a PR whose body says it supersedes the fork PR and credits the
   contributor.

The adopted branch is an in-repo task branch, so the usual review, verdict
and merge gates apply to it.

## What stays with the operator

The command never comments on the fork PR and never closes it. After the
adopted PR lands, the operator closes the fork PR with a reference to the
landed PR and thanks the contributor.

## Governance-boundary infrastructure errors

The `ai-sdlc/governance-boundary` check reads the fork's changed files from
the GitHub compare API. When that call fails (for example HTTP 500), the
status is still `failure`, but its description says it is a GitHub API
infrastructure error, not a fork governance change. Re-run the job.
