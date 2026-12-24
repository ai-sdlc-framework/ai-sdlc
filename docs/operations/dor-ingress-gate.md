# DoR Ingress Gate (AISDLC-379)

The PR half of DoR ingress is the `dor-readiness-gate` job in
`.github/workflows/ai-sdlc-gate.yml` (AISDLC-834): one evaluation per PR,
no separate workflow or check run. `dor-ingress.yml` now handles issues
only. The job is a hard merge gate (it feeds `ai-sdlc/pr-ready`): a PR that adds or modifies a `backlog/tasks/*.md` file is
blocked when any of those tasks fails the Definition-of-Ready rubric and
does not carry an explicit operator-override.

## Behavior summary

For every PR opened / re-opened / synchronized that touches
`backlog/tasks/*.md`:

1. **Detect changed task files** — 3-dot diff against the PR base (AISDLC-197);
   moves on `main` from sibling merges are filtered out so a moved task
   doesn't enter the evaluation set spuriously.
2. **Evaluate each task** — `pipeline-cli dor-evaluate ... --hermetic`
   scores the task body against the seven-point rubric.
3. **Post the comment** — `<!-- ai-sdlc:dor-comment channel="author" -->`
   is created (or updated) on the PR listing per-task verdicts.
4. **Compute `has_violations`** — `pipeline-cli dor-pr-has-violations`
   consumes the per-task verdict JSONL and applies the operator-override
   rule (`blocked.reason` in frontmatter). Output is the
   `has_violations` step output.
5. **Fail the check** — when `has_violations == 'true'` the workflow exits
   `1`. The `dor-readiness-gate` job fails, `ai-sdlc/pr-ready` fails, and the
   PR cannot land.

Pre-AISDLC-379, step 5 did not exist: the check always returned SUCCESS
regardless of how many violations were posted. The 2026-05-20 RFC-0041
task-breakdown PR (the AISDLC-377 phase files) shipped with Gate-3
unresolved-reference violations on every task and the merge state was
CLEAN — auto-merge armed against the violations.

## Issue rerun on edit and the bug form default (AISDLC-1287)

`dor-ingress.yml` runs on `issues` with types `opened` and `edited` only; no
workflow listens for issue comments. Editing the issue is what reruns the
readiness check, and both the clarification comment and the stale warning say
so. Gate 1 needs at least one checklist line (`- [ ] ...`), so the bug report
form (`.github/ISSUE_TEMPLATE/bug-report.yml`) carries a required
`Acceptance Criteria` field whose default is a two-line checklist: "The
reported behavior no longer occurs" and "A test covers the fix". A bug filed
with the defaults passes gate 1.

## Issue path and Stage B call graph (AISDLC-979)

External GitHub issues enter only through `/ai-sdlc execute gh:<n>` run by a local agent; no CI trigger fires on an issue label (the `ai-eligible` label is removed).

DoR Stage B (`evaluateStageB`, `pipeline-cli/src/dor/stage-b.ts:321`) has a production path: `cli-dor-check` (`pipeline-cli/src/cli/dor-check.ts:23`) calls `refineBacklogTask` (`dor/ingress-claude.ts:209`), which calls `evaluateIssueE2EDetailed` (`ingress-claude.ts:280`), which calls `evaluateStageB` (`dor/composite.ts:227`). `import-spec/dor-at-import.ts:40` and `cli/index.ts:42` reach the same chain. `corpus-e2e.ts:159` is the corpus harness only.

## Gate 3 reference scope (AISDLC-898)

Gate 3 resolves only intentional references: frontmatter `references:`, markdown
links, RFC ids, URLs and `closes #N`-style issue citations in the body. A task id
(`AISDLC-N`) mentioned in body prose is narrative and is NOT a reference, so a
missing backlog file for it does not fail Gate 3. A task id that is a real
dependency belongs in frontmatter `dependencies:`, which Gate 7 still validates:
a `dependencies:` entry naming a missing task fails Gate 7. Broken file paths and
RFC ids still fail Gate 3 with the existing message.

## Operator override — `blocked.reason`

