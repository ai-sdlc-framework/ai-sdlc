/**
 * The ONE definition of the docs-only path list (AISDLC-878).
 *
 * Consumers: `scripts/is-docs-only-changeset.mjs` (workflow predicate),
 * `review-scope-core.mjs` (reviewer-set selection) and the `docs` lane of
 * `cli-merge-if-eligible`. Lives in the shipped `attestation-core` directory so
 * the published package and the repo scripts import the same module.
 *
 * Covered prefixes: spec/rfcs/, docs/, backlog/tasks/, backlog/completed/,
 * .ai-sdlc/attestations/<sha>.dsse.json, .ai-sdlc/_decisions/,
 * .ai-sdlc/reviews/<x>.jsonl, .ai-sdlc/transcript-leaves/<x>.jsonl (AISDLC-1116),
 * .ai-sdlc/decisions/evidence/<DEC-NNNN>.json (the evidence ledger a decision
 * filing PR carries with its events; AISDLC-1476),
 * Root markdown (CLAUDE.md, AGENTS.md),
 * .ai-sdlc/dispatch/briefs/ and .github/ steer agents or the
 * pipeline, so they are NOT docs (AISDLC-971); a consumer must also reject
 * `isTrustChainPath` (see `isDocsOnly` in `scripts/is-docs-only-changeset.mjs`).
 */
export const DOCS_ONLY_PATTERN =
  /^(spec\/rfcs\/|docs\/|backlog\/tasks\/|backlog\/completed\/|\.ai-sdlc\/attestations\/[^/]+\.dsse\.json$|\.ai-sdlc\/_decisions\/|\.ai-sdlc\/reviews\/[^/]+\.jsonl$|\.ai-sdlc\/transcript-leaves\/[^/]+\.jsonl$|\.ai-sdlc\/decisions\/evidence\/DEC-[0-9]{4,}\.json$)/;

/**
 * The records-only allowlist (AISDLC-867): paths that carry records (task
 * files, decision events and their evidence ledgers, RFC and spec text), not
 * executable code. Prefix match only, no globbing past the prefix; the evidence
 * ledger is anchored to one `<DEC-NNNN>.json` file (AISDLC-1476). A consumer must also reject trust-chain
 * paths (`isTrustChainPath` in `review-scope-core.mjs`), for example
 * `spec/schemas/agent-role.schema.json`. `spec/schemas/` is excluded outright:
 * those schemas are compiled into generated runtime validators by `pnpm build`.
 */
export const RECORDS_ONLY_PATTERN =
  /^(backlog\/|\.ai-sdlc\/_decisions\/|\.ai-sdlc\/decisions\/evidence\/DEC-[0-9]{4,}\.json$|spec\/(?!schemas\/))/;
