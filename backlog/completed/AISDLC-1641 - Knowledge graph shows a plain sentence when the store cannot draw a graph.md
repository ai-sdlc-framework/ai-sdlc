---
id: AISDLC-1641
title: "fix(desktop-app): the Knowledge graph shows a plain sentence, not a CLI error, when the project's store cannot draw a graph"
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - rfc-0066
priority: medium
dependencies:
  - AISDLC-1639
references:
  - desktop-app/src/views/KnowledgeView.tsx
  - desktop-app/src/views/use-view.tsx
  - pipeline-cli/src/knowledge/retrieval/service.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the operator opened the Knowledge graph on arcana-website (enterprise `remote` knowledge store) and the graph pane showed `Could not load the graph: cli-context graph is not available on the 'remote' backend: it reads the local retrieval index, which only the 'files' backend serves`. `LoadedBody` (`use-view.tsx`) prints the service's error message verbatim. The operator ruling "no CLI commands in the app UI" forbids this text. The requirement stands; it stays needed once the remote store serves graphs, because any store backend without graph support still refuses. 2. Deleted: the raw CLI message in this case. 3. Simplified: the service already throws a distinct `RetrievalBackendError`; the control service passes a recognisable reason for it (for example an error `code`), and the Knowledge view renders one plain sentence for that reason, such as "This project's knowledge store can't show a graph yet. The tree and entry detail still work." Other failures keep today's `Could not load the graph:` path. 4. Accelerated: none. 5. Automated: a view test.

Depends on AISDLC-1639 because both change `KnowledgeView.tsx` (operator rule: sibling tasks on the same component get a dependency edge).

## Acceptance Criteria

- [x] #1 When the graph call fails because the store backend does not serve graph reads, the graph pane shows a plain sentence with no CLI command name, flag, backend key or file path, and the tree and entry detail stay usable.
- [x] #2 The reason travels as a structured code from the control service to the view, not by matching message text (test on the service side and the view side).
- [x] #3 A view test asserts the rendered text for that case contains no `cli-` and no `backend`.
- [x] #4 The PR body shows the Knowledge view on a `remote`-backend fixture at 1920x1080 light and dark, next to the approved mockup's Knowledge page, and lists every remaining difference with its reason.
- [x] #5 Only token colours and sizes from `desktop-app/src/design/tokens.css`; `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "knowledge graph remote backend"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** the graph error on arcana-website; "yes file all three". Ruling: no CLI commands in the app UI.
- **Records.** RFC-0066 (desktop app), approved mockup `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Knowledge`, AISDLC-1640 (graph through the store backend), enterprise ENT-84, AISDLC-1539.8 (the refusal).

## Final Summary

## Summary

Fixed the reviewers' findings on the service-side test. The store-refusal cases now use a registered backend with no `graph` or `related`, and the negative cases use calls that really fail. No production code changed.

## Changes

- control-service/src/error-reason.test.ts

## Design decisions

Committed only; the orchestrator pushes. The branch was not behind origin/main, and `pnpm dark-code:check` also passed. The major finding is fixed: the refusal now reaches `assertIndexBackend` through a backend registered in the test. The minor finding is fixed too: the negative cases (files backend with a missing index, and an unregistered backend) assert `code: 'failed'` with no `reason`. An unregistered backend deliberately carries no reason, because the tree fails in that case as well. The uncommitted change to `.ai-sdlc/reviews/aisdlc-1641.jsonl` in the worktree is the review ledger, which I did not edit or commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
