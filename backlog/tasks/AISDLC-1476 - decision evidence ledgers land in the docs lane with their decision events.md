---
id: AISDLC-1476
title: "Decision evidence ledgers land in the docs lane with their decision events"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - decisions
  - bug
dependencies: []
references:
  - pipeline-cli/attestation-core/docs-only-paths.mjs
  - pipeline-cli/src/decisions/evidence-ledger.ts
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/decision-authority.md
---

## Description

Reported by the ai-sdlc-enterprise planner (plugin 0.47.0, 2026-11-29), and hit in this repo too. `cli-decisions add|answer --evidence ... --file --pr` stores the passing rubric ledger as `.ai-sdlc/decisions/evidence/DEC-NNNN.json` in the filing PR (`docs/operations/decision-authority.md` ~69, ~78; DEC-0442). The branch is `ai-sdlc/file-dec-*`, so the reconciler and lander route it to the docs lane (AISDLC-1374), but `DOCS_ONLY_PATTERN` (`pipeline-cli/attestation-core/docs-only-paths.mjs`) covers `.ai-sdlc/_decisions/` and not `.ai-sdlc/decisions/evidence/`. Result: `cli-merge-if-eligible --source-kind docs` refuses with "docs-lane PR changes paths outside the docs-only list: .ai-sdlc/decisions/evidence/DEC-NNNN.json"; the reconciler's arm fails repeatedly and the PR is routed to the planner. Seen: enterprise PR #203 (DEC-0056), this repo's #3172 (DEC-0457, held for planner ~23h).

Every decision filed with evidence (required for every `answer` and most `add`s) is therefore stranded; the backlog lane refuses it too (no task id).

**Five-step review (requirements first).**
1. Question: the requirement is "a decision filing PR (events plus its evidence ledger) lands through the docs lane like other records". The ledger is a record of the same filing, written by the CLI; it is not executable and steers no agent.
2. Delete: nothing.
3. Simplify: add `.ai-sdlc/decisions/evidence/<DEC-NNNN>.json` (anchored, `.json` only, one level) to `DOCS_ONLY_PATTERN` and `RECORDS_ONLY_PATTERN`, and update the covered-prefixes comment. Moving the ledger under `_decisions/` was considered and rejected: the path is documented and cited by RFC `Evidence:` lines and the AskUserQuestion gate.
4. Accelerate: none.
5. Automate: tests below.

**Authority precondition.** `.ai-sdlc/_decisions/` became docs-only under AISDLC-878/1374; evidence ledgers are the same filing's records. Before changing the pattern, the developer confirms that no CI check that validates a ledger (`cli-decisions evidence check` or equivalent) is skipped for docs-only PRs as a result; if one would be, keep that check running on docs-only PRs in the same change, or stop and escalate with `cli-decisions escalate` rather than loosening it.

## Acceptance Criteria
- [ ] #1 `DOCS_ONLY_PATTERN` and `RECORDS_ONLY_PATTERN` accept `.ai-sdlc/decisions/evidence/DEC-0056.json` and reject `.ai-sdlc/decisions/evidence/x/y.json`, `.ai-sdlc/decisions/evidence/DEC-1.js` and `.ai-sdlc/decisions/other.json`; vitest covers each.
- [ ] #2 `cli-merge-if-eligible --source-kind docs` on a fixture PR with `.ai-sdlc/_decisions/events/*.json` plus `.ai-sdlc/decisions/evidence/DEC-NNNN.json` on an `ai-sdlc/file-dec-*` head is eligible.
- [ ] #3 The PR body states which CI checks run on such a PR before and after (per the authority precondition).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
