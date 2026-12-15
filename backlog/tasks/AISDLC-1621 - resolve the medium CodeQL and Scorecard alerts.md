---
id: AISDLC-1621
title: 'fix(security): resolve the 36 medium CodeQL alerts and the open Scorecard alerts'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - security
  - fix
priority: medium
dependencies:
  - AISDLC-1620
references:
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/steps/03-setup-worktree.ts
  - pipeline-cli/src/steps/12-sibling-prs.ts
  - pipeline-cli/src/steps/00-5-sync-parent.ts
  - pipeline-cli/src/steps/10-finalize.ts
  - pipeline-cli/src/steps/11-late-rebase.ts
  - pipeline-cli/src/steps/land-prep.ts
  - pipeline-cli/src/orchestrator/rollback.ts
  - pipeline-cli/src/judgment/agent-output-checks.ts
  - pipeline-cli/src/runtime/exec.ts
  - reference/src/adapters/figma-variables/figma-to-dtcg.ts
  - .github/workflows/release.yml
  - .github/workflows/ai-sdlc-gate.yml
  - .github/workflows/main-health-monitor.yml
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: 36 medium CodeQL alerts and 6 Scorecard alerts are open on main with no task. Most medium alerts (29) are `js/shell-command-constructed-from-input`: pipeline steps build a shell string from branch names, paths or task data. 2. Deleted: no behaviour change to any pipeline step beyond how it calls git/gh. 3. Simplified: replace string-built `execSync`/`exec` calls with argument arrays through the existing runner in `pipeline-cli/src/runtime/exec.ts` (or `execFileSync`); no new wrapper. 4. Accelerated: none. 5. Automated: none.

**CodeQL, medium:**
- js/shell-command-constructed-from-input (29): 220, 221, 222, 223, 224, 225, 226, 227, 229, 230, 231, 232, 238, 239, 242, 243, 244, 245, 248, 249, 250, 256, 259, 262, 263, 266, 267, 272, 273 (`gh api` lists the paths; mostly `pipeline-cli/src/steps/*`).
- js/shell-command-injection-from-environment (3): 219 `pipeline-cli/src/runtime/exec.ts:133`, 268 `ai-sdlc-plugin/commands/plugin-root-preamble.test.mjs:172`, 270 `scripts/measure-process-load.mjs:254`.
- js/prototype-polluting-assignment (2): 73, 74 `reference/src/adapters/figma-variables/figma-to-dtcg.ts:117`, `:121`.
- js/unnecessary-use-of-cat (1): 200 `pipeline-cli/src/governance/merge-if-eligible.test.ts:2497`.

**Scorecard:**
- PinnedDependenciesID (4): 198 `release.yml:316`, 205 `ai-sdlc-gate.yml:594`, 252 `ai-sdlc-gate.yml:550`, 218 `main-health-monitor.yml:343`. Pin to a hash or version as the check asks. Workflow edits are named here, so they are in scope.
- SASTID (128) and CIIBestPracticesID (127): investigate. If a config change in this repo clears the alert, make it. If one needs an action only the operator can take (OpenSSF Best Practices registration), run `cli-decisions escalate` with the options and leave that alert open; do not dismiss it.

Markers: security-alert:codeql:73 security-alert:codeql:74 security-alert:codeql:200 security-alert:codeql:219 security-alert:codeql:220 security-alert:codeql:221 security-alert:codeql:222 security-alert:codeql:223 security-alert:codeql:224 security-alert:codeql:225 security-alert:codeql:226 security-alert:codeql:227 security-alert:codeql:229 security-alert:codeql:230 security-alert:codeql:231 security-alert:codeql:232 security-alert:codeql:238 security-alert:codeql:239 security-alert:codeql:242 security-alert:codeql:243 security-alert:codeql:244 security-alert:codeql:245 security-alert:codeql:248 security-alert:codeql:249 security-alert:codeql:250 security-alert:codeql:256 security-alert:codeql:259 security-alert:codeql:262 security-alert:codeql:263 security-alert:codeql:266 security-alert:codeql:267 security-alert:codeql:268 security-alert:codeql:270 security-alert:codeql:272 security-alert:codeql:273 security-alert:scorecard:127 security-alert:scorecard:128 security-alert:scorecard:198 security-alert:scorecard:205 security-alert:scorecard:218 security-alert:scorecard:252

## Acceptance Criteria

- [ ] #1 Every listed CodeQL alert is fixed in code, or listed in a PR-body table "Dismiss after landing" with number, reason (`false positive` or `used in tests`) and a one-sentence code-reading justification.
- [ ] #2 Changed call sites have tests that pass a branch or path containing a space, `;` and a leading `-`, and assert the exact argv.
- [ ] #3 The four PinnedDependencies sites are pinned; SASTID and CIIBestPractices each have a fix or an escalation id in the PR body.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass; the pipeline canary passes on the PR.

## Context

- **Knowledge store.** `cli-context query "security alerts dependabot codeql token"` returned no entries on 2026-12-14.
- **Evidence 2026-12-14:** `gh api repos/ai-sdlc-framework/ai-sdlc/code-scanning/alerts?state=open` (59 open). Scorecard 130 (VulnerabilitiesID) is in AISDLC-1619; the 17 high CodeQL alerts are in AISDLC-1620, which this task follows because both edit `11-push-and-pr.ts`.
