# Merge Without Queue — Operator Runbook

**Status:** Active (since AISDLC-400, 2026-05-23)
**Audience:** AI-SDLC operators managing the main branch merge flow.
**Prerequisite:** AISDLC-398 (content-addressed envelopes, `contentHashV4` / headBlobSha-based) must be merged before this runbook applies — the queue-drop is only safe because envelopes are now base-independent.

---

## TL;DR

The GitHub merge queue is **disabled**. PRs merge directly via GitHub's auto-merge (squash) once the single required check `ai-sdlc/pr-ready` passes. No serialization, no update-branch CI re-run, no `merge_group` events.

To re-enable the queue: see [Rollback procedure](#rollback-procedure) below.

---

## Why the queue was dropped (AISDLC-400)

Operator architectural review on 2026-05-23 determined the merge queue was overkill for this repo's scale:

| Queue benefit | Does this repo have the problem? |
|---|---|
| Serialized merges prevent concurrent-merge skew | No — 1-5 PRs in flight, solo operator + agents |
| Pre-merge skew testing (sibling-PR overlaps) | No — files are mostly disjoint across tasks |
| Atomic transactions (all-or-nothing CI + merge) | No — required by enterprise, not by a solo team |

| Queue cost | Felt? |
|---|---|
| 1x throughput (PRs queue behind each other) | Yes — autonomous drain is throughput-limited |
| 10-15 min update-branch CI re-run per PR | Yes — each merge triggers another full CI cycle |
| `merge_group` event complexity in workflows | Yes — 6 workflows had merge_group branches |
| v4-kick (attestation invalidation on queue rebase) | Was felt acutely; AISDLC-398 closed the gap |

**Verdict:** drop the queue, achieve equivalent safety via:
- Branch protection: require only `ai-sdlc/pr-ready` (Backlog Drift is a `needs:` of the rollup)
- Repo settings: squash-only merges (same as the queue's enforced strategy)
- AISDLC-398 content-addressed envelopes: base-independent, survive any commit-SHA change

### Why AISDLC-398 made this safe

Pre-AISDLC-398, the attestation envelope was `contentHashV4` — a SHA-256 of `{path, baseBlobSha}` entries, making it dependent on the PR's base commit. When the merge queue rebased the PR onto a new tip (because a sibling PR merged first), `baseBlobSha` changed, the envelope invalidated, and the queue ejected the PR. The operator had to manually rebase + re-sign (the "v4-kick").

AISDLC-398 changed the content hash to be base-independent (`headBlobSha` only). Envelopes now survive any commit-SHA change, including a force-push rebase. Dropping the queue is safe: there's no "queue rebase" to invalidate the envelope anymore.

---

## Current merge flow

```
1. Developer pushes branch + opens DRAFT PR
2. /ai-sdlc execute: reviewers run, attestation signed, draft flipped → ready
   (the gate decides "draft" from the live pull request state read through the API at run start, never from the event payload, so a stale draft event cannot leave `ai-sdlc/pr-ready` skipped on a ready pull request; AISDLC-1301)
3. cli-merge-if-eligible --arm runs after the draft is flipped ready
   → author in spec.governance.mergeAuthors? (AISDLC-1411; otherwise not armed)
   → the gate arms auto-merge (squash) once it is satisfied
4. GitHub waits for required checks:
   → ai-sdlc-gate.yml: Backlog Drift passes (backlog references valid)
   → ai-sdlc-gate.yml: ai-sdlc/pr-ready passes (lint + build + test + coverage + integration)
5. Both checks pass → GitHub squash-merges PR into main automatically
6. Nothing rebases the other open PRs. A PR is rebased only when it conflicts,
   by its executor or the conflict-resolver agent (AISDLC-727 / DEC-0056).
```

### Who gets armed (AISDLC-1411)

The `auto-enable-auto-merge.yml` workflow was retired in this repository (AISDLC-1720): GitHub stopped starting its `pull_request_target` trigger on 2026-12-02, every recent run ended in `startup_failure`, and more than 600 PRs merged without it. `cli-merge-if-eligible --arm` is the one way to arm a PR; it applies the merge gate the workflow never read. A PR is armed only when all of these hold:

- the PR is not a draft;
- its head branch is in this repository (fork PRs are never armed);
- its head branch does not start with `release-please--` (the operator arms the release PR);
- its author is in `governance.mergeAuthors` of `.ai-sdlc/agent-role.yaml`, compared case-insensitively.

A PR from anyone else, a collaborator with write access included, is not armed: a person reviews and merges it. The dispatch landing pass and the reconciler lanes apply the same author rule. The rule comes from 2026-11-25, when nine PRs from a collaborator (#2981 to #2988) were armed within seconds of opening and merged with no review. Adopters may still scaffold the workflow from `ai-sdlc init`; GitHub's block does not apply to private repositories.

Consequences:

- **Dependabot PRs** (author `dependabot[bot]`) are armed by the reconciler's deps lane (see "Envelope and deps follow-up rules" below).
- **MCP envelope PRs** opened by `release.yml` are authored by the owner of `AI_SDLC_PAT`. The reconciler arms them through the `envelope` lane (see below).
- **`docs-source-bump.yml` PRs** open in the docs site repository and follow that repository's rules.

### Envelope and deps follow-up rules (AISDLC-1548, DEC-0475)

Two PR shapes used to need a hand merge and no longer do. Both keep every other lane check: required checks green and `mergeStateStatus == CLEAN`.

- **Envelope lane** (`--source-kind envelope`; the reconciler's `envelope` kind, classified before the generic `ai-sdlc/` task rule). Eligible only when the PR is not a fork, its base is `main`, its head branch is `ai-sdlc/mcp-envelope-<semver>`, its author is in `mergeAuthors`, and its diff is exactly one added or modified file, `.ai-sdlc/attestations/mcp-server-<same semver>.dsse.json`. There is no head-commit-author check and no backlog task file check: `release.yml` commits as `release-bot@ai-sdlc.io`, which has no GitHub login, and for one machine-signed file on an in-repo branch the check adds nothing that write access, the diff shape and green CI do not already give.
- **Deps follow-up commits.** The deps lane still requires the dependabot PR author and a `dependabot/` head. A head commit not authored by dependabot is accepted when every commit after the last dependabot commit is authored by a `mergeAuthors` login and touches only a dependency manifest or lockfile (basename match in any directory: `go.mod`, `go.sum`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`). `package.json` is excluded because scripts can run code. The refusal names the first offending commit and file.
- An unlinked head commit author on the task lane is still refused.

### Two repository shapes for `--arm` (AISDLC-1009)

`cli-merge-if-eligible --arm` reads the repository's `allow_auto_merge` once per run and reports what GitHub shows, never what it was asked to do.

| Shape | `allow_auto_merge` | What `--arm` does | Report |
|---|---|---|---|
| Auto-merge available | `true` | Asks GitHub to merge later, then reads the PR back | `ARMED` only when the read-back shows an `autoMergeRequest`; `LANDED` if GitHub merged at once; otherwise `REFUSED` with the observed state |
| Auto-merge unavailable (GitHub Free private repository) | `false` | There is no "later": an eligible PR (green, CLEAN, trusted) takes the direct landing path | `LANDED` with the merge sha; a PR not yet eligible reports `NOT-ARMABLE: auto-merge unavailable on this repository (<reason>)` and nothing is armed, so dispatch retries next tick |

The audit record carries the observed outcome (`armed`, `landed`, `not-armable`, `refused`) and the `allow_auto_merge` value (`null` when unreadable, which keeps the arm path). See the GitHub Free row in `docs/operations/tooling-limitations.md`.

### Audit record location (AISDLC-1010)

The landing gate appends its audit record to `<main checkout>/artifacts/_governance/merge-audit-<date>.jsonl`. The main checkout is the parent of the repository's git common dir, so a run from a linked worktree writes to the same file as a run from the main checkout, and the worktree sweep cannot delete it. `$ARTIFACTS_DIR` still overrides the location when set (the file is then `$ARTIFACTS_DIR/_governance/merge-audit-<date>.jsonl`).

CI runs once per pull request (AISDLC-727): `ai-sdlc-gate.yml` is the only workflow that runs the suite on `pull_request` events. `ci.yml` runs on pushes to `main` and the nightly schedule only (the post-merge full run). The jobs that used to exist only in `ci.yml` (`Backlog Drift`, first-run smoke, Python SDK, Go SDK) moved into the gate workflow and feed `ai-sdlc/pr-ready`; `Backlog Drift` is a `needs:` of the rollup, not a separately required context.

Per push, a trusted PR starts one workflow: `ai-sdlc-gate.yml` (AISDLC-934, DEC-0250; `auto-enable-auto-merge.yml` was retired by AISDLC-1720). The issue-link and RFC lifecycle checks are jobs of the gate and feed `ai-sdlc/pr-ready`; CodeQL scans `main` and a weekly schedule, not PRs. The untrusted-contributor workflows start only to skip their jobs for trusted PRs. See the "Consolidated gate" section of `docs/operations/quality-gate.md`.

Total wall-clock time: ~5-10 min (CI time) vs ~15-25 min with the queue (CI + queue probe + update-branch CI re-run).

---

## Docs lane head prefixes (AISDLC-1006, DEC-0265)

`cli-merge-if-eligible --source-kind docs` accepts a PR whose head branch starts with `ai-sdlc/file-` (`cli-file` filing PRs) or `docs/` (RFC walkthroughs, RFC filings, docs corrections). Any other head is refused with a message naming both prefixes. The author allow-list, the green `ai-sdlc/pr-ready` rollup, `mergeStateStatus == CLEAN` and the docs-only path check are unchanged, so a code change on a `docs/*` branch is still refused by the lane.

---

### Refused at open time (AISDLC-1799)

The plugin's PreToolUse hook refuses `gh pr create` in an agent session when:

- the head branch is under `ai-sdlc/` and no lane accepts it (not `ai-sdlc/<task-id>-*`, `file-*`, `update-*`, `close-*`, `issue-<n>`, `decisions-sync` or `mcp-envelope-<semver>`, and the title does not end in a task id). Branches outside `ai-sdlc/` are not name-checked;
- the head shares commits beyond its base with an open pull request. To stack on one, pass `--base <its branch>`.

The hook and the merge gate read the names from `pipeline-cli/shared/landing-branches.json`. If GitHub cannot be read, the command runs and one line says it was not checked.

## RFCs with declared review authorities (AISDLC-1449, DEC-0440)

An RFC can declare `reviewAuthorities` in its frontmatter (see `spec/rfcs/README.md`). `cli-merge-if-eligible` refuses, for every source kind, a PR that changes, renames or deletes an RFC whose copy on main declares a non-empty list, in merge mode and in `--arm` mode, and turns off auto-merge on such a PR when it finds it armed. The copy is read from main, never the PR head; a copy that cannot be read or parsed is refused as well. The refusal names the RFC, each role and login, and ends "merge by hand after they reply (DEC-0440)".

- The reconciler routes the PR to the planner once, with the refusal as the reason, and never arms that head again.
- The landing pass records the refusal under `<board>/notes/land-<pr>-<sha>.authority-hold.txt` and never attempts that head again.
- **The only release is the operator's hand merge**, after the declared authorities have replied. Nothing detects the reply.

A newly added RFC and an RFC with no declaration are not affected, so a repository with no `reviewAuthorities` anywhere sees no change.

The former "Known gap" (the `auto-enable-auto-merge.yml` workflow armed a `mergeAuthors` PR without calling the merge gate, so it ignored the declaration) is closed: the workflow was retired (AISDLC-1720) and every arm goes through the gate.

---

## Open PR handling (AISDLC-727 / DEC-0056)

`auto-rebase-open-prs.yml` was deleted. It rebased every other open PR after every merge to `main`; each rebase restarted CI, cancelled runs in flight, disarmed auto-merge and invalidated the attestation envelope's head binding (a 50-PR sample showed ~37 workflow runs per PR, 343 cancelled runs and auto-merge toggled about 350 times). The up-to-date requirement on `main` is on (`strict=true`, as `scripts/sync-branch-protection.sh` applies), so GitHub disarms a BEHIND PR; the rebases are not restored because the arm is: the reconciler re-arms any green CLEAN ready task PR that is unarmed (AISDLC-1097).

Current rule: a PR is rebased only when it conflicts with or is BEHIND `main`, by its executor, the reconciler (`land-prep`) or the `ci-conflict-resolver` / `/ai-sdlc rebase` path; it then merges once required checks pass. AISDLC-491 / AISDLC-448 kept the v6 attestation valid across a rebase; the v6 envelope is retired (RFC-0061) and a rebase now needs no re-sign: the gate carries an approved verdict record forward when the reviewed diff replays cleanly (see the carry-forward rule below).

`auto-rebase-on-queue-kick.yml` was also deleted: it triggered only on `ai-sdlc/attestation` failures on `gh-readonly-queue/main/pr-*` probe SHAs, which no longer exist. `auto-rearm-on-dequeue.yml` was deleted too (AISDLC-832, DEC-0099): its dequeue trigger cannot fire without a merge queue.

If you turn the up-to-date rule off in branch protection (and the script), a BEHIND PR merges as-is and the re-arm above becomes a safety net only. The strict value here and in the script is pinned by `scripts/sync-branch-protection.test.mjs`.

---

## Monitoring for merge skew

Without a queue, concurrent merges from different branches can occasionally land on main in the same CI window. For this repo (1-5 PRs in flight), the risk is low but not zero.

**What to watch:**
- `ci.yml` failures on `main` branch (the `push: branches: [main]` trigger) — these indicate a merge introduced a regression.
- PRs with overlapping file changes where the second-merged PR didn't see the first's changes in testing.

**Response to a merge skew incident:**
1. Identify which two PRs touched the same file and merged in close succession.
2. Run `git log --first-parent main -5` to see the merge order.
3. Check if the regression is in the overlap zone.
4. If skew becomes a recurring pattern (>2 incidents/month), re-enable the merge queue per the rollback procedure below.

**Expected skew frequency at this scale:** very low. Industry data suggests merge queues provide meaningful benefit at >50 PRs/day or when multiple teams frequently touch the same files. At <5 PRs/day with disjoint files, direct merge is effectively equivalent.

---

## Operator action checklist (post-AISDLC-400 merge)

Run `scripts/sync-branch-protection.sh` first (automated), then complete the UI steps:

### Step 1 — Apply branch protection (automated)
```bash
cd <repo-root>
bash scripts/sync-branch-protection.sh
```

This PATCHes required_status_checks to `[ai-sdlc/pr-ready]` with `strict: true`. Requires admin permission. Safe to re-run.

### Step 2 — Disable merge queue in branch protection (UI)
1. Go to **Settings → Branches → Edit rule for `main`**
2. Uncheck **Require merge queue** (if checked)
3. Save

### Step 3 — Set squash-only merge in repo settings (UI)
1. Go to **Settings → General → Pull requests**
2. Set **Default merge method** to **Squash merging**
3. Uncheck **Allow merge commits**
4. Uncheck **Allow rebase merging**
5. Save

These settings ensure that even if auto-merge is manually triggered without `--squash`, the repo-level default squash setting applies.

### Step 4 — Verify
Open a trivial docs PR (or use an in-flight PR) and confirm:
- `cli-merge-if-eligible --arm` arms the PR with squash auto-merge
- `ai-sdlc/pr-ready` appears in required checks and goes green
- `Backlog Drift` is not a required context but gates `ai-sdlc/pr-ready`
- PR merges automatically as a squash commit once both checks pass

---

## Rollback procedure

If dropping the queue causes merge-skew problems, re-enable it without any code revert:

### GitHub UI path (fastest)
1. **Settings → Branches → Edit rule for `main`**
2. Check **Require merge queue**
3. Set queue strategy: **Squash** (to keep linear history)
4. Save

### Code path (complement to UI)
After re-enabling the queue via UI, restore the `merge_group` triggers in:
- `.github/workflows/ai-sdlc-gate.yml (attestation-gate job)` — add back the `merge_group: types: [checks_requested]` block
- `.github/workflows/ai-sdlc-review.yml` — add back the `merge_group: types: [checks_requested]` block
- `.github/workflows/ai-sdlc-gate.yml` — add back `merge_group: types: [checks_requested]`
- the `--squash` flag in the arm step (the queue enforces its own strategy)

Use `git log --oneline -- .github/workflows/` to find the AISDLC-400 commit and cherry-pick the reverse diff if needed.

**Note:** The `auto-rebase-on-queue-kick.yml` workflow (deleted by AISDLC-727) would need to be restored from git history for queue-kick recovery automation.

---

## When to re-enable the queue

Re-enable the queue if **any** of these become true:
- Concurrent merges are causing `main` CI failures more than twice per week
- Multiple team members (not just the operator) are independently merging PRs
- PR volume exceeds 30/day (queue's throughput cost is offset by its safety gain at that scale)
- A security or compliance requirement mandates serialized merges

At the current scale (1 operator, 1-5 AI agents, <10 PRs/day), direct merge remains the correct choice.

---

## Re-arm after a rebase-only force-push (AISDLC-872)

A lease push after a rebase dismisses the GitHub review and clears auto-merge even
when no content changed (153 approval dismissals across 16 sampled PRs in 24h, about
70 PR-hours of green but unmerged PRs). The attestation is already keyed on patch-id,
so the content proof survives a rebase; only the review and the arm are lost.

**Predicate.** `isRebaseOnlyPush` (`pipeline-cli/src/governance/rebase-rearm.ts`): the
`git patch-id --stable` of the new head (against its merge-base with `origin/main`,
attestation paths excluded) equals that of the previously armed head. Any failure to
compute either id fails closed (not rebase-only).

**Rule.** `cli-merge-if-eligible <pr> --source-kind backlog --rearm-previous-head <old-head-sha>`
arms only when the predicate holds, then runs the normal eligibility checks (fork, author,
base, task, head commit, required checks) and `--arm`. A push that changes the patch-id is
refused and needs a fresh review and arm. `/ai-sdlc rebase`, `ci-conflict-resolver` and
`rebase-resolver` all re-arm through this one command; no new direct merge call exists.
The arm step arms only merge-author PRs (AISDLC-1411); the retired `auto-enable-auto-merge.yml` workflow no longer re-arms on `synchronize` (AISDLC-1720).

**Operator decision: "Dismiss stale pull request approvals" (branch protection).** GitHub
cannot tell a rebase-only push from a content change, so the setting is not changed from
code. Options:

| Option | Effect | Trade-off |
|---|---|---|
| Keep enabled (current) | Every push dismisses reviews; the re-arm above restores auto-merge for rebase-only pushes | Safest; the arm is the only thing restored, a fresh review is still needed where one is required |
| Disable | Approvals survive any push | Removes the content-change guard; a changed patch-id would keep a stale approval |
| Keep enabled, drop required reviews (merge gate is `ai-sdlc/pr-ready` only) | Dismissal has no effect on merge | Already the case if only `ai-sdlc/pr-ready` is required |

Recommendation: keep enabled; the code rule removes the manual step without weakening it.

---

## Decision-catalog sync commits (AISDLC-1008)

The `ai-sdlc/decisions-sync` commit written by `remote-persist.ts` uses the operator's own git identity (`git config user.name` / `user.email`, the same identity `cli-file` uses). There is no synthetic bot identity: the landing gate in `merge-if-eligible.ts` refuses any head commit whose author is not linked to a GitHub account on the `mergeAuthors` allow-list, so a synthetic author meant every sync PR needed a human to re-author and land it. With the configured identity the existing author check passes with no new exemption, and `--source-kind decisions-sync` keeps its branch-name check. If the identity is unset, the sync refuses and pushes nothing.

---

## Carry-forward rule if the queue returns (RFC-0061 OQ-5, AISDLC-1170)

`merge_group` is not wired to the review-verdict check. If the merge queue is re-enabled, the queue's synthetic head must be checked with the same function the PR check uses, `cleanReplayCarriesForward` (`pipeline-cli/src/attestation/clean-replay.ts`): a verdict carries forward when the candidate head's tree equals the reviewed head's tree (message-only change), or when `git merge-tree --write-tree --merge-base=<reviewed base> <candidate base> <reviewed head>` is conflict-free and its tree equals the candidate head's tree. It needs git 2.40 or later and refuses with a named error on older git. No path writes a new verdict ref for a carried-forward head.

Why no queue wiring is needed today: a direct squash merge of a head that is behind `main` is a clean three-way replay of the PR's change onto the new tip, and GitHub refuses that merge on conflict. A merge that GitHub accepts is therefore already a clean replay, which is exactly what the carry-forward rule accepts.

---

## References

- AISDLC-400 — task that dropped the queue
- AISDLC-398 — content-addressed envelopes (prerequisite that made this safe)
- AISDLC-399 — conditional update-branch (superseded by AISDLC-400)
- AISDLC-491 — patch-scoped verifier / rebase-invariant v6 attestation for disjoint PRs
- AISDLC-495 / DEC-0010 — strict guard in auto-rebase-open-prs.yml (workflow since deleted)
- AISDLC-727 / DEC-0056 — one CI run per PR; auto-rebase workflows retired
- AISDLC-1720 — retired the `auto-enable-auto-merge.yml` workflow in this repository
- `scripts/sync-branch-protection.sh` — idempotent branch protection sync script
- `docs/operations/quality-gate.md` — `ai-sdlc/pr-ready` rollup documentation