Tasks that carry a `blocked.reason` entry in their YAML frontmatter
bypass the gate. The operator has explicitly acknowledged the violation
and accepted the merge despite it (typically because the offending
reference will be resolved by the same PR's `main` merge).

```yaml
---
id: AISDLC-NNN
title: '...'
status: To Do
blocked:
  reason: 'RFC-0024 OQs acknowledged; operator walkthrough scheduled for 2026-05-20'
---
```

The override is the SAME mechanic the
[upstream-OQ gate (AISDLC-296)](../../spec/rfcs/RFC-0011-definition-of-ready-rubric.md)
already supports — a task whose `blocked.reason` is set skips both the
upstream-OQ gate (when called from `refineBacklogTask()` /
`/ai-sdlc execute`) AND the DoR ingress workflow gate.

### What the upstream-OQ gate counts (AISDLC-1320)

An entry is counted only when it is an open question: a question heading, or a
numbered or bold question item directly in the Open Questions section, with no
resolution marker. A numbered or bulleted list inside a question, or under a
sub-heading that is not a question (for example `### 15.1 Design Patterns`), is
part of that text and is not counted. The refusal prints each counted entry as
`<file>:<line>: <text>` (at most 20, then `and N more`).

When a task relies on an RFC's design but not on its open questions, the refusal
says: "If the task only relies on the RFC's design and not on its open questions,
list the RFC under `assumes:` instead of `requires:`". An `assumes:` RFC is not
refused on lifecycle or open questions.

Both single-line forms are recognised by `extractBlockedReason()` in
`pipeline-cli/src/dor/upstream-oq-gate.ts`:

```yaml
# Two-line form (preferred):
blocked:
  reason: 'text'

# Inline-braces form (rare but supported):
blocked: { reason: 'text' }
```

Use the override only when the violation is genuinely transient or
acknowledged. **Do not use it as a routine merge bypass.** The
calibration log captures every override so a recurring pattern surfaces
in `cli-dor-stats` digests.

## Branch protection

Only the `ai-sdlc/pr-ready` rollup is required for `main`; it includes
`dor-readiness-gate`. The canonical list is encoded in
`scripts/sync-dor-branch-protection.sh`:

```bash
scripts/sync-dor-branch-protection.sh                  # apply the canonical list
scripts/sync-dor-branch-protection.sh --dry-run        # print the gh api call
scripts/sync-dor-branch-protection.sh --repo owner/repo
```

Re-running the script is idempotent — it PATCHes the full required-
contexts list. To add or remove a context, edit the `REQUIRED_CONTEXTS`
array at the top of the script and re-run.

## Hermetic tests

| File | Coverage |
|---|---|
| `pipeline-cli/src/dor/pr-violations.test.ts` | Unit tests for `computePrViolations()` — clean / override / blocking / mixed-batch / missing-file / absolute-path / empty-input branches. |
| `pipeline-cli/src/cli/index.test.ts` (`dor-pr-has-violations` block) | CLI envelope shape + `--fail-on-violations` exit behavior. |
| `.github/workflows/__tests__/dor-ingress.test.mjs` | Issue-only `dor-ingress.yml`; `dor-readiness-gate` YAML structure — `Compute has_violations` step wiring, `Fail check on unresolved violations` step `exit 1` + `::error::` annotation, step order (comment-post BEFORE fail), CLI invocation via direct node bin path (CLAUDE.md CI rule). |

Run locally:

```bash
pnpm --filter @ai-sdlc/pipeline-cli test -- pr-violations
node --test .github/workflows/__tests__/dor-ingress.test.mjs
```

## Recovery — my PR is red

The PR comment lists every blocking task and the offending gate. Two
ways forward:

1. **Fix the task body.** Edit the file in the PR, push, the workflow
   re-runs, the comment updates, the check turns green.
2. **Acknowledge with an override.** Add a `blocked.reason` block to the
   task's frontmatter (see above), push, the check turns green.

The PR will NOT auto-merge until the check is green either way — that
is the whole point of the gate. Bypassing via
`AI_SDLC_BYPASS_ALL_GATES=1 git push` is permitted only for emergency
ship windows; document every use in the PR body
(see `docs/operations/emergency-bypass.md`).

## Pending references and the no-draft rule (AISDLC-879)

A reference to a task id (`AISDLC-N`) whose file does not exist on disk but is
added by another open filing PR (branch prefixes read from `.ai-sdlc/pr-lifecycle.yaml`) is `pending`, not a failure. Gate 3
passes and the PR comment lists the id and the PR that carries it under
"Pending references". An id that matches nothing (no file, no open filing PR)
still fails Gate 3. The `dor-readiness-gate` job builds the id-to-PR map before
evaluating and passes it to `dor-evaluate` as `AI_SDLC_DOR_PENDING_REFS` (JSON);
ids already on `main` count as resolved too.

Recovery: if a filing PR is red on a sibling that has not landed yet, then once
the sibling lands the hierarchy reconciler reenters the red PR (reenter path)
and it re-evaluates without a push. No workflow reruns other filing PRs.

No-draft rule: PRs that carry no task (the `ai-sdlc/decisions-sync` PR, filing
and chore PRs) open ready and are armed on open by `cli-merge-if-eligible --arm`;
a draft cannot land. The decisions-sync PR is created without `--draft`
(`decisions.syncPrDraft: true` is an adopter opt-in only).

Docs-only PRs skip the `lint` job (it is in the `ai-sdlc/pr-ready` allowed-skips
list); code PRs still run it.
