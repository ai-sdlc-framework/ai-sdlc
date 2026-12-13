---
id: AISDLC-1549
title: "Executor permission prompts are answered by a hook and never wait for a human"
status: Done
priority: high
labels:
  - fix
  - hierarchy
  - plugin-hooks
dependencies: []
references:
  - ai-sdlc-plugin/hooks/permission-check.js
  - ai-sdlc-plugin/.claude-plugin/plugin.json
  - .claude/settings.json
  - pipeline-cli/src/hierarchy/tmux.ts
  - pipeline-cli/src/hierarchy/status.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Operator request 2026-12-10: when an executor has to ask for permission to run a command, development stops; prompts in executor sessions must be answered automatically.

Executors launch with `--permission-mode bypassPermissions` (`pipeline-cli/src/hierarchy/up.ts:254-289`, `spawn.ts:106`); transcripts of 1,335 executor sessions show no other mode. Claude Code still raises a few prompts in every mode: `rm`/`rmdir` on critical paths, commands flagged "Dangerous rm operation not ruled out", explicit ask rules, AskUserQuestion, and MCP tools that require interaction (code.claude.com/docs/en/permission-modes).

**Observed stall.** AISDLC-1539.7 (executor `ai-sdlc-executor-aisdlc-1539-7`, session `246d0083-ca03-4100-835f-02d8aa193561`, developer subagent `agent-ab28c432f7589f24b.jsonl` lines 50-52). One Bash call ran `cd <worktree>/pipeline-cli && sed -i ... && cat > /tmp/x.sh <<'EOF' ... EOF`, then `mkdir -p /tmp/q && cd /tmp/q && rm -rf * && ... node .../tsx ...`. It was sent at 2026-12-10T01:38:54Z, and its result returned at 17:46:06Z (16 h 7 min). The drain's only executor slot was blocked for the whole time (`drain-stall.json`: inflight 1). The prompt text is not in the transcript. The `rm -rf *` after two `cd`s matches the dangerous-rm check (inferred).

