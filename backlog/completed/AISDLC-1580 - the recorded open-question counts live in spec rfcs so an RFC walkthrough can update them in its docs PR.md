---
id: AISDLC-1580
title: 'the recorded open-question counts live in spec/rfcs so an RFC walkthrough can update them in its docs PR'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - dor
  - docs-lane
dependencies: []
references:
  - pipeline-cli/src/dor/upstream-oq-gate.test.ts
  - pipeline-cli/src/dor/upstream-oq-gate.ts
  - pipeline-cli/attestation-core/docs-only-paths.mjs
  - spec/rfcs/README.md
  - scripts/check-rfc-registry.mjs
priority: high
---

## Description

A pull request that resolves an RFC's Open Questions cannot land without either breaking a test on `main` or being refused by the docs lane.

**Observed.**

- `pipeline-cli/src/dor/upstream-oq-gate.test.ts` ("real RFC files", "per-file counts match the recorded list") compares the number of unresolved Open Questions in every file under `spec/rfcs/` with a list written in the test file, `EXPECTED_OPEN_COUNTS`.
- 2026-12-13, first case: the walkthrough of the desktop-app RFC landed through the docs lane (#3459, 00:27Z) without the test edit. The test failed on `main` until an unrelated task removed the line in passing (#3497, 04:01Z), and it blocked that task's pre-push hook.
- 2026-12-13, second case: the walkthrough of the tracker-issue RFC (#3510) carries the one-line test edit. `cli-merge-if-eligible 3510 --source-kind docs` refuses it: "docs-lane PR changes paths outside the docs-only list: pipeline-cli/src/dor/upstream-oq-gate.test.ts". CI treats it as a code PR and fails `Review verdict (code PRs)` and `ai-sdlc/issue-link`. The sign-off, the task filing and the dispatch the operator asked for wait on this.

**Cause.** A record about documents (how many questions each RFC has open) is kept in a code file. The docs-only list (`pipeline-cli/attestation-core/docs-only-paths.mjs`) covers `spec/rfcs/` and does not cover the test file, so the record and the documents cannot change in one docs PR.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The requirement is that a change in the count of open questions is deliberate and seen in review (the test was added so the finder's behaviour on real files cannot drift unnoticed). It still holds. Nothing requires the record to be in a code file.
2. **Deleted.** The `EXPECTED_OPEN_COUNTS` constant in the test file.
3. **Simplified.** One data file under `spec/rfcs/` holds the same map; the test reads it. No new gate, no change to the docs-only list, no change to the finder.
4. **Accelerated.** A walkthrough updates the record in its own docs PR; no code PR, review round or second landing is needed.
5. **Automated.** `pnpm rfc:check` also compares the file with the RFCs, so a docs-only PR that forgets the record fails its own check before it lands.

**Required behaviour.**

- A JSON file under `spec/rfcs/` (for example `spec/rfcs/open-question-counts.json`) maps each RFC file name with at least one unresolved question to its count, with the same content the constant has on `main` when this task is done.
- The test reads that file and no longer holds the list.
- `pnpm rfc:check` fails when the file and the RFCs disagree, naming each RFC file and both counts. It uses the same finder as the gate (`findUnresolvedOqs`); if the script cannot import it, say in the PR how the two are kept the same.
- The file matches the docs-only pattern and is not a trust-chain path, so a PR that changes only RFC files and this file is accepted by the docs lane.
- `spec/rfcs/README.md` (the section on walkthroughs or the registry notes) says that a walkthrough updates this file in the same PR.

**Not in this task.** No change to which questions count as unresolved. No change to the docs-only list.

## Acceptance Criteria

- [x] #1 The count record is a JSON file under `spec/rfcs/`; `EXPECTED_OPEN_COUNTS` no longer exists in `pipeline-cli/src/dor/upstream-oq-gate.test.ts`, and the test reads the file and passes.
- [x] #2 The file's content equals the per-file counts of `main` at the time of the PR (the PR body shows the command used to produce it).
- [x] #3 `pnpm rfc:check` exits non-zero when a count in the file differs from the RFC, when an RFC with open questions is missing from the file, and when the file lists an RFC with none; each message names the RFC file and both counts (three tests).
- [x] #4 A test asserts that the file's path matches `DOCS_ONLY_PATTERN` and is not a trust-chain path.
- [x] #5 A test of the docs-lane path check accepts a changeset of one RFC file plus the count file, and still refuses one that includes the test file.
- [x] #6 `spec/rfcs/README.md` tells the author of a walkthrough to update the file in the same PR.
- [x] #7 `pnpm rfc:check`, the registry check and Prettier pass with the new file in `spec/rfcs/` (the registry check does not treat it as an RFC).

## Context

- **Knowledge store.** `cli-context query "open question count test docs lane rfc walkthrough"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-296 (the upstream open-question gate), AISDLC-878 and AISDLC-1476 (the docs-only list), AISDLC-1320 (the recorded counts). No open task or PR covers this.
- **Evidence.** #3459 and #3497 (first case); #3510 and the refusal text above (second case); planner session of 2026-12-13.
- **Authority.** Project rule: when a sanctioned path is missing, file a task. The operator's instruction of 2026-12-13 to sign off the tracker-issue RFC, file its tasks and dispatch them cannot be carried out until this lands.

## Final Summary

## Summary

The open-question counts now live in spec/rfcs/open-question-counts.json, and the gate test reads that file instead of EXPECTED_OPEN_COUNTS. A new check script, chained into pnpm rfc:check, fails when the file and the RFCs disagree. The README tells walkthrough authors to update the file in the same PR.

## Changes

- spec/rfcs/open-question-counts.json
- scripts/check-rfc-oq-counts.mjs
- scripts/check-rfc-oq-counts.test.mjs
- package.json
- pipeline-cli/src/dor/upstream-oq-gate.test.ts
- pipeline-cli/src/governance/merge-if-eligible.test.ts
- spec/rfcs/README.md

## Design decisions

I did not run the full pnpm build or pnpm test. I ran the two touched vitest files, the new node:test file, pnpm rfc:check, pnpm lint and pnpm format:check, and all passed. The check script imports findUnresolvedOqs from the built pipeline-cli/dist, because the gate code is TypeScript. CI and the main-health monitor both run pnpm build before rfc:check, and the script exits with a clear message if dist is missing. The PR body explains this. The backlog task file shows an uncommitted status change to In Progress. I left it out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
