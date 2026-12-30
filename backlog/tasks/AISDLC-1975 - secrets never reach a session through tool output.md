---
id: AISDLC-1975
title: 'fix(plugin): secrets never reach a session through tool output'
status: In Progress
assignee: []
created_date: '2026-12-30'
labels:
  - security
  - hooks
priority: high
dependencies: []
references:
  - reference/src/security/secret-redact.ts
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
  - ai-sdlc-plugin/hooks/hooks.json
dispatchable: true
---

## Description

**Problem.** Agent commands print secrets into the session. Tool output goes to the model provider and into the session transcript, so each case forces a key replacement. It happened twice in two days, both times in the planner session and both times by accident:

- 2026-12-29: a lookup of the test queue printed files from `~/.ai-sdlc`, including two private signing keys.
- 2026-12-30: `env | grep '^AI_SDLC_'` printed the value of `AI_SDLC_WEBHOOK_SECRET`.

Nothing checks tool output today. `redactSecrets` in `reference/src/security/secret-redact.ts` already knows private key blocks and secret assignments, but no hook uses it on tool output.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: agents need to know that a key or variable exists, never its value. 2. Deleted: nothing found to delete; no new pattern list is added. 3. Simplified: one existing redactor for output, and one short list of key files for commands. 4. Accelerated: output with no match returns at once. 5. Automated last: the hooks replace the instruction to be careful.

- **Output (main control).** A PostToolUse hook on Bash and Read runs the tool output through `redactSecrets` and, when something matched, returns the redacted value in `updatedToolOutput`, in the output shape of that tool. A replacement of the wrong shape can be ignored by the harness, so the shape is part of the test.
- **Commands (second layer).** The PreToolUse guard refuses a Read of, or a Bash command that reads, `~/.ai-sdlc/*.pem`, and names the safe form (`openssl pkey -in <file> -pubout`, or `ls -l`). Passing the path to a signing tool stays allowed.
- Find out whether the original output still reaches the transcript file when `updatedToolOutput` is used. The Claude Code hooks reference does not say. Write the observed result and the Claude Code version in the docs; do not claim the transcript is clean without that observation.
- A failure of the output hook never prints the secret in its own message.

## Acceptance Criteria

- [ ] #1 A hook test gives Bash output with a generated PEM private key block and gets output without the key body, in the Bash output shape.
- [ ] #2 The same test passes for Read output.
- [ ] #3 A hook test gives the output of `env` with `AI_SDLC_WEBHOOK_SECRET` set to a random hex value and gets the name without the value.
- [ ] #4 Output without a secret is returned unchanged, with a test that includes a git sha list, a public key and a content hash.
- [ ] #5 `cat ~/.ai-sdlc/signing-key.pem` and a wildcard read of `~/.ai-sdlc/*` are refused with the safe form in the message; `openssl pkey -in ~/.ai-sdlc/signing-key.pem -pubout` and a signing command that takes the path are allowed.
- [ ] #6 The docs state the observed transcript behaviour with the Claude Code version it was observed on.
- [ ] #7 No test or fixture contains a real key; keys are generated at run time.

## Context

- Claude Code hooks reference, PostToolUse decision control (`updatedToolOutput`): https://code.claude.com/docs/en/hooks
- AISDLC-127 and AISDLC-630.2 to AISDLC-630.4 built the redactor for issue comments and records. AISDLC-1705 gives the webhook secret a rotate command.
