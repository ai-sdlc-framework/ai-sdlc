---
name: execute
description: Run one backlog task in Codex to a draft pull request, with one sandboxed process per agent
argument-hint: <task-id>
---

Run the backlog task `$ARGUMENTS`. The driver does every step; you only start it and report.

It must run outside the Codex sandbox: it needs the network and writes session files. Run exactly
this one command with a request for approval to run outside the sandbox, from the project root:

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/codex-execute.sh" "$ARGUMENTS"
```

- Never turn the sandbox off, change its settings or ask for a broader approval than this command.
- If the approval is refused, tell the user to run the command in a terminal.
- The run takes a long time. Wait for it, and do not start a second one.
- Do not do any step of the task yourself, also not when the run stops.

It prints one JSON instruction. For `done`, give the pull request URL and the outcome. For `stop`,
give `reason` as it is; it names the next step.

You need Codex and Claude Code, each signed in with a subscription. The reviews run in Claude Code.
