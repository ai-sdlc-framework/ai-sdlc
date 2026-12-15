---
id: AISDLC-1618
title: 'fix(ci): nightly security findings job reads Dependabot alerts with its own token'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - ci
  - security
  - fix
priority: high
dependencies: []
references:
  - .github/workflows/ci.yml
  - scripts/security-findings-to-tasks.mjs
  - scripts/security-findings-to-tasks.test.mjs
  - README.md
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the README CI badge (`README.md:8`, workflow `ci.yml`) has been red every night since 2026-10-31. The only failing job is "Security findings to tasks" (added by AISDLC-940, #2060). Its dry-run step calls `gh api repos/<repo>/dependabot/alerts` with the workflow `GITHUB_TOKEN`, and GitHub answers `Resource not accessible by integration (HTTP 403)`. The Actions `GITHUB_TOKEN` has no permission that reads Dependabot alerts (`security-events: read` covers code scanning only). The operator chose a dedicated token on 2026-12-14. 2. Deleted: no badge move. `main-health-monitor.yml` was considered, but its macOS canary job is sometimes cancelled for lack of a hosted runner, so it would flap. No fallback that skips the Dependabot source. 3. Simplified: one new secret, used only for the Dependabot call; code scanning keeps `GITHUB_TOKEN`. 4. Accelerated: none. 5. Automated: none.

**Pre-condition (operator, class c):** the operator creates a fine-grained token (resource owner ai-sdlc-framework, repository ai-sdlc only, repository permission "Dependabot alerts: Read-only") and stores it as the repository secret `DEPENDABOT_ALERTS_TOKEN`. The code change does not wait for this; only AC4 does.

**Change:**
- `ci.yml`, job `security-findings`: pass `DEPENDABOT_ALERTS_TOKEN: ${{ secrets.DEPENDABOT_ALERTS_TOKEN }}` in the env of both steps (dry run and file tasks). Leave `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` for everything else.
- `scripts/security-findings-to-tasks.mjs`: `listOpenAlerts` runs the Dependabot call with `GH_TOKEN` set to `DEPENDABOT_ALERTS_TOKEN` in the child env. When `DEPENDABOT_ALERTS_TOKEN` is unset or empty, it falls back to the ambient `gh` auth, so a local run with an operator login keeps working. When a 403 comes back, the error message names the secret and the permission it needs ("Dependabot alerts: Read-only"). The job still fails: no silent skip.

## Acceptance Criteria

- [x] #1 Unit tests in `scripts/security-findings-to-tasks.test.mjs`: the Dependabot call gets `GH_TOKEN` from `DEPENDABOT_ALERTS_TOKEN` when it is set; the code-scanning call does not; with it unset, the child env is unchanged.
- [x] #2 A 403 on the Dependabot call exits non-zero with a message naming `DEPENDABOT_ALERTS_TOKEN` and the permission (test).
- [x] #3 The `ci.yml` job passes the secret only through `env:` on its two steps, never inline in a `run:` line. Job permissions are unchanged.
- [ ] #4 After the PR lands and the secret exists, a `workflow_dispatch` run of `ci.yml` on main is green, and its job summary lists the unfiled alerts. The PR body links the run, or says the run is waiting on the operator's secret.

## Context

- **Knowledge store.** `cli-context query "security alerts dependabot codeql token"` returned no entries on 2026-12-14.
- **Evidence 2026-12-14:** run 49156607421 (2026-12-13), job "Security findings to tasks", step "Dry run into the job summary": `gh: Resource not accessible by integration (HTTP 403)` on `repos/ai-sdlc-framework/ai-sdlc/dependabot/alerts?state=open&per_page=100`. Sampled failures from 2026-11-02 to 2026-12-13 all fail only in this job. The last green nightly was 2026-10-31T10:57Z, before #2060.
- **Related:** AISDLC-1619, AISDLC-1620 and AISDLC-1621 clear the alerts this job reads. Leave the repo variable `AI_SDLC_FILE_SECURITY_FINDINGS` unset until those land; their task files carry the alert markers, so the filer skips those alerts afterwards.

## Final Summary

## Summary

The nightly security-findings job now reads Dependabot alerts with its own token. `listOpenAlerts` sets `GH_TOKEN` from `DEPENDABOT_ALERTS_TOKEN` for the Dependabot call only. It falls back to ambient `gh` auth when the token is unset or empty. A 403 fails the job with an error naming `DEPENDABOT_ALERTS_TOKEN` and "Dependabot alerts: Read-only". `ci.yml` passes the secret through `env:` on both steps, and job permissions are unchanged.

## Changes

- scripts/security-findings-to-tasks.mjs
- scripts/security-findings-to-tasks.test.mjs
- .github/workflows/ci.yml

## Design decisions

The commit already existed from an earlier round. I rebased it onto origin/main and force-with-lease pushed it to the existing draft PR #3621. The first push attempt failed the pre-push typecheck in control-service, which this diff doesn't touch, because stale built types were missing. A `pnpm build` fixed it. I ran the 10 security-findings tests, which passed, and `pnpm build` and the prettier check on the changed files. I did not run the full `pnpm test` or `pnpm lint`; the orchestrator re-runs both. AC4 is waiting on the operator creating the `DEPENDABOT_ALERTS_TOKEN` secret, and then a `workflow_dispatch` run of `ci.yml` on main.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
