/**
 * Resolver registry — RFC-0011 §13 Q2 pluggable design.
 *
 * `extractReferences()` walks a markdown body and emits a tagged list
 * of references; `resolveReference()` dispatches each tagged reference
 * to the registered resolver that handles its shape.
 *
 * Registry order matters: resolvers earlier in the list win the
 * `supports()` check. We keep github-issue first because `#NN` would
 * otherwise be mistaken for a bare path by some heuristics.
 */

import { fileExistenceResolver } from './file-existence.js';
import { githubIssueResolver } from './github-issue.js';
import { urlHeadResolver } from './url-head.js';
import type { Reference, ResolveResult, Resolver, ResolverOpts } from '../types.js';

export { fileExistenceResolver } from './file-existence.js';
export { githubIssueResolver } from './github-issue.js';
export { urlHeadResolver } from './url-head.js';

/**
 * Default resolver registry — the 3 resolvers RFC-0011 Phase 2a ships
 * with. Future shims (Linear, Forge, Slack) plug in at this list.
 */
export const DEFAULT_RESOLVERS: Resolver[] = [
  githubIssueResolver,
  fileExistenceResolver,
  urlHeadResolver,
];

/**
 * Dispatch a reference to the first resolver in the registry that
 * supports it. Returns `{resolved: false, reason: 'no resolver registered'}`
 * when no resolver matches — the rubric treats unresolvable references
 * as gate-3 failures.
 */
export async function resolveReference(
  ref: Reference,
  opts: ResolverOpts,
  resolvers: Resolver[] = DEFAULT_RESOLVERS,
): Promise<ResolveResult> {
  for (const r of resolvers) {
    if (r.supports(ref, opts)) {
      try {
        return await r.resolve(ref, opts);
      } catch (err) {
        return {
          ref,
          resolved: false,
          reason: `${r.name} resolver threw: ${(err as Error).message}`,
        };
      }
    }
  }
  return { ref, resolved: false, reason: 'no resolver registered for reference shape' };
}

/**
 * Markdown link / bare reference extractor used by Gate 3.
 *
 * Recognises:
 *   - `[label](https://...)` markdown links (URL kind)
 *   - bare `https://...` URLs in text (URL kind, github-issue takes precedence
 *     for github.com/.../issues/ + /pull/ paths)
 *   - GitHub issue refs — INTENTIONAL citations only:
 *       - `closes #42`, `fixes #42`, `resolves #42` (GitHub auto-close verbs)
 *       - `gh#42` (explicit prefix)
 *       - `owner/repo#42` (qualified form)
 *     Bare `#42` in narrative prose is NOT extracted (narrowed 2026-05-23).
 *   - RFC IDs `RFC-NNNN`
 *   - (AISDLC backlog IDs in prose are NOT extracted; see AISDLC-898)
 *
 * Returns a stable, deduped list of tagged references.
 *
 * **Body-prose backtick-quoted file paths are intentionally NOT extracted.**
 * The original behavior (extracting `pkg/path/file.ts` shapes from prose) was
 * too aggressive — it caught hypothetical examples in AC bodies (e.g. "a
 * changed file at `pkg/bin/cli-foo.mjs`") and dumbed down task wording to
 * satisfy the parser. File references belong in frontmatter `references:`
 * (validated as explicit file-existence refs) or in markdown links
 * `[label](path/to/file.ts)` if the author wants link-style validation.
 * This narrowing keeps the gate honest about INTENTIONAL references without
 * flagging narrative prose. Operator-acknowledged 2026-05-23.
 */
export function extractReferences(body: string): Reference[] {
  const seen = new Set<string>();
  const out: Reference[] = [];

  // Bound the input before regex scanning. Task/issue bodies are attacker-
  // controlled (external contributors); capping at 100 KB neutralises the
  // polynomial worst case of the link/URL scanners (CodeQL js/polynomial-redos)
  // while staying far above any legitimate task body. References past 100 KB
  // are not extracted — an acceptable trade for DoS-safety on the gate path.
  const MAX_REF_SCAN = 100_000;
  const text = body.length > MAX_REF_SCAN ? body.slice(0, MAX_REF_SCAN) : body;

  function add(raw: string, kind: Reference['kind']): void {
    const key = `${kind}:${raw}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ raw, kind });
  }

  // 1. Markdown links: [label](url) — capture the URL only.
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const url = m[1];
    if (/^https?:\/\//i.test(url)) {
      add(url, classifyUrl(url));
    } else {
      // Relative link inside markdown — treat as repo file path.
      add(url, 'file-existence');
    }
  }

  // 2. Bare URLs not already captured — `(?<!\()` to skip the markdown-link case.
  for (const m of text.matchAll(/(?<![(\w./])(https?:\/\/\S+)/g)) {
    const url = m[1].replace(/[)),.;:"'`]+$/g, '');
    add(url, classifyUrl(url));
  }

  // 3. GitHub issue refs — only intentional citations:
  //    - `closes #42`, `fixes #42`, `resolves #42` (GitHub auto-close verbs)
  //    - `gh#42` (explicit prefix)
  //    - `owner/repo#42` (qualified form)
  //    Bare `#42` in narrative prose is NOT extracted post-2026-05-23 narrowing
  //    — citations like "see PR #524 for context" are narrative, not references
  //    the gate needs to validate. Authors who want #N validated should use
  //    the closes/fixes/resolves verb or wrap with `gh#42`.
  for (const m of text.matchAll(/\b(?:closes|fixes|resolves)\s+(#\d+)\b/gi)) {
    add(m[1], 'github-issue');
  }
  for (const m of text.matchAll(/(?<![\w/])(gh#\d+)\b/gi)) {
    add(m[1], 'github-issue');
  }
  for (const m of text.matchAll(/\b([\w.-]+\/[\w.-]+#\d+)\b/g)) {
    add(m[1], 'github-issue');
  }

  // 4. RFC IDs.
  for (const m of text.matchAll(/\b(RFC-\d{4})\b/g)) {
    add(m[1], 'file-existence');
  }

  // 5. AISDLC IDs in body prose are NOT extracted (AISDLC-898): a task id in
  //    prose is narrative. Task ids are validated only where declared, via
  //    frontmatter `references:` (Gate 3) and `dependencies:` (Gate 7).

  // (Rule #6 — backtick-quoted body paths — was removed 2026-05-23 per the
  // header comment. Frontmatter `references:` and markdown links remain the
  // canonical ways to declare intentional file references.)

  return out;
}

export function classifyUrl(url: string): Reference['kind'] {
  if (/^https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(issues|pull)\/\d+/i.test(url)) {
    return 'github-issue';
  }
  return 'url';
}
