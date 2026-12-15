# The control service and the desktop app

RFC-0066 gives ai-sdlc a graphical control pane without adding a second place where its state lives. This page is the idea; the steps are in [`../operations/control-service-runbook.md`](../operations/control-service-runbook.md).

## The idea

ai-sdlc already keeps everything in files and in the CLI: the dispatch board, the decision log, the backlog, the roster. A person who wants to see what waits for them, answer a decision or look at a session has had to use commands. The control service and the desktop app put one window over the same thing.

- **One service per machine.** A small local program, installed as an operating-system job by an explicit command (`cli-hierarchy service install`). It serves every project you register, on the loopback address only, behind a token only your account can read.
- **Thin clients over one contract.** The service speaks one typed contract (`@ai-sdlc/control-contract`) over WebSocket. The desktop app, a Tauri shell around a web client, is the first client. A client that knows an older or newer major version of the contract refuses to talk and says which side to update.
- **No new place where state lives.** The service has no database, no tick and no memory of its own. A read is a read of the project's files; a write runs the same function the CLI runs and records who made it. Stop the service and nothing is lost.
- **What stays with the CLI.** The CLI remains the full interface and the only one the pipeline itself uses. The service offers a closed set of writes (answer a decision, start, stop, restart, hold and resume the hierarchy, add a project, open a session in a terminal) and nothing else: no merging, no closing, no settings edits. Sessions of the pipeline are kept from the service's token by a hook rule.

## What is enterprise

The relay that would reach the service from outside the machine, and the mobile app that would use it, are not part of this open-source work. By the operator's boundary rule, anything that is team collaboration or a paid server-side resource is enterprise; a pane on your own machine over your own files is not. The open-source service provides nothing a relay would need and does no remote access.
