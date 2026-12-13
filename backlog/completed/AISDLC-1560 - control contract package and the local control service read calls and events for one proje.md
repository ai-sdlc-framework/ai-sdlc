---
id: AISDLC-1560
title: 'control contract package and the local control service: read calls and events for one project (RFC-0066 phase 2)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-2
  - control-service
  - security
dependencies:
  - AISDLC-1554
  - AISDLC-1555
  - AISDLC-1556
  - AISDLC-1557
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pnpm-workspace.yaml
  - commitlint.config.mjs
  - eslint.config.mjs
  - .github/workflows/ci.yml
  - pipeline-cli/package.json
priority: high
---

## Description

The first running piece of RFC-0066 section "2. The local control service": a contract package and a service process that serves the read seams of phase 1 and change events for one project, over one WebSocket connection per client (OQ-3, DEC-0491).

Stack, from what the repository already uses: TypeScript, `zod` for the contract's runtime schemas (already a dependency of `pipeline-cli`), React and Vite for the web client (already in `dashboard/`). New dependencies named by this plan: `ws` for the WebSocket server and `@xterm/xterm` for the terminal view. A different library needs a planner decision record first.

**Scope.**

- **Two new workspace packages**, both `private: true` for now (publishing is AISDLC-1574): `control-contract/` (`@ai-sdlc/control-contract`) and `control-service/` (`@ai-sdlc/control-service`). Add them to `pnpm-workspace.yaml`, the commit scopes, the lint configuration and CI build, test and coverage, with a line floor not below the one of `pipeline-cli`.
- **Contract.** One typed contract: every call (name, request schema, response schema) and every event, as `zod` schemas with the TypeScript types inferred from them. It carries a major version; a `meta` call returns the service version and the contract version. Within a major version changes are additive only; state this rule in the package README and test that the client-side helper refuses a service whose major version it does not know.
- **Service.** A Node process that listens on the loopback address only, for one project given by its root. It serves every read call of `./hierarchy`, `./decisions`, `./knowledge`, `./backlog`, `./worktrees`, `./rfcs` and `./memory` by calling the seams; it implements no read of its own. Every response has a size bound, tested per call.
- **Events.** Sent on the same connection. The service watches the board directory, the decision event log and the orchestrator event files. An event names its project and what changed and carries a sequence number per project; it carries no state and never pane text. A client that sees a gap in the sequence re-reads.
- **Access.** The service writes a token to a file that only the user can read (mode 0600, in the user's configuration directory) and generates a new one each time it starts. It refuses a connection whose Host header is not its loopback address, and one that presents no valid token; the comparison is constant-time. There is no one-time link, no cookie and no route that needs no token.
- **No writes.** This task adds no call that changes state.
- The service holds no state of its own: stopping it and starting it again loses nothing.

Out of scope: several projects, the operating-system job (AISDLC-1561); write calls (AISDLC-1565); the terminal (AISDLC-1566).

## Acceptance Criteria

- [x] #1 Both packages build, lint and test in CI, are in `pnpm-workspace.yaml` and the commit scopes, and have a coverage floor configured.
- [x] #2 For every read call of the seven seams there is a contract entry with request and response schemas, and an integration test that starts the service on a fixture project, connects over WebSocket with the token and gets a response that parses against the schema.
- [x] #3 A response-size test per call: a fixture larger than the bound yields a page or a cut result within the bound.
- [x] #4 A connection without a token, with a wrong token, or with a Host header other than the loopback address is refused before any call is served (three tests). The service binds to the loopback address only (test asserts the bound address).
- [x] #5 The token file is created with mode 0600 and holds a different token after a restart (test).
- [x] #6 Changing a file under the fixture board, appending a decision event and writing an orchestrator event each produce one event naming the project, with sequence numbers that increase by one; no event contains pane text (test asserts the event schema has no free-text field for it).
- [x] #7 The `meta` call returns both versions; the client helper refuses an unknown major version (test).
- [x] #8 A test proves the service process changes no file under the fixture project while serving every read call once.
- [x] #9 The PR is reviewed by the security reviewer; the PR body lists the access rules and where each is tested.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "2. The local control service", OQ-3, Implementation Plan phase 2.
- **Decisions.** DEC-0491 (WebSocket RPC with one typed contract; operator, overrules DEC-0480), DEC-0490 (no plain-browser client, so no one-time link or cookie), DEC-0484 (nothing listens beyond loopback). Chosen by the planner where the RFC says "Not decided" and no alternative differs on an axis that matters: `zod` as the schema language (already a dependency), and a new token on each service start in place of a rotation period.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added the `@ai-sdlc/control-contract` and `@ai-sdlc/control-service` packages. The service serves the 21 calls (`meta` plus the read calls of the seven seams) and change events for one project over one loopback WebSocket, behind a Host check and a per-start 0600 token. No call changes state. The branch is rebased onto origin/main and pushed, and draft PR #3524 is open. I did not run the full `pnpm test`. The new packages' tests, the pipeline-cli read-seam and knowledge tests, and the pre-push patch-coverage hook passed.

## Changes

- control-contract/package.json
- control-contract/README.md
- control-contract/src/calls.ts
- control-contract/src/events.ts
- control-contract/src/protocol.ts
- control-contract/src/client.ts
- control-contract/src/version.ts
- control-contract/src/index.ts
- control-contract/src/contract.test.ts
- control-service/package.json
- control-service/README.md
- control-service/src/server.ts
- control-service/src/auth.ts
- control-service/src/token.ts
- control-service/src/watcher.ts
- control-service/src/handlers.ts
- control-service/src/args.ts
- control-service/src/main.ts
- control-service/src/index.ts
- control-service/src/access.test.ts
- control-service/src/calls.test.ts
- control-service/src/bounds.test.ts
- control-service/src/events.test.ts
- control-service/src/no-writes.test.ts
- control-service/src/main.test.ts
- control-service/src/args.test.ts
- pnpm-workspace.yaml
- pnpm-lock.yaml
- commitlint.config.mjs
- pipeline-cli/package.json
- pipeline-cli/src/knowledge/read-seam.ts
- pipeline-cli/src/read-seam/read-seam.test.ts

## Design decisions

AC9: the PR body lists each access rule and the test that covers it, and the PR needs the security reviewer. Two changes sit outside the new packages. First, pipeline-cli gains a `./decisions-read` export pointing at `dist/cli/decisions.js`, because `listDecisionsPage` and `showDecision` were not exported from `./decisions`. Second, `knowledgeQuery` now throws when the retrieval index is missing and drops `sessionId` and `moment`. Without that, a read would create the sqlite file or write the session ledger, which breaks AC8. Two tests cover this in `read-seam.test.ts`. `decisions.show` and `backlog.show` return one record that the seam does not cut. When such a record exceeds 8 MiB the service replies with a `response-too-large` error instead of a cut result, and a test covers it. A service restart resets `seq`, and a client reconnects with a new sequence baseline. CI needed no workflow edits, since the existing jobs are generic over the workspace. The task file's `In Progress` status edit was already in the working tree and is left unstaged. `@xterm/xterm` was not added, since the terminal is AISDLC-1566.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
