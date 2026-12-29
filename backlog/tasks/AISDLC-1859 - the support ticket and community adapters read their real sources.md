---
id: AISDLC-1859
title: 'feat(orchestrator): the support ticket and community adapters read their real sources'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - rfc-0030
  - signal-ingestion
  - orchestrator
  - adapter
priority: low
dependencies:
  - AISDLC-1858
references:
  - spec/rfcs/RFC-0030-signal-ingestion-pipeline.md
  - orchestrator/src/signal-ingestion/adapters/support-ticket.ts
  - orchestrator/src/signal-ingestion/adapters/community-thread.ts
  - orchestrator/src/signal-ingestion/registry.ts
  - docs/operations/signal-ingestion.md
assumes:
  - RFC-0030
---

## Description

**Problem.** The support-ticket and community-thread adapters return only the signals passed to their constructor. With a valid token they read nothing from Zendesk, Discord or Slack.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC-0030 section 5 marks both as shipping in v1. It stands. 2. Deleted: OAuth, write-back and the in-app feedback adapter, for which the RFC names no API. 3. Simplified: read-only fetch of new items since a date. 4. Accelerated: recorded responses for tests, no live account needed. 5. Automated last.

- Fetch with an injected HTTP client. Take endpoints, paging and rate limits from each vendor's documentation and cite them in the PR body.
- Credentials from the env vars in section 5 only; missing gives `adapter-credential-not-configured`, 401 or 403 gives `adapter-credential-rejected`. A token never appears in output or stored files.
- Store only the `RawSignal` fields; set `region` where the source gives one. Deduplicate by `sourceId`.
- The signals runner enables an adapter only when listed in the config.

## Acceptance Criteria

- [ ] #1 Recorded responses map to `RawSignal` for Zendesk, Discord and Slack, across two pages.
- [ ] #2 A second run adds no duplicate.
- [ ] #3 Missing and rejected credentials give their two different decisions, and the run continues.
- [ ] #4 No token appears in any output or persisted file (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28.
- **Data.** Source text can hold personal data; RFC-0030 section 4 leaves privacy clearing to the source. Nothing is fetched unless the adopter enables it.