**Second stall (operator screenshot 2026-12-10, adopter repo arcana-website, task ARC-447).** The prompt was raised by the `ai-sdlc:developer` subagent and shown in the executor pane. Command: `cd <arcana>/.worktrees/arc-447 && find backlog/docs/assets; rmdir backlog/docs/assets/* backlog/docs/assets 2>&1; pnpm test 2>&1 | grep ... | head`. Claude Code's text: "Dangerous rmdir operation on 'backlog/docs/assets/*': Claude Code can't follow the directory changes in this command, so it can't tell what that would remove. Do you want to proceed? ❯ 1. Yes 2. No". This shows three things:
- The problem also hits adopters, so the fix must ship in the plugin.
- Subagent prompts surface in the executor's pane.
- The trigger is a `cd` in a compound command followed by a glob removal.

The `;` after `cd ... && find` is a real hazard. Executor panes start at the main repo root (`up.ts:479-486`), so if the `cd` failed, the `rmdir` would run in the parent checkout.

**What exists today.** The PermissionRequest hook (`permission-check.js:62-80`, matcher `Bash`, `if: Bash(gh pr merge*)`) only denies. No hook returns `allow`, and nothing answers a prompt. `paneShowsPrompt`/`paneIsIdle` (`tmux.ts:253-265`) have no callers, and a permission dialog's `❯ 1. Yes` line would read as idle. The stall reaper never acts on a non-terminal claim (DEC-0392, AISDLC-1416), so a blocked executor is never reported.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The need is that an executor never waits on a human, because no human watches an executor pane. The need is not "approve everything". The prompts that remain are Claude Code's last guard against deleting the wrong tree. So the hook answers every prompt at once: **allow** what is provably confined to the task's own space, and **deny with a rewrite hint** for everything else. A deny costs the agent one retry. A wait costs the drain hours.
2. **Delete.** `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS=1` is rejected. It would also approve critical-path removals. It also has no effect while any PermissionRequest hook is registered, so the `gh pr merge` deny would have to move first.
3. **Simplify.** Extend the existing PermissionRequest hook. Do not add a second hook. The new rules apply only when `AI_SDLC_HIERARCHY_ROLE=executor`. Planner, dispatch and interactive sessions are unchanged, and their prompts still reach the operator.
4. **Accelerate.** Every executor prompt gets a decision in under a second.
5. **Automate.** A backstop catches any prompt class the hook does not see: status and the watchdog report a pane showing a permission dialog.

**Hook rules, executor role only. The first match wins.**

- **Existing denies stay.** `gh pr merge` and anything else `permission-check.js` denies today keeps its current decision.
- **Bash `rm`/`rmdir` (including inside `&&`/`;` chains and after `cd`).** **Allow** when every removal target resolves inside the task worktree, or inside a subdirectory of the OS temp dir or the session scratchpad. A glob must expand under such a directory and never at the temp root itself. Every `cd` before the `rm` must be joined with `&&`, so a failed `cd` cannot leave the `rm` in another directory. **Deny** otherwise, including when the targets cannot be resolved. The deny message reads: "Executor prompt auto-denied: rm targets must be explicit paths inside <worktree> or a temp subdirectory, and a cd before rm must be joined with &&. Rewrite the command." Reuse an existing shell-parsing helper in `ai-sdlc-plugin/hooks/lib` if one exists.
- **Bash `rmdir` without `-p`.** **Allow** when every target resolves inside the task worktree, or inside a subdirectory of the OS temp dir or the session scratchpad, by the same `&&` rule. **Deny** otherwise. `rmdir` removes only empty directories, but a denial costs just one retry.
- **Any other permission request.** **Deny** with "Executor prompt auto-denied (no human watches executor panes): <tool> <summary>. Use a command that runs without a prompt, or report the step in the verdict notes." Log each auto-decision (allow or deny, tool, a short form of the input, worktree) to the board's audit directory, so new prompt classes become visible.
- **AskUserQuestion in an executor.** It is denied by the same rule, pointing to the verdict notes (governance: "Executor questions: no channel reaches an executor").

**Prevention (fewer prompts in the first place).** Add one rule to `ai-sdlc-plugin/hooks/lib/prompt-rules.js`, rendered into the developer and executor prompts: "Run commands from the worktree with absolute paths or `git -C`/`pnpm --dir`; never `cd` inside a compound command that removes files."

**Backstop.**

- `tmux.ts` tells a permission dialog apart from an idle input line.
- `cli-hierarchy status` prints `blocked on permission prompt` for an executor whose pane shows one.
- The watchdog reports that executor in its next report.

## Acceptance Criteria

- [x] #1 Before coding, confirm from the Claude Code docs or a local reproduction that a PermissionRequest hook fires for a dangerous-rm prompt in `bypassPermissions` mode, including a prompt raised inside a background subagent. Record the finding in the PR body. If it does not fire for either case, stop and escalate to the planner with the evidence; do not ship a workaround.
- [x] #2 With `AI_SDLC_HIERARCHY_ROLE=executor`, the 1539.7 command shape (`mkdir -p /tmp/q && cd /tmp/q && rm -rf *`) is allowed (test).
- [x] #3 These are denied, each with the rewrite message (one test each): `rm -rf *` in the worktree's parent; `cd /tmp; rm -rf *` (the `cd` is not joined with `&&`); `rm -rf /tmp/*` (temp root); `rm -rf ~`; and a target that cannot be resolved (for example `rm -rf "$X"`).
- [x] #4 `rm` of explicit paths inside the task worktree is allowed (test).
- [x] #5 Any other permission request in the executor role is denied with the generic message and logged to the board audit directory (test).
- [x] #6 With no role or a non-executor role, the hook's behaviour is unchanged, including the `gh pr merge` deny (regression tests).
- [x] #7 `cli-hierarchy status` shows `blocked on permission prompt` for a pane fixture showing a Claude Code permission dialog, and no longer counts that pane as idle (test).
- [x] #9 The ARC-447 command shape (`cd <worktree> && find X; rmdir X/* X`) is denied with the rewrite message, because the `cd` is not joined to the `rmdir` with `&&`. `rmdir <worktree>/X/a <worktree>/X` is allowed (tests).
- [x] #10 The hook ships in the plugin (`ai-sdlc-plugin/.claude-plugin/plugin.json`), so an adopter's executors get it with no repo-local settings (test or manifest check).
- [x] #11 The prevention rule is defined once in `prompt-rules.js` and appears in the rendered developer prompt (the existing prompt-rules render test is extended).
- [x] #12 The status backstop's pane fixture uses the real dialog text above ("Do you want to proceed?" / "❯ 1. Yes").
- [x] #8 `docs/operations/cli-hierarchy.md` describes the executor auto-answer rules and the backstop.

## Context

- **Knowledge store.** `cli-context query "executor permission prompt bypassPermissions hook"` and `cli-context query "permission"` returned no entries on 2026-12-10.
- **Related records.**
  - AISDLC-752: bypass for every tier.
  - AISDLC-485 and DEC-0009: an earlier execute-parallel hang on an edit prompt, caused by a missing bypass flag.
  - AISDLC-664.5: executors get no `--settings`.
  - DEC-0392 and AISDLC-1416: no reaping by heartbeat age.
- **Evidence.** The planner session's Explore report of 2026-12-10 found no other prompt-length waits in 1,335 executor sessions, judged by tool latency against timeout. It also found 3 AskUserQuestion calls in executor sessions.

## Final Summary

## Summary

Fixed the heredoc bypass in the executor rm check. `splitSegments` now sets a `hasHeredoc` flag. `analyzeRemoval` denies when a heredoc is present and either an rm was seen or the quote- and escape-stripped text contains rm or rmdir. This covers `r\m`, `r''m` and `"r"m` with a `<<E\OF` delimiter, including the case where the rm sits only inside the skipped body.

## Changes

- ai-sdlc-plugin/hooks/lib/executor-permission.js
- ai-sdlc-plugin/hooks/permission-check-executor.test.mjs

## Design decisions

Resumed round: commit only, no rebase or push. The PR already exists. I added a test for the three obfuscated forms with a `<<E\OF` delimiter, covering both a visible and a hidden-only rm. The run of the four verification commands passed before the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
