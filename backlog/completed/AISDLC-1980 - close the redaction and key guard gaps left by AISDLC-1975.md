---
id: AISDLC-1980
title: 'fix(plugin): close the redaction and key guard gaps left by AISDLC-1975'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - security
  - hooks
priority: medium
dependencies:
  - AISDLC-1975
references:
  - reference/src/security/secret-redact.ts
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
dispatchable: true
---

## Description

**Problem.** The reviewers of AISDLC-1975 (PR #4525) approved it and confirmed cases that still get through. All files named here arrive with that PR.

- **Secret names in JSON and YAML.** `WEBHOOK_SECRET: <hex>` and `"AI_SDLC_WEBHOOK_SECRET": "<hex>"` pass unchanged, for example when an agent reads the `env` block of a settings file. This is the same secret that leaked on 2026-12-30; only the `NAME=value` form is covered.
- **Tokens with a dot.** `Authorization: Bearer ya29.<rest>` and `password: Ab1.<rest>` pass unchanged, because the literal-value check in `ai-sdlc-plugin/hooks/lib/output-redaction.js` refuses unquoted values that contain `.`.
- **Commands the key file guard misses.** `if true; then cat <key>; fi`, `for i in 1; do cat <key>; done`, `timeout 5 cat <key>` and `sudo -u bob cat <key>` are allowed, because `ai-sdlc-plugin/hooks/lib/key-file-guard.js` reads the wrong word as the command.
- **Installed plugin path untested.** The tests find the redactor only through the monorepo fallback, so a wrong path in an installed plugin would leave adopters without redaction while the tests pass.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the goal of AISDLC-1975 stands, a secret value never reaches a session; these are misses of it, not new goals. 2. Deleted: the literal-value check for `Authorization` headers, where the value is always a credential unless it names a variable. 3. Simplified: no second redactor and no new hook; the existing rules and prefix list change. 4. Accelerated: nothing; the reviewer measured no speed problem at about 2 MB. 5. Automated last: tests pin each form.

- Redact the value of a colon form whose name ends in `SECRET`, behind the existing literal-value check.
- For an `Authorization` header skip only a value that starts with `$`, `<` or `{`. For other names allow `.` when the value has a long mixed run, so that code such as `password: config.password` stays readable.
- In the key file guard skip shell keywords (`then`, `do`, `else`, `if`, `while`, `until`, `!`), `timeout <duration>` and the options of `sudo` that take a value.
- In `ai-sdlc-plugin/plugin.json` give the Read and Grep registration a status message that is also right for shell calls, because the Codex generator keeps the first entry per script.

## Acceptance Criteria

- [x] #1 A hook test gives a random hex value as `WEBHOOK_SECRET: <value>` and as `"AI_SDLC_WEBHOOK_SECRET": "<value>"` and gets both names without the value.
- [x] #2 A hook test gives a generated token with a dot in an `Authorization: Bearer` line and in a `password:` line and gets neither value.
- [x] #3 `password: config.password`, `Authorization: Bearer $TOKEN`, a git sha list and a content hash are returned unchanged.
- [x] #4 The four command forms named in the problem are refused for `~/.ai-sdlc/signing-key.pem`; the signing command and `openssl pkey -in <key> -pubout` stay allowed.
- [x] #5 A test builds a temporary plugin layout for each `node_modules` path that an installed plugin uses and finds the redactor in it.
- [x] #6 `codex-plugin/` is generated again and its status message fits shell calls.
- [x] #7 `docs/operations/tool-output-redaction.md` lists the forms that are still not covered.
- [x] #8 No test or fixture contains a real key or token; values are generated at run time.

## Context

- Review verdicts of PR #4525 (AISDLC-1975): 7 minor findings and 2 suggestions, 2026-12-30.
- DEC-0692: the planner files a class (a) fix at once after a duplicate check. No open task covers these cases.

## Final Summary

## Summary

Closed the gaps left by AISDLC-1975: colon-form names ending in SECRET and dotted tokens are now redacted, the key file guard reads past shell keywords, timeout and sudo options, and the redactor is found in nested installed-plugin layouts. codex-plugin/ was regenerated and the docs list what is still not covered.

## Changes

- ai-sdlc-plugin/.claude-plugin/plugin.json
- ai-sdlc-plugin/plugin.json
- ai-sdlc-plugin/hooks/lib/output-redaction.js
- ai-sdlc-plugin/hooks/lib/key-file-guard.js
- ai-sdlc-plugin/hooks/redact-output.test.mjs
- ai-sdlc-plugin/hooks/enforce-key-files.test.mjs
- codex-plugin/hooks/hooks.json
- codex-plugin/hooks/lib/output-redaction.js
- codex-plugin/hooks/lib/key-file-guard.js
- docs/operations/tool-output-redaction.md

## Design decisions

The one full cli-verify run passed build, test and lint and failed only format:check, on output-redaction.js. After the Prettier fix I re-ran the repo-wide Prettier check and the hook tests (1670 passed), not the whole cli-verify. A real installed plugin (0.60.0) also nests the redactor under plugin-mcp-server, which was not searched before. An auth header with a literal placeholder word such as `Bearer token` is now redacted. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1980/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that was not mine; I left it unstaged and it is not in the PR. The task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4453 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
