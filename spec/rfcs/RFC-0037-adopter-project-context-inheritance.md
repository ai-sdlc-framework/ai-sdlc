---
id: RFC-0037
title: Adopter Project Context Inheritance
status: Approved
lifecycle: Signed Off
author: Alexander Kline
created: 2026-05-19
updated: 2026-12-28
targetSpecVersion: v1alpha1
requires: [RFC-0010, RFC-0012, RFC-0036]
requiresDocs: []
---

# RFC-0037: Adopter Project Context Inheritance

**Status:** Signed Off, Engineering + Operator
**Lifecycle:** Signed Off
**Author:** Alexander Kline (Product owner contribution)
**Created:** 2026-05-19
**Updated:** 2026-12-28
**Target Spec Version:** v1alpha1

---

## Sign-Off

- [x] Engineering owner — Dominique Legault (2026-12-28)
- [x] Operator owner — Dominique Legault (2026-12-28)
- [ ] Product owner — Alexander Kline

## 1. Summary

Adopter projects accumulate domain-specific conventions (architectural primitives, doc taxonomies, failure-mode lexicons, investigation trails, linguistic norms) that the framework's dispatched developer + reviewer agents should inherit at task dispatch time. The framework currently has no clean mechanism for this. Adopters resort to either (a) inlining context in every ticket body (manual, doesn't scale), (b) forking the plugin (defeats the framework's value proposition), or (c) writing project-local `.claude/agents/*.md` overrides that may or may not be respected by the plugin's `Agent({subagent_type: "developer"})` lookup.

This RFC proposes a well-known adopter-context override path (e.g., `.ai-sdlc/project-context.md`) that the plugin auto-prepends to the developer and reviewer agent system prompts when dispatching `/ai-sdlc execute`. The framework defines the path + load semantics; the adopter decides the content.

## 2. Motivation

### The adopter-pain pattern (production evidence)

In production usage of `/ai-sdlc execute` on an adopter project carrying ~6 months of accumulated work, two recent P0 incidents both required ~90 minutes of root-cause investigation before reaching the relevant adopter-internal architectural specs that named the failure class explicitly. The dispatched developer agent had no path to those specs — they exist in the adopter's `memory/architecture/` directory (an adopter convention, not a framework convention), and the agent only finds them by accident if it greps for the right terms.

### Why this isn't a one-adopter problem

Every adopter project doing real work over time develops conventions specific to its domain:

- A fintech adopter accumulates consistency-model specs that transaction-touching code must respect
- A games adopter accumulates save-game compatibility rules that all serialization-touching code must respect
- A healthcare adopter accumulates PHI-handling specs that all data-touching code must respect
- A research adopter accumulates methodology constraints that all analysis-touching code must respect
- An open-source library adopter accumulates API stability rules

In each case, the dispatched developer agent is **structurally unaware** of conventions that are load-bearing for the adopter's domain. The agent doesn't know what it doesn't know.

### Why ticket-body inlining doesn't scale

Some adopters paper over the gap by inlining context in every TASK ticket body. This works for one ticket but:

- Multiplies content-management overhead by N tickets
- Drifts as conventions evolve (every ticket needs re-syncing)
- Pollutes the ticket's own scope with framework-context
- Doesn't help cross-project conventions like architectural patterns that span the codebase

The right level for adopter-project context is **the adopter project**, not the ticket. The framework should provide the load mechanism; the adopter writes once.

## 3. Goals and Non-Goals

### Goals

- Standard well-known path for adopter-project context that the plugin recognizes
- Auto-prepend to developer + reviewer agent system prompts at dispatch time
- Optional — works fine if absent (no breaking change for existing adopters)
- Format-agnostic — the framework reads, the adopter authors freeform markdown
- Length cap to prevent context bloat (~500 lines? configurable cap with warning above threshold)

### Non-Goals

- The framework prescribing WHAT adopter-context should contain
- Multi-file context aggregation (single canonical file; adopter can reference others from it)
- Replacing `.claude/agents/*.md` project-local overrides — this layer is additive
- Replacing per-ticket context — high-leverage tickets may still inline ticket-specific context

## 4. Proposed Mechanism

> **Not to be built as written (2026-12-26, DEC-0662).** The answers in section 9 replace this section: project conventions go in `CLAUDE.md` or `AGENTS.md`, which the harness already loads. Provisional until Alexander Kline reviews; the original proposal is kept below for that review.

### 4.1 Well-known path

Plugin recognizes `<repo-root>/.ai-sdlc/project-context.md`. If present, its contents are prepended to the system prompt of every plugin-dispatched agent (developer, code-reviewer, test-reviewer, security-reviewer, and any future adopter-defined reviewers per RFC-0038).

Rationale for `.ai-sdlc/` path:
- Mirrors existing `.ai-sdlc/pipeline.yaml` and `.ai-sdlc/agent-role.yaml` adopter-configuration files
- Distinguishable from `.claude/agents/` which is Claude-Code-general agent definitions
- Discoverable; co-located with other adopter governance configuration

### 4.2 Length cap + warning

Default cap: 500 lines. Above cap: log warning during pipeline initialization. Above hard cap (configurable, default 2000 lines): refuse to load and surface error.

Rationale: protects adopters from context-bloat anti-patterns. The point is to teach the agent project conventions, not to inline the entire architecture spec.

### 4.3 Composition with existing layers

Loading order at agent dispatch:
1. Framework default agent system prompt (plugin-provided)
2. Adopter `.ai-sdlc/project-context.md` (this RFC's contribution)
3. Project-local `.claude/agents/<name>.md` override (if present, Claude Code convention)
4. Task ticket body (per-dispatch context)

Layers (2) and (3) are independent — adopters can use either, both, or neither. The proposed file is for cross-cutting context that should apply to ALL agents; `.claude/agents/<name>.md` is for per-agent customization.

## 5. Schema Changes

None required. The file path is convention, not schema. A future RFC could promote this to a schema field in `pipeline.yaml`'s `spec.adopter` block if more configuration becomes necessary.

## 6. Backward Compatibility

Fully backward-compatible. Existing adopters who don't ship `.ai-sdlc/project-context.md` see no behavior change.

## 7. Composition with Other RFCs

- **RFC-0010 (parallel execution / worktree pooling)**: the context file lives in the parent repo, naturally inherited by every worktree
- **RFC-0036 (spec-kit bridge + adopter spec-authoring)**: this RFC's context file is one of the artifacts an adopter authors via the spec-kit funnel
- **RFC-0038 (adopter-defined reviewer extension point)**: adopter-context applies to adopter-defined reviewers too
- **RFC-0011 (definition-of-ready gate)**: DoR clarification questions can reference adopter-context, validating against the project's domain conventions

## 8. Alternatives Considered

### 8.1 Per-agent override via `.claude/agents/<name>.md`

Already works for cases where one agent type needs full custom prompting. Doesn't address cross-cutting context that applies to ALL plugin-dispatched agents.

### 8.2 Per-ticket inlining

Works but doesn't scale (see §2). Manual content management overhead grows linearly with tickets.

### 8.3 Framework-level "domain pack" registry

Heavier proposal — framework ships pre-curated domain packs (fintech / healthcare / games / etc.) that adopters can register. Too prescriptive at this stage. RFC-0037 stays freeform.

## 9. Open Questions

1. **Cap value**: 500 lines default reasonable, or should it be 1000? Or token-based instead of line-based?

   **Resolution (2026-12-26, planner, full rubric): no framework cap; the size warning of the harness applies (option a).** (DEC-0661)
   Evidence: `.ai-sdlc/decisions/evidence/DEC-0661.json`.
   Follows from OQ-2: with no new file there is nothing of ours to cap.
   **Counter-argument:** a warning seen only in `/status` goes unnoticed in unattended runs. It survives because this repository cut its own oversized `CLAUDE.md` with a size test and path-scoped rules, which an adopter can copy.
   **Depends on:** `CLAUDE.md` loading (exists, harness).
   **Check:** adopters run agents that load `CLAUDE.md`. Falsified by a dispatched developer or reviewer that cannot quote a rule from it.
   **Provisional:** until Alexander Kline (Product owner, RFC author) reviews.

2. **Path naming**: `.ai-sdlc/project-context.md` vs `.ai-sdlc/CONTEXT.md` vs `.ai-sdlc/adopter-context.md`. Bikeshed.

   **Resolution (2026-12-26, planner, full rubric): no new file; projects put their conventions in `CLAUDE.md` or `AGENTS.md` (option a).** (DEC-0662)
   Evidence: `.ai-sdlc/decisions/evidence/DEC-0662.json`.
   The operator chose this option in the planner session. Claude Code already loads these files into dispatched agents, which section 2 does not mention.
   **Counter-argument:** the Codex reviewer bridge builds its own prompt without `CLAUDE.md`. It survives because a new file would not enter that prompt either; the gap is fixed where the prompt is built.
   **Depends on:** loading of `CLAUDE.md` and `AGENTS.md` (exists, harness); one documentation page (undefined).
   **Check:** the adopter had not already tried `CLAUDE.md`. Falsified by Alexander naming a failure with the conventions written there.
   **Provisional:** until Alexander Kline (Product owner, RFC author) reviews.

3. **Per-agent vs cross-agent**: should the file have sections that target specific agent types (e.g., a `## For reviewers` section that ONLY reviewers see)? Or is the freeform "prepend to all" semantic correct?

   **Resolution (2026-12-26, planner, full rubric): no section routing; shared conventions in `CLAUDE.md`, reviewer guidance in `.ai-sdlc/review-policy.md`, file-bound rules in `.claude/rules/` (option a).** (DEC-0663)
   Evidence: `.ai-sdlc/decisions/evidence/DEC-0663.json`.
   Follows from OQ-2: the framework cannot route sections of text the harness loads itself.
   **Counter-argument:** developers have no role-only file, and reviewer text in `CLAUDE.md` costs every agent tokens. It survives because no one has asked, and a developer-only file stays cheap to add.
   **Depends on:** `review-policy.md` in review prompts (exists); `.claude/rules/` (exists, harness).
   **Check:** role-specific conventions are few. Falsified by an adopter whose role-only text is a large share of their `CLAUDE.md`.
   **Provisional:** until Alexander Kline (Product owner, RFC author) reviews.

4. **Inheritance from parent file**: should the file support `@include` directives for composing from multiple sources? Or is single-file simplest?

   **Resolution (2026-12-26, planner, full rubric): no framework `@include`; use `@path` imports in `CLAUDE.md` for text every agent needs, and mention a path for text read on demand (option a).** (DEC-0664)
   Evidence: `.ai-sdlc/decisions/evidence/DEC-0664.json`.
   Follows from OQ-2. The harness already resolves imports.
   **Counter-argument:** imports load everything every time, the bloat this RFC warns about. It survives because a plain path mention costs one line and the agent reads the file when relevant.
   **Depends on:** import syntax (exists, harness); the documentation page of OQ-2 (undefined).
   **Check:** dispatched subagents receive imported files as the main session does. Falsified by one dispatched agent unable to quote an imported rule.
   **Provisional:** until Alexander Kline (Product owner, RFC author) reviews.

## 10. References

- Existing plugin agent definitions: `ai-sdlc-plugin/agents/developer.md`, `code-reviewer.md`, etc.
- Existing adopter configuration: `.ai-sdlc/pipeline.yaml`, `.ai-sdlc/agent-role.yaml`
- Composing RFCs: RFC-0010, RFC-0011, RFC-0036
