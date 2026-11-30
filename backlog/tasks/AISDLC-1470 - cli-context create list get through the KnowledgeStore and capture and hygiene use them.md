---
id: AISDLC-1470
title: "cli-context create, list and get go through the KnowledgeStore; context-capture and context-hygiene use them"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - plugin
  - feature
dependencies: []
references:
  - pipeline-cli/src/cli/context.ts
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - ai-sdlc-plugin/commands/context-capture.md
  - ai-sdlc-plugin/commands/context-hygiene.md
  - docs/operations/knowledge-store.md
  - spec/rfcs/RFC-0053-just-in-time-context-engine.md
---

## Description

Requested by the ai-sdlc-enterprise planner (enterprise request R1, enterprise DEC-0025 operator-answered 2026-11-28; enterprise RFC-0002 lists it as open-source work not yet filed upstream). Enterprise rules the CLI is the main way coding agents enter data (enterprise DEC-0016, CLI over MCP).

Problem, confirmed on main: on a non-files knowledge backend, `context-capture` writes entry files with the Write tool (`ai-sdlc-plugin/commands/context-capture.md` step 3, `allowed-tools: Bash, Read, Write`), which the backend never sees, and supersedes by editing two entry files by hand (rule 5) although `cli-context supersede` exists. `context-hygiene` step 1 loads "all entries from both knowledge roots" off disk, which is stale on a remote backend. `cli-context` (`pipeline-cli/src/cli/context.ts`) has no command that creates a full entry, lists entries with filters, or reads one entry: `capture` only makes a protected data-room entry, `export` lists tracked entries only with no filters, `query` is a text search over the retrieval index.

The KnowledgeStore interface (`pipeline-cli/src/knowledge/knowledge-store.ts` ~156) already has `create(entry, {scope, path?, principal}): Promise<WriteResult>`, `list(scope | {scope, trunk})` and `get(id)`. It has no `query` method, so filtering is done in the CLI over `list()`.

Authority: DEC-0443 (write contract) and DEC-0444 (sync trigger) set the store interface this builds on; neither covers this CLI surface. This task adds commands over existing interface methods and changes no write rule.

**Five-step review (requirements first).**
1. Question: the requirement is "agents read and write knowledge only through the configured store, so any backend sees every write and serves every read". The Write tool and direct root reads break it on every non-files backend.
2. Delete: the Write tool from `context-capture`'s allowed tools; the grep-the-root fallback and the hand-edit supersede in capture; the read-both-roots step in hygiene.
3. Simplify: three thin subcommands over the existing store methods, sharing the rules path the other store-backed commands use (`reportWrite`, the backend-load middleware ~176-184). No new store method.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 `cli-context create` reads one entry as JSON on stdin, writes it through `store.create` (same rules path and principal handling as the other store-backed write commands), and prints the WriteResult as JSON (`id, path, created, status, reason?, version?`); exit code non-zero on `rejected` or `conflict`. Vitest covers applied, rejected (invalid entry) and malformed JSON.
- [ ] #2 `cli-context list --json` prints entries from `store.list`, with filters `--trunk`, `--type`, `--status`, `--authority`, `--scope` (tracked, protected, all) applied in the CLI. The store is opened with the protected root as well (today `knowledgeCtx` ~105-118 sets only the tracked root), so `--scope protected|all` returns protected entries. Vitest covers each filter.
- [ ] #3 `cli-context get <id> --json` prints one entry via `store.get`; unknown id exits non-zero with a clear message. Vitest covers found and not found.
- [ ] #4 All three work against a registered non-files backend: a test registers a fake backend through `registerKnowledgeBackend` and shows create, list and get reach it and never touch the knowledge roots on disk.
- [ ] #5 `context-capture.md` creates entries with `cli-context create`, searches with `cli-context list`/`query` (no grep of the root), routes corrections through `cli-context supersede`, and drops `Write` from `allowed-tools`. `context-hygiene.md` loads entries with `cli-context list --json --scope all` instead of reading both roots.
- [ ] #6 `docs/operations/knowledge-store.md` documents the three subcommands.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass; `pnpm dark-code:check` clean.
