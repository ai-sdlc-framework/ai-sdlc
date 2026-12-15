---
id: AISDLC-1629
title: 'feat(desktop-app): the Knowledge view browses the knowledge graph as in the approved mockup (tree, graph, entry detail)'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - knowledge
  - rfc-0066
  - rfc-0053
priority: medium
dependencies:
  - AISDLC-1615
  - AISDLC-1616
  - AISDLC-1628
references:
  - desktop-app/src/views/KnowledgeView.tsx
  - desktop-app/src/gallery/sample-api.ts
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - .ai-sdlc/knowledge/ontology.yaml
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked (2026-12-15) for the Knowledge page to show a graph of the knowledge store that you can browse, and approved the mockup on 2026-12-15. Today `KnowledgeView.tsx` prints "Graph of <id>: n nodes, m edges" and a list of related ids; there is no picture and no way to browse. The requirement stands. 2. Deleted: the text-only graph summary and the separate related-entries list (the entry detail's grouped relations replace it). 3. Simplified: one view (tree, graph, detail) drawn as inline SVG with a fixed ring layout, no graph library. 4. Accelerated: an acceptance criterion is a screenshot next to the mockup's, so a reviewer sees the gap in one look. 5. Automated: nothing new; the screenshot pair is the check.

**Reference.** Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` with `#menu=Knowledge&open=k-0412` (add `&theme=dark`, `&kempty=1` for the empty store, `&open=k-0470&kdepth=3` for a cut graph). It is git-ignored and readable by absolute path from a worktree. The view code is `viewKnowledge` and the `k*` functions in `app.js` next to it (about lines 638 to 1035; `klayout` is the ring layout, `kgraphSvg` the drawing); styles are the Knowledge section of `app.css`. Screenshots: `shots/knowledge-graph-light.png`, `shots/knowledge-graph-dark.png`, `shots/knowledge-graph-1200.png`, `shots/knowledge-empty.png`. The mockup is the reference for layout and wording; this task wins where they differ.

**Change.**

1. **Layout.** Three parts as the mockup: left, search and a tree (trunk, then type, then entries, each with a count); middle, the graph with a header ("Around <id> · <n> entries · <m> links · <k> more beyond depth <d>") and a 1-2-3 depth control (default 2); right, the entry detail. Below about 1400px wide the detail moves under the graph (wrap, no breakpoint), as `shots/knowledge-graph-1200.png`.
2. **Graph drawing.** Inline SVG at its real pixel size. Each depth is a ring around the selected entry; first-ring entries get room in proportion to what hangs below them. Edge styles: supports plain line, depends_on arrow, supersedes dashed arrow, contradicts in the failed colour. Node colour is the trunk (token colours only); inferred entries hollow, checked ones filled; a ring around the node shows confidence; superseded entries faded with the label struck through. Labels have a background outline so a crossing edge does not hide them. A legend under the graph. Clicking a node selects it; arrow keys move between neighbours, `Enter` opens, `Esc` goes back.
3. **Entry detail.** Header with id, trunk, type and authority chips; title; observed date and decay. Key-value rows: confidence (bar and number), authority, decay, source, observed, proof. A proof that names a decision, task or RFC the app can open links to that view, and that view shows a back link to Knowledge. An inferred entry shows its re-verify note; a superseded entry names the entry that replaced it. Relations grouped by type and direction ("Depends on" / "Needed by", "Supports" / "Supported by", and so on) as clickable rows.
4. **Empty store.** The tree shows the six trunks with 0, and the main area shows the mockup's text ("The knowledge store is empty" ...). No commands in the UI.
5. **Service data (planner decision, class a: additive contract change).** `knowledge.graph` returns only ids today and nothing lists entries for the tree. Add, read-only and additive in `control-contract/src/calls.ts` and `control-service/src/handlers.ts`:
   - `knowledge.graph` responses carry a summary for each node: `id`, `title` (the entry value cut to one line), `trunk`, `type`, `authority`, `confidence`, `superseded`, `supersededBy`.
   - a `knowledge.tree` call: counts by trunk and type, plus the entries of one trunk and type, offset-paged.
   - a `knowledge.get` call: one entry's detail fields (the rows in item 3, `reverify`, `proof` with its kind).
   When the graph is cut by `maxNodes`, keep the selected entry and then the nearest entries by depth (ties by id), not the first ids in sorted order, so the visible graph is the neighbourhood. These are read calls; RFC-0066's write set (DEC-0482) is unchanged.
6. **Gallery.** `sample-api.ts` gets data shaped like the mockup's (about 30 entries, all four relation types, at least one superseded and one contradicts) so the screenshots work without a live store.

Out of scope: editing, capturing or verifying entries from the app; new trunks, types or relations; seeding the store (AISDLC-1628).

**Known differences the mockup accepted** (fix if cheap, otherwise list them in the PR body): in busy graphs some edges still cross or pass under labels; the people and process trunk colours are both neutral; at 1200px tree titles are cut and the legend wraps to three lines; the tree shows a type group named like its trunk (Systems under Systems): label type groups by the ontology's type label so the two read differently.

## Acceptance Criteria

- [x] #1 Contract and handler tests: `knowledge.graph` node summaries carry the fields in Change 5; `knowledge.tree` returns counts by trunk and type and a paged entry list; `knowledge.get` returns one entry; a graph cut by `maxNodes` keeps the selected entry and the nearest entries by depth (fixture store).
- [x] #2 View tests: selecting a tree entry or a node updates the graph and the detail; the depth control changes the call's depth; a proof link opens the target view and its back link returns to the same entry; arrow keys, `Enter` and `Esc` work as in Change 2; the empty store shows the empty text and no command.
- [x] #3 The PR body shows screenshots of the app's Knowledge view at 1920x1080 light and dark, at 1200px wide, and the empty store, each next to the matching mockup screenshot, and lists every remaining difference with its reason. The gallery export (`sample-api.ts`) may stand in for live data if no desktop session is available; say so.
- [x] #4 Only token colours from `desktop-app/src/design/tokens.css` are used (the existing styling test passes).
- [x] #5 `pnpm dark-code:check` passes.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop knowledge graph view"` returned no entries on 2026-12-15 (the store is empty until AISDLC-1628 lands).
- **Operator, 2026-12-15:** asked for "a knowledge graph of the knowledge tree that you can browse graphically"; approved the Knowledge mockup ("yes, approved the knowledge mock ups").
- **Code today.** `desktop-app/src/views/KnowledgeView.tsx` (`GRAPH_DEPTH` 2, `GRAPH_MAX_NODES` 50, text summary); `control-contract/src/calls.ts` (`knowledge.query`, `knowledge.related`, `knowledge.graph` returning `nodes: string[]`); `pipeline-cli/src/knowledge/retrieval/service.ts` (graph selection returns sorted ids).
- **Records.** RFC-0053 (knowledge store), AISDLC-1539 (vocabulary and graph seams), RFC-0066 and DEC-0482 (desktop app, closed write set), AISDLC-1613 and AISDLC-1614 (same screenshot-next-to-mockup check), AISDLC-1628 (seeds the store). Depends on AISDLC-1615 (shell and rail; the screenshots include the shell) and AISDLC-1616 (both touch `control-contract/src/calls.ts`), and on AISDLC-1628 so the live store has entries to show.

## Final Summary

## Summary

The Knowledge view now has a tree, an inline-SVG ring-layout graph and an entry detail, as in the approved mockup. The service gains read-only `knowledge.tree` and `knowledge.get`. `knowledge.graph` now returns node summaries and keeps the nearest entries by depth when cut by `maxNodes`. Contract goes to 1.5.0 and is additive: `nodes` stays. The gallery serves a 31-entry mockup-shaped store.

## Changes

- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/README.md
- control-contract/src/contract.test.ts
- control-service/src/handlers.ts
- control-service/src/calls.test.ts
- control-service/src/bounds.test.ts
- control-service/src/writes.test.ts
- control-service/src/__test-helpers/requests.ts
- pipeline-cli/src/knowledge/read-seam.ts
- pipeline-cli/src/knowledge/retrieval/service.ts
- pipeline-cli/src/knowledge/index.ts
- pipeline-cli/src/knowledge/package-export.test.ts
- pipeline-cli/src/read-seam/read-seam.test.ts
- desktop-app/src/views/KnowledgeView.tsx
- desktop-app/src/views/KnowledgeGraph.tsx
- desktop-app/src/views/knowledge-layout.ts
- desktop-app/src/views/KnowledgeView.module.css
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/view-styling.test.tsx
- desktop-app/src/gallery/sample-api.ts
- desktop-app/src/gallery/sample-knowledge.ts
- desktop-app/src/gallery/sample-knowledge-data.ts
- desktop-app/src/design/tokens.css
- desktop-app/docs/screenshots/knowledge/knowledge-graph-light.png
- desktop-app/docs/screenshots/knowledge/knowledge-graph-dark.png
- desktop-app/docs/screenshots/knowledge/knowledge-graph-1200.png
- desktop-app/docs/screenshots/knowledge/knowledge-empty.png

## Design decisions

Draft PR opened; the branch was rebased onto origin/main with nothing to rebase. Screenshots are of the app run on the gallery sample data (no live desktop session) and are committed under desktop-app/docs/screenshots/knowledge/ so the PR body can link them. The mockup screenshots are git-ignored and local, so the PR body names them rather than embedding them. All remaining differences from the mockup are listed with reasons in the PR body. I added one design token, --size-viewport: 100vh, so the view fills the pane under its heading. Pre-push patch coverage was 100% and pnpm dark-code:check passes.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (rejected: canonical requires a human; agent role refused)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
