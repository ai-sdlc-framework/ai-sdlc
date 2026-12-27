#!/usr/bin/env node
/**
 * check-rfc-docs.mjs — fail if any sign-off-locked RFC declares a
 * `requiresDocs` surface that no doc file references.
 *
 * Convention defined in AISDLC-69.2 (`spec/rfcs/README.md` + `spec/schemas/rfc.schema.json`).
 * This script enforces it.
 *
 * Algorithm:
 *   1. Walk `spec/rfcs/RFC-*.md` (skipping `RFC-0001-template.md`).
 *   2. Parse YAML frontmatter for each.
 *   3. Skip RFCs that haven't been signed off yet (`Draft`, `Under Review`,
 *      `Rejected`, `Withdrawn`). The operator process documented in
 *      `spec/rfcs/README.md` says docs MUST be in place before requesting
 *      `Approved` status, so we enforce on `Approved`, `Implemented`, and
 *      `Final` (the terminal pre-Implemented status used by sign-off-gated
 *      RFCs like RFC-0006 and RFC-0008).
 *   4. For each surface in `requiresDocs`, verify at least one .md file
 *      under the corresponding `docs/<subdir>/` references the RFC by its
 *      `id` (literal text match, e.g. `RFC-0006`).
 *   5. If `deferredDocs: true`, skip the surface checks but log a warning
 *      that grows louder as the deadline approaches. Hard deadline
 *      enforcement is intentionally deferred (see RFC schema description).
 *   6. Exit 0 on clean, 1 on any drift. Print a structured stderr report
 *      so the CI logs explain exactly which RFC + surface failed.
 *
 * Why a hand-rolled YAML parser: the workspace already avoids adding a
 * top-level YAML dep (see `scripts/verify-attestation.mjs`'s rationale).
 * The RFC frontmatter only needs scalar + simple-list extraction, so the
 * parser here is small and exported for direct unit testing.
 *
 * Usage:
 *   node scripts/check-rfc-docs.mjs                       # default paths
 *   node scripts/check-rfc-docs.mjs --rfcs-dir <path>     # override
 *   node scripts/check-rfc-docs.mjs --docs-dir <path>     # override
 */

import { readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, basename, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  checkAllTransitions,
  reportTransitionsAndExit,
  extractLifecycle,
  extractRuntimeEvidence,
  describeEvidenceEntryProblem,
  RUNTIME_EVIDENCE_STATUSES,
} from './check-rfc-lifecycle-transitions.mjs';
import {
  DECISION_EVIDENCE_DIR,
  checkEvidenceLedger,
  formatEvidenceRefusal,
  parseEvidenceLedger,
} from '../pipeline-cli/attestation-core/evidence-ledger-core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const DEFAULT_RFCS_DIR = resolve(REPO_ROOT, 'spec', 'rfcs');
const DEFAULT_DOCS_DIR = resolve(REPO_ROOT, 'docs');

/**
 * Maps each `requiresDocs` enum value to the docs/ subdirectory the
 * referencing file must live under. Mirrors `spec/schemas/rfc.schema.json`.
 */
export const SURFACE_TO_SUBDIR = {
  tutorial: 'tutorials',
  'operator-runbook': 'operations',
  'api-reference': 'api-reference',
  'getting-started': 'getting-started',
  example: 'examples',
  concept: 'concepts',
};

/**
 * Surfaces whose folder the website publishes (AISDLC-1316). `operator-runbook`
 * (docs/operations/) and `example` (docs/examples/) are not published.
 */
export const PUBLISHED_SURFACES = new Set([
  'tutorial',
  'api-reference',
  'getting-started',
  'concept',
]);

export const PUBLISHED_DOCS_BASELINE_PATH = 'scripts/rfc-published-docs-baseline.json';

/**
 * Statuses that REQUIRE doc surfaces to be in place. Per
 * `spec/rfcs/README.md` operator process: docs must exist before
 * requesting `Approved`. `Final` is the sign-off-locked terminal status
 * for RFCs whose reference implementations are still landing — it sits
 * after `Approved` in the lifecycle, so it's enforced too.
 */
export const ENFORCED_STATUSES = new Set(['Approved', 'Implemented', 'Final']);

/**
 * RFCs already published as `status: Draft` with `lifecycle: Implemented`
 * (AISDLC-856). Grandfathered; remove an id once its status is corrected.
 */
export const DRAFT_IMPLEMENTED_KNOWN = new Set([]);

/**
 * The template file is always skipped — it has placeholder values
 * (`id: RFC-NNNN`, `created: YYYY-MM-DD`) that fail validation by design.
 */
export const TEMPLATE_FILENAME = 'RFC-0001-template.md';

/**
 * Parse the leading `--- ... ---` YAML frontmatter block.
 *
 * Recognised value shapes:
 *   - scalar:           `key: value` or `key: 'quoted'` or `key: "quoted"`
 *   - boolean:          `key: true` / `key: false` (parsed as JS boolean)
 *   - inline list:      `key: []` (parsed as empty array)
 *   - block list:       `key:\n  - item1\n  - item2\n` (parsed as array)
 *
 * Returns `{ frontmatter, body }`. Throws `Error` with a clear message if
 * the document opens with `---` but the closing fence is missing — the
 * frontmatter is malformed and we want CI to surface that loudly rather
 * than silently treating the whole file as body.
 */
export function parseFrontmatter(source) {
  // Normalise line endings so the rest of the parser only sees \n.
  const normalised = source.replace(/\r\n/g, '\n');
  if (!normalised.startsWith('---\n')) {
    return { frontmatter: {}, body: normalised };
  }
  // Match either `\n---\n` (closing fence followed by body) or `\n---` at EOF.
  let fenceEnd = normalised.indexOf('\n---\n', 4);
  let bodyStart;
  if (fenceEnd !== -1) {
    bodyStart = fenceEnd + 5;
  } else if (normalised.endsWith('\n---')) {
    fenceEnd = normalised.length - 4;
    bodyStart = normalised.length;
  } else {
    throw new Error(
      'malformed frontmatter: opening `---` fence with no matching closing `---` fence',
    );
  }
  const block = normalised.slice(4, fenceEnd);
  const body = normalised.slice(bodyStart);
  const fm = {};
  const lines = block.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      i++;
      continue;
    }
    // Top-level key — must be at column 0.
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
    if (!m) {
      i++;
      continue;
    }
    const key = m[1];
    const rawValue = m[2];
    // Block-list form: `key:` with no value, followed by `  - item` lines.
    if (rawValue === '') {
      const items = [];
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        if (next.trim() === '' || next.trimStart().startsWith('#')) {
          j++;
          continue;
        }
        const itemMatch = next.match(/^\s+-\s+(.*)$/);
        if (!itemMatch) break;
        items.push(stripQuotes(itemMatch[1].trim()));
        j++;
      }
      // If we collected zero items AND the next non-comment line is also a
      // top-level key, it's a "key: " with no body — record as empty string
      // for downstream "missing required field" errors to handle.
      fm[key] = items.length > 0 ? items : '';
      i = j;
      continue;
    }
    // Inline empty list.
    if (rawValue === '[]') {
      fm[key] = [];
      i++;
      continue;
    }
    // Boolean.
    if (rawValue === 'true' || rawValue === 'false') {
      fm[key] = rawValue === 'true';
      i++;
      continue;
    }
    fm[key] = stripQuotes(rawValue.trim());
    i++;
  }
  return { frontmatter: fm, body };
}

function stripQuotes(s) {
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return s.slice(1, -1);
    }
  }
  return s;
}

/**
 * List the absolute paths of every `RFC-*.md` file under the given dir,
 * EXCLUDING the template. Sorted for deterministic CI output.
 */
export function listRfcFiles(rfcsDir) {
  if (!existsSync(rfcsDir)) {
    throw new Error(`RFC directory not found: ${rfcsDir}`);
  }
  return readdirSync(rfcsDir)
    .filter((name) => name.startsWith('RFC-') && name.endsWith('.md'))
    .filter((name) => name !== TEMPLATE_FILENAME)
    .sort()
    .map((name) => join(rfcsDir, name));
}

/**
 * Recursively collect every `.md` file under `dir`. Returns absolute paths.
 * Returns `[]` if the directory does not exist (a missing surface dir is a
 * separate concern from "doc not found" — the surface check below treats
 * "no docs at all under that subdir" as a missing reference).
 */
export function listMarkdownFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      out.push(full);
    }
  }
  return out.sort();
}

/**
 * Return `true` if at least one `.md` file under `surfaceDir` contains
 * the literal RFC id (e.g. `RFC-0006`). The match is bare-text — we don't
 * try to be clever about word boundaries because RFC ids are sufficiently
 * specific that false positives don't matter (and word-boundary regexes
 * treat `RFC-0006` differently across engines because of the `-`).
 */
export function findReferences(surfaceDir, rfcId) {
  for (const file of listMarkdownFiles(surfaceDir)) {
    const text = readFileSync(file, 'utf-8');
    if (text.includes(rfcId)) return true;
  }
  return false;
}

/**
 * Return the subset of `coverageTerms` that appears in NO documentation file
 * citing `rfcId`.
 *
 * `findReferences` above answers "is this RFC cited anywhere in the right
 * docs/ subdirectory" — a CITATION check. That is what allowed RFC-0006's
 * Addendum A (~800 spec lines, five implemented modules) to ship undocumented:
 * the three doc surfaces were written once, satisfied the citation check
 * permanently, and no later spec growth could ever demand new prose.
 *
 * `docsCoverage` closes that hole for RFCs that declare it. Each declared term
 * must appear (case-insensitively) in at least one `.md` under docs/ that also
 * cites the RFC id — so coverage is credited only to documentation that is
 * actually about this RFC.
 *
 * Absent or empty `docsCoverage` preserves the prior behaviour exactly, so
 * this is additive for every RFC that has not opted in.
 */
export function findCoverageGaps(docsDir, rfcId, coverageTerms) {
  if (!Array.isArray(coverageTerms) || coverageTerms.length === 0) return [];
  const citingDocs = [];
  for (const file of listMarkdownFiles(docsDir)) {
    const text = readFileSync(file, 'utf-8');
    if (text.includes(rfcId)) citingDocs.push(text.toLowerCase());
  }
  const missing = [];
  for (const term of coverageTerms) {
    const needle = String(term).toLowerCase();
    if (!citingDocs.some((text) => text.includes(needle))) missing.push(term);
  }
  return missing;
}

/**
 * Validate one parsed RFC and return a list of `{ rfc, surface, reason }`
 * failures. Empty list = clean. Also returns warnings for `deferredDocs`
 * (so the caller can surface them in stdout without failing CI).
 *
 * Pure function — caller injects the docs lookup so tests don't need to
 * spin up real fs trees.
 */
export function validateRfc(frontmatter, { docsDir, today = new Date() }) {
  const failures = [];
  const warnings = [];

  const id = frontmatter.id;
  if (typeof id !== 'string' || !/^RFC-\d{4}$/.test(id)) {
    failures.push({
      rfc: id ?? '<unknown>',
      surface: null,
      reason: `invalid or missing 'id' (got ${JSON.stringify(id)})`,
    });
    return { failures, warnings };
  }

  const status = frontmatter.status;
  if (typeof status !== 'string' || !KNOWN_STATUSES.has(status)) {
    failures.push({
      rfc: id,
      surface: null,
      reason: `invalid or missing 'status' (got ${JSON.stringify(status)}; expected one of ${[...KNOWN_STATUSES].join(', ')})`,
    });
    return { failures, warnings };
  }

  // AISDLC-856: the public registry shows status beside lifecycle, so a Draft
  // status on an Implemented lifecycle reads as a contradiction. The known set
  // is grandfathered; it only shrinks as those RFCs get their status corrected.
  if (
    status === 'Draft' &&
    frontmatter.lifecycle === 'Implemented' &&
    !DRAFT_IMPLEMENTED_KNOWN.has(id)
  ) {
    failures.push({
      rfc: id,
      surface: null,
      reason: `status 'Draft' contradicts lifecycle 'Implemented' — set status to match the sign-off position (the registry shows both)`,
    });
  }

  if (!ENFORCED_STATUSES.has(status)) {
    // Pre-sign-off statuses are intentionally not enforced — see operator
    // process in `spec/rfcs/README.md`. Caller can still log this if it wants
    // a verbose-mode output, but it's not a failure or warning.
    return { failures, warnings, skipped: { reason: `status='${status}' (pre-sign-off)` } };
  }

  const requiresDocs = frontmatter.requiresDocs;
  if (!Array.isArray(requiresDocs)) {
    failures.push({
      rfc: id,
      surface: null,
      reason: `invalid or missing 'requiresDocs' (got ${JSON.stringify(requiresDocs)}; expected an array, possibly empty)`,
    });
    return { failures, warnings };
  }

  // ── docsCoverage: citation check → coverage check (opt-in per RFC) ──
  //
  // AISDLC-550 security review: this MUST be evaluated before the
  // `requiresDocs.length === 0` and `deferredDocs` early returns below.
  // Placed after them, an RFC could silently drop a declared coverage list
  // by emptying `requiresDocs` — turning an explicit documentation promise
  // into a no-op with no failure. `deferredDocs` still skips coverage (docs
  // are deliberately not written yet), but says so in its warning.
  const docsCoverage = frontmatter.docsCoverage;
  if (docsCoverage !== undefined && frontmatter.deferredDocs !== true) {
    if (!Array.isArray(docsCoverage)) {
      failures.push({
        rfc: id,
        surface: null,
        reason: `invalid 'docsCoverage' (got ${JSON.stringify(docsCoverage)}; expected an array of strings)`,
      });
    } else {
      for (const term of findCoverageGaps(docsDir, id, docsCoverage)) {
        failures.push({
          rfc: id,
          surface: null,
          reason: `docsCoverage term '${term}' appears in no docs/ file citing ${id} — document it, or drop the term if the spec section was withdrawn`,
        });
      }
    }
  }

  // Empty requiresDocs is valid (purely strategic / conceptual RFCs) — pass.
  if (requiresDocs.length === 0) return { failures, warnings };

  if (frontmatter.deferredDocs === true) {
    const deadline = frontmatter.deferredDocsDeadline;
    if (typeof deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
      failures.push({
        rfc: id,
        surface: null,
        reason: `'deferredDocs: true' set but 'deferredDocsDeadline' is missing or not an ISO date (got ${JSON.stringify(deadline)})`,
      });
      return { failures, warnings };
    }
    const deadlineMs = Date.parse(deadline);
    const todayMs = today.getTime();
    const daysRemaining = Math.floor((deadlineMs - todayMs) / (1000 * 60 * 60 * 24));
    warnings.push({
      rfc: id,
      reason: `deferredDocs=true; deadline ${deadline} (${
        daysRemaining >= 0
          ? `${daysRemaining} day(s) remaining`
          : `OVERDUE by ${-daysRemaining} day(s)`
      })${docsCoverage !== undefined ? ' — docsCoverage is also deferred and NOT enforced' : ''}`,
    });
    return { failures, warnings };
  }

  for (const surface of requiresDocs) {
    const subdir = SURFACE_TO_SUBDIR[surface];
    if (!subdir) {
      failures.push({
        rfc: id,
        surface,
        reason: `unknown surface '${surface}' (not in ${Object.keys(SURFACE_TO_SUBDIR).join(', ')})`,
      });
      continue;
    }
    const surfaceDir = join(docsDir, subdir);
    if (!findReferences(surfaceDir, id)) {
      failures.push({
        rfc: id,
        surface,
        reason: `no .md file under docs/${subdir}/ references ${id}`,
      });
    }
  }

  return { failures, warnings };
}

// ---------------------------------------------------------------------------
// Dependency-field semantics (AISDLC-311)
// ---------------------------------------------------------------------------
//
// `requires:` = runtime-code dependency (target RFC's implementation MUST ship
//               first; this RFC's code imports from target's code).
// `assumes:`  = design-contract dependency (target RFC only needs to EXIST at
//               `Ready for Review` or higher; design surface is stable enough
//               to compose against without code-import).
// `implementedBy:` = source-tree paths that implement the RFC. Optional. When
//               declared, the linter cross-checks `requires:` entries against
//               actual imports from these paths; missing imports surface a
//               deprecation warning suggesting `assumes:`.
//
// Lifecycle states that count as "design surface stable" for `assumes:`
// dependency satisfaction. Matches the `BLOCKED_LIFECYCLES` inverse from
// pipeline-cli's upstream-OQ gate.

export const ASSUMES_OK_LIFECYCLES = new Set([
  'Ready for Review',
  'Signed Off',
  'Implemented',
  'Superseded',
]);

/**
 * Statuses recognised by the RFC schema. Used to give a clearer error
 * when a frontmatter has a typo'd status. Derived from the enforced statuses
 * and the lifecycle set (plus the legacy non-enforced words) so the sets
 * cannot drift apart (AISDLC-900).
 */
export const KNOWN_STATUSES = new Set([
  'Draft',
  'Under Review',
  'Rejected',
  'Withdrawn',
  ...ENFORCED_STATUSES,
  ...ASSUMES_OK_LIFECYCLES,
]);

/**
 * Lifecycle states that count as "implementation shipped" for `requires:`
 * dependency satisfaction. Only `Implemented` qualifies — `Signed Off` means
 * the spec is locked but reference implementation may still be in flight.
 */
export const REQUIRES_OK_LIFECYCLES = new Set(['Implemented']);

/**
 * Read the lifecycle (`lifecycle:` or fallback `status:` mapped to the
 * lifecycle ladder) for a given RFC by id. Returns `null` when the RFC
 * file doesn't exist on disk OR the frontmatter can't be parsed.
 *
 * Maps legacy `status` to lifecycle when `lifecycle` field is absent:
 *   Approved | Final → Signed Off
 *   Implemented      → Implemented
 *   Under Review     → Ready for Review
 *   anything else    → Draft
 */
export function readRfcLifecycle(rfcsDir, rfcId) {
  if (!/^RFC-\d{4}$/.test(rfcId)) return null;
  let entries;
  try {
    entries = readdirSync(rfcsDir);
  } catch {
    return null;
  }
  const match = entries.find(
    (f) => f.toUpperCase().startsWith(rfcId.toUpperCase()) && f.endsWith('.md'),
  );
  if (!match) return null;
  let parsed;
  try {
    parsed = parseFrontmatter(readFileSync(join(rfcsDir, match), 'utf-8'));
  } catch {
    return null;
  }
  const fm = parsed.frontmatter ?? {};
  if (typeof fm.lifecycle === 'string' && fm.lifecycle.length > 0) {
    return fm.lifecycle;
  }
  // Fallback: derive from legacy `status:` field.
  const status = typeof fm.status === 'string' ? fm.status : '';
  if (status === 'Implemented') return 'Implemented';
  if (status === 'Approved' || status === 'Final') return 'Signed Off';
  if (status === 'Under Review') return 'Ready for Review';
  return 'Draft';
}

/**
 * Scan a single source file for `import` / `require` references to any path
 * under any of the `implementedBy` targets of `depRfc`. The check is purely
 * textual: when ANY of `depImplementedBy[i]`'s path SEGMENT (e.g. the
 * `revision-proposal` basename from `orchestrator/src/sa-scoring/revision-proposal.ts`)
 * appears inside an `import ... from '...'` or `require('...')` string in the
 * source, the reference is considered satisfied.
 *
 * This is intentionally lenient — the goal is to catch the dominant case
 * ("RFC X's code does NOT actually import RFC Y's code") rather than to
 * resolve TypeScript module graphs end-to-end. False positives (a substring
 * collision) are preferred over false negatives (incorrectly flagging a real
 * import). Tests pin the recognised forms.
 */
export function sourceImportsAny(sourceText, depImplementedBy) {
  if (!sourceText || !Array.isArray(depImplementedBy) || depImplementedBy.length === 0) {
    return false;
  }
  // Extract module specifier strings from import/require statements.
  const moduleSpecifiers = [];
  // ESM: import ... from 'x' | import 'x' | import('x')
  for (const m of sourceText.matchAll(/import\s+(?:[^'"`]+\s+from\s+)?['"`]([^'"`]+)['"`]/g)) {
    moduleSpecifiers.push(m[1]);
  }
  for (const m of sourceText.matchAll(/import\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) {
    moduleSpecifiers.push(m[1]);
  }
  // CommonJS: require('x')
  for (const m of sourceText.matchAll(/require\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) {
    moduleSpecifiers.push(m[1]);
  }
  if (moduleSpecifiers.length === 0) return false;
  // Compare against each declared `implementedBy` path. We match on the
  // basename (without extension) as well as the last-two-segments of the
  // path so both relative imports (`../revision-proposal`) and barrel
  // imports (`@ai-sdlc/orchestrator/sa-scoring`) are recognised.
  const needles = new Set();
  for (const p of depImplementedBy) {
    const cleaned = p.replace(/^\.\//, '').replace(/\.(ts|tsx|mts|cts|js|mjs|cjs)$/, '');
    const parts = cleaned.split('/');
    // last segment (basename without ext)
    if (parts.length >= 1) needles.add(parts[parts.length - 1]);
    // last two segments (covers `sa-scoring/revision-proposal`)
    if (parts.length >= 2) needles.add(parts.slice(-2).join('/'));
  }
  for (const spec of moduleSpecifiers) {
    for (const needle of needles) {
      if (needle && spec.includes(needle)) return true;
    }
  }
  return false;
}

/**
 * Cross-check whether any of `rfc.implementedBy` source files import code
 * from any of `dep.implementedBy` source files. Returns `true` when at
 * least one import is detected, `false` when no imports are found, and
 * `null` when the check cannot be performed (missing files or empty paths).
 *
 * Pure-ish — reads the filesystem when called.
 */
export function checkRequiresImport(repoRoot, rfcImplementedBy, depImplementedBy) {
  if (
    !Array.isArray(rfcImplementedBy) ||
    rfcImplementedBy.length === 0 ||
    !Array.isArray(depImplementedBy) ||
    depImplementedBy.length === 0
  ) {
    return null;
  }
  let anyReadable = false;
  for (const relPath of rfcImplementedBy) {
    const abs = resolve(repoRoot, relPath);
    if (!existsSync(abs)) continue;
    let content;
    try {
      content = readFileSync(abs, 'utf-8');
    } catch {
      continue;
    }
    anyReadable = true;
    if (sourceImportsAny(content, depImplementedBy)) return true;
  }
  return anyReadable ? false : null;
}

/**
 * Validate the `requires:` / `assumes:` dependency declarations for one RFC.
 *
 * Per AISDLC-311:
 *   - `requires:` entries: target RFC MUST exist; when target declares
 *     `implementedBy:` AND this RFC declares `implementedBy:`, cross-check
 *     for at least one actual import; if absent, emit a deprecation warning
 *     suggesting `assumes:`.
 *   - `assumes:` entries: target RFC MUST exist AND be at `Ready for Review`
 *     or higher (design surface stable enough to compose against). Below
 *     that, emit a warning.
 *   - An RFC ID listed in BOTH `requires:` and `assumes:` is a hard failure
 *     (semantic conflict).
 *
 * Returns `{ failures, warnings }`. Pure function — caller injects the
 * filesystem-bound RFC loader so tests can stub it.
 */
export function validateRfcDependencies(frontmatter, { rfcsDir, repoRoot } = {}) {
  const failures = [];
  const warnings = [];
  const id = typeof frontmatter.id === 'string' ? frontmatter.id : '<unknown>';
  const requires = Array.isArray(frontmatter.requires) ? frontmatter.requires : [];
  const assumes = Array.isArray(frontmatter.assumes) ? frontmatter.assumes : [];
  const implementedBy = Array.isArray(frontmatter.implementedBy) ? frontmatter.implementedBy : [];

  // Semantic-conflict check: same RFC in both lists is a hard failure.
  const overlap = requires.filter((r) => assumes.includes(r));
  for (const dup of overlap) {
    failures.push({
      rfc: id,
      surface: null,
      reason: `dependency '${dup}' appears in BOTH 'requires:' and 'assumes:' — pick one (runtime-code = requires; design-contract = assumes)`,
    });
  }

  if (!rfcsDir) {
    // Without the rfcsDir we can only enforce the semantic-conflict rule.
    return { failures, warnings };
  }

  // `requires:` existence + (optional) import cross-check.
  for (const dep of requires) {
    if (!/^RFC-\d{4}$/.test(dep)) {
      failures.push({
        rfc: id,
        surface: null,
        reason: `'requires:' entry '${dep}' is not a valid RFC id (expected RFC-NNNN)`,
      });
      continue;
    }
    const depLifecycle = readRfcLifecycle(rfcsDir, dep);
    if (depLifecycle === null) {
      failures.push({
        rfc: id,
        surface: null,
        reason: `'requires:' entry '${dep}' does not resolve to a file under ${relative(REPO_ROOT, rfcsDir) || rfcsDir}/`,
      });
      continue;
    }
    // Cross-check imports when BOTH this RFC and the dep declare implementedBy.
    // Skipped when no implementedBy on either side (the deprecation-warning
    // contract is purely informational — we never block on it).
    const depFrontmatter = (() => {
      try {
        const files = readdirSync(rfcsDir);
        const f = files.find((x) => x.toUpperCase().startsWith(dep) && x.endsWith('.md'));
        return f ? parseFrontmatter(readFileSync(join(rfcsDir, f), 'utf-8')).frontmatter : null;
      } catch {
        return null;
      }
    })();
    const depImplementedBy = Array.isArray(depFrontmatter?.implementedBy)
      ? depFrontmatter.implementedBy
      : [];
    if (implementedBy.length > 0 && depImplementedBy.length > 0 && repoRoot) {
      const hasImport = checkRequiresImport(repoRoot, implementedBy, depImplementedBy);
      if (hasImport === false) {
        warnings.push({
          rfc: id,
          reason: `'requires: ${dep}' declared but no actual import detected from this RFC's implementedBy files (${implementedBy.join(', ')}). If the dependency is design-only, move '${dep}' to 'assumes:' (AISDLC-311).`,
        });
      }
    }
  }

  // `assumes:` existence + lifecycle-floor check.
  for (const dep of assumes) {
    if (!/^RFC-\d{4}$/.test(dep)) {
      failures.push({
        rfc: id,
        surface: null,
        reason: `'assumes:' entry '${dep}' is not a valid RFC id (expected RFC-NNNN)`,
      });
      continue;
    }
    const depLifecycle = readRfcLifecycle(rfcsDir, dep);
    if (depLifecycle === null) {
      failures.push({
        rfc: id,
        surface: null,
        reason: `'assumes:' entry '${dep}' does not resolve to a file under ${relative(REPO_ROOT, rfcsDir) || rfcsDir}/`,
      });
      continue;
    }
    if (!ASSUMES_OK_LIFECYCLES.has(depLifecycle)) {
      warnings.push({
        rfc: id,
        reason: `'assumes: ${dep}' references an RFC at lifecycle '${depLifecycle}' (need 'Ready for Review' or higher; design contract not yet stable enough to compose against)`,
      });
    }
  }

  return { failures, warnings };
}

/**
 * Collect RFC lifecycle transitions for changed files by diffing git.
 *
 * Returns an array of `{ rfcId, fromContent, toContent, prBody? }` for each
 * RFC file that changed between `baseRef` and HEAD. The result is suitable
 * for passing directly to `checkAllTransitions` from the lifecycle-transitions
 * module.
 *
 * Returns `[]` when:
 *   - `baseRef` is falsy / not provided
 *   - git is unavailable or the diff command fails
 *   - no RFC files were changed in the range
 *
 * Pure-ish: the only side-effect is spawning git commands. Exported so tests
 * can call it independently.
 *
 * @param {{ rfcsDir: string, repoRoot: string, baseRef: string, prBody?: string }} opts
 * @returns {Array<{ rfcId: string, fromContent: string|null, toContent: string|null, prBody?: string }>}
 */
export function collectRfcTransitionsFromGit({ rfcsDir, repoRoot, baseRef, prBody = '' }) {
  if (!baseRef) return [];

  let changedRfcs;
  try {
    // List RFC files changed between baseRef and HEAD, additions + modifications only.
    // Use execFileSync (not execSync) to avoid shell interpolation — baseRef comes from
    // a CLI argument or env var and must not be passed through a shell (security: AISDLC-297).
    const rfcRelDir = relative(repoRoot, rfcsDir).replace(/\\/g, '/');
    const diffOut = execFileSync(
      'git',
      ['diff', '--name-only', '--diff-filter=AM', baseRef, 'HEAD', '--', rfcRelDir],
      { cwd: repoRoot, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] },
    ).trim();

    if (!diffOut) return [];

    changedRfcs = diffOut
      .split('\n')
      .map((f) => f.trim())
      .filter((f) => f && f.endsWith('.md') && !f.includes(TEMPLATE_FILENAME));
  } catch {
    // git unavailable or diff failed — gracefully degrade.
    return [];
  }

  return changedRfcs.map((relPath) => {
    const rfcId = basename(relPath).replace(/^(RFC-\d{4}).*/, '$1');

    // "Before" content from baseRef — null when the file is newly added.
    // Use execFileSync to avoid shell interpolation of baseRef/relPath.
    let fromContent = null;
    try {
      fromContent = execFileSync('git', ['show', `${baseRef}:${relPath}`], {
        cwd: repoRoot,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      // File did not exist at baseRef (new file); fromContent stays null.
    }

    // "After" content from the working tree.
    let toContent = null;
    try {
      toContent = readFileSync(join(repoRoot, relPath), 'utf-8');
    } catch {
      // File was deleted; toContent stays null.
    }

    // AISDLC-311 — readUpstreamRfcContent for the lifecycle-promotion gate.
    // Reads an upstream RFC's CURRENT working-tree content (post-rebase, so
    // the dep's own promotion lands in the same PR / merge group is honored).
    // Returns null when the upstream file is missing.
    const readUpstreamRfcContent = (depId) => {
      if (!/^RFC-\d{4}$/.test(depId)) return null;
      try {
        const entries = readdirSync(rfcsDir);
        const match = entries.find((f) => f.toUpperCase().startsWith(depId) && f.endsWith('.md'));
        if (!match) return null;
        return readFileSync(join(rfcsDir, match), 'utf-8');
      } catch {
        return null;
      }
    };

    return { rfcId, fromContent, toContent, prBody, readUpstreamRfcContent };
  });
}

/**
 * Walk the RFC tree, validate each, return an aggregated report.
 * Caller decides whether to print + exit. Pure-ish — only reads fs.
 */
export function checkAllRfcs({
  rfcsDir = DEFAULT_RFCS_DIR,
  docsDir = DEFAULT_DOCS_DIR,
  repoRoot = REPO_ROOT,
} = {}) {
  const today = new Date();
  const files = listRfcFiles(rfcsDir);
  const failures = [];
  const warnings = [];
  const frontmatters = [];
  let enforcedCount = 0;
  let skippedCount = 0;

  for (const file of files) {
    const rel = relative(REPO_ROOT, file);
    let parsed;
    try {
      parsed = parseFrontmatter(readFileSync(file, 'utf-8'));
    } catch (err) {
      failures.push({
        rfc: basename(file),
        surface: null,
        reason: `${rel}: ${err.message}`,
      });
      continue;
    }
    frontmatters.push(parsed.frontmatter);
    const {
      failures: f,
      warnings: w,
      skipped,
    } = validateRfc(parsed.frontmatter, {
      docsDir,
      today,
    });
    failures.push(...f);
    warnings.push(...w);
    if (skipped) {
      skippedCount++;
    } else {
      enforcedCount++;
    }

    // AISDLC-311 dependency-field check runs for ALL RFCs (independent of
    // sign-off status) so the registry-wide hygiene is enforced. Hard
    // failures: invalid RFC id, missing target, both-requires-and-assumes.
    // Warnings: requires-without-import (suggests assumes), assumes against
    // pre-Ready-for-Review target.
    const { failures: depF, warnings: depW } = validateRfcDependencies(parsed.frontmatter, {
      rfcsDir,
      repoRoot,
    });
    failures.push(...depF);
    warnings.push(...depW);

    // Capability-liveness evidence: unknown ids fail; degraded/shadow entries on
    // an Implemented RFC warn (never fail).
    const rfcIdForEvidence = parsed.frontmatter.id ?? basename(file);
    const ev = validateRuntimeEvidence(readFileSync(file, 'utf-8'), rfcIdForEvidence);
    failures.push(...ev.failures);
    warnings.push(...ev.warnings);
    // AISDLC-1449: a malformed `reviewAuthorities` declaration fails CI.
    failures.push(
      ...validateReviewAuthorities(readFileSync(file, 'utf-8'), rfcIdForEvidence).failures,
    );
  }

  return {
    files,
    frontmatters,
    failures,
    warnings,
    enforcedCount,
    skippedCount,
  };
}

/**
 * Capability ids an RFC's `runtimeEvidence` may name: the RFC-0049 section 9.1
 * registry. This is the single literal list for the RFC tooling; a test binds it
 * to `reference/src/capabilities/registry.ts` so the two cannot drift.
 */
export const KNOWN_CAPABILITY_IDS = [
  'classifier.capture-triage',
  'classifier.capture-severity',
  'classifier.pr-comment-is-capture',
  'classifier.dor-answer-is-new-concern',
  'decisions.stage-c-recommendation',
  'decisions.stage-b-signals',
  'dor.stage-b',
  'estimation.class-assignment',
  'estimation.stage-b',
  'sa.layer3',
  'review.meta-review',
  'policy.llm-evaluator',
  'pricing.feed',
  'usage.ingest',
  'routing.table',
  'hierarchy.board',
  'hierarchy.clear',
];

/**
 * Validate the `runtimeEvidence` block of one RFC.
 *
 * Failures: malformed block, unknown status, or a capability id that is neither in
 * the registry list nor in `extraCapabilityIds` (ids declared by Judgment Catalog
 * definitions). Warnings: one line per `degraded` / `shadow` entry on an RFC at
 * lifecycle `Implemented`, naming the RFC, the capability and the owner.
 *
 * @param {string} source  Full RFC file content.
 * @param {string} rfcId   RFC id for messages.
 * @param {{ extraCapabilityIds?: Iterable<string> }} [opts]
 * @returns {{ failures: Array<{rfc: string, surface: null, reason: string}>, warnings: Array<{rfc: string, reason: string}> }}
 */
export function validateRuntimeEvidence(source, rfcId, { extraCapabilityIds = [] } = {}) {
  const failures = [];
  const warnings = [];
  const ev = extractRuntimeEvidence(source);
  if (!ev.present) return { failures, warnings };
  const fail = (reason) => failures.push({ rfc: rfcId, surface: null, reason });
  if (ev.parseError) {
    fail('the frontmatter could not be parsed unambiguously (for example a duplicate key)');
    return { failures, warnings };
  }
  if (!Array.isArray(ev.value)) {
    fail("'runtimeEvidence' must be a list of entries");
    return { failures, warnings };
  }
  const known = new Set([...KNOWN_CAPABILITY_IDS, ...extraCapabilityIds]);
  const implemented = extractLifecycle(source) === 'Implemented';
  for (const [i, entry] of ev.value.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(`'runtimeEvidence' entry ${i + 1} must be a mapping`);
      continue;
    }
    if (typeof entry.capability !== 'string' || entry.capability.trim() === '') {
      fail(`'runtimeEvidence' entry ${i + 1} is missing 'capability'`);
      continue;
    }
    if (!known.has(entry.capability)) {
      fail(
        `'runtimeEvidence' names unknown capability '${entry.capability}' (not in the capability registry)`,
      );
    }
    if (!RUNTIME_EVIDENCE_STATUSES.includes(entry.status)) {
      fail(
        `'runtimeEvidence' entry '${entry.capability}' has unknown status '${String(entry.status)}' (expected ${RUNTIME_EVIDENCE_STATUSES.join(', ')})`,
      );
      continue;
    }
    const problem = describeEvidenceEntryProblem(entry);
    if (problem) {
      fail(`'runtimeEvidence' entry '${entry.capability}' is malformed (${problem})`);
      continue;
    }
    if (implemented && (entry.status === 'degraded' || entry.status === 'shadow')) {
      warnings.push({
        rfc: rfcId,
        reason: `capability '${entry.capability}' is ${entry.status} on an Implemented RFC (owner: ${entry.owner ? entry.owner : 'none'})`,
      });
    }
  }
  return { failures, warnings };
}

const REVIEW_AUTHORITY_LOGIN_RE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

/**
 * AISDLC-1449 (DEC-0440): validate the optional `reviewAuthorities` frontmatter field,
 * a list of `{ role, login? }`. The merge gate holds any PR that changes an RFC
 * declaring it, so a malformed entry fails CI here rather than at merge time.
 * Parsed with js-yaml (the hand-rolled parser above does not read lists of mappings); a
 * frontmatter js-yaml cannot read fails only when it names the field.
 *
 * @param {string} source  Full RFC file content.
 * @param {string} rfcId   RFC id for messages.
 * @returns {{ failures: Array<{rfc: string, surface: null, reason: string}> }}
 */
export function validateReviewAuthorities(source, rfcId) {
  const failures = [];
  const fail = (reason) => failures.push({ rfc: rfcId, surface: null, reason });
  const text = source.replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return { failures };
  const end = text.indexOf('\n---', 4);
  if (end === -1) return { failures };
  const block = text.slice(4, end);
  if (!/^["']?reviewAuthorities["']?\s*:/m.test(block)) return { failures };
  let value;
  try {
    const yaml = createRequire(import.meta.url)('js-yaml');
    value = yaml.load(block)?.reviewAuthorities;
  } catch {
    fail("the frontmatter declaring 'reviewAuthorities' could not be parsed");
    return { failures };
  }
  if (value === undefined || value === null) return { failures };
  if (!Array.isArray(value)) {
    fail("'reviewAuthorities' must be a list of { role, login? } entries");
    return { failures };
  }
  for (const [i, entry] of value.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(`'reviewAuthorities' entry ${i + 1} must be a mapping`);
    } else if (typeof entry.role !== 'string' || entry.role.trim() === '') {
      fail(`'reviewAuthorities' entry ${i + 1} is missing 'role'`);
    } else if (
      entry.login !== undefined &&
      (typeof entry.login !== 'string' || !REVIEW_AUTHORITY_LOGIN_RE.test(entry.login))
    ) {
      fail(`'reviewAuthorities' entry ${i + 1} has an invalid 'login' (expected a GitHub login)`);
    }
  }
  return { failures };
}

/** Read the published-docs baseline from `path`; missing or invalid = empty. */
export function loadPublishedDocsBaseline(path) {
  try {
    return normalisePublishedDocsBaseline(JSON.parse(readFileSync(path, 'utf-8')));
  } catch {
    return { gaps: [], exempt: [] };
  }
}

function normalisePublishedDocsBaseline(parsed) {
  return {
    gaps: Array.isArray(parsed?.gaps) ? parsed.gaps : [],
    exempt: Array.isArray(parsed?.exempt) ? parsed.exempt : [],
  };
}

/** The baseline as committed at `ref`; null when unavailable (first introduction). */
export function loadPublishedDocsBaselineAtRef(ref, repoRoot = REPO_ROOT) {
  try {
    const raw = execFileSync('git', ['show', `${ref}:${PUBLISHED_DOCS_BASELINE_PATH}`], {
      cwd: repoRoot,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return normalisePublishedDocsBaseline(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * AISDLC-1316: every `lifecycle: Implemented` RFC must list a published
 * surface in `requiresDocs`, unless it is in the baseline `exempt` (with a
 * reason) or `gaps` (ratchet). `deferredDocs` does not satisfy the rule.
 *
 * `frontmatters` is an array of parsed RFC frontmatter objects.
 * `baseBaseline` is the baseline on the base ref, or null when unavailable.
 */
export function checkPublishedDocs(frontmatters, baseline, baseBaseline = null) {
  const failures = [];
  const fail = (rfc, reason) => failures.push({ rfc, surface: null, reason });
  const exemptIds = new Set();
  for (const e of baseline.exempt) {
    const id = e && typeof e === 'object' ? e.id : undefined;
    const reason = e && typeof e === 'object' ? e.reason : undefined;
    if (typeof reason !== 'string' || reason.trim() === '') {
      fail(
        typeof id === 'string' ? id : '<unknown>',
        `${PUBLISHED_DOCS_BASELINE_PATH}: exempt entry needs a non-empty 'reason'`,
      );
    }
    if (typeof id === 'string') exemptIds.add(id);
  }
  const gapIds = new Set(baseline.gaps);
  const baseGaps = baseBaseline ? new Set(baseBaseline.gaps) : null;
  const byId = new Map();
  for (const fm of frontmatters) if (typeof fm?.id === 'string') byId.set(fm.id, fm);

  for (const [id, fm] of byId) {
    if (fm.lifecycle !== 'Implemented') continue;
    const surfaces = Array.isArray(fm.requiresDocs) ? fm.requiresDocs : [];
    const published = surfaces.some((s) => PUBLISHED_SURFACES.has(s));
    if (published || exemptIds.has(id) || gapIds.has(id)) continue;
    fail(
      id,
      `lifecycle 'Implemented' but requiresDocs lists no published surface (${[...PUBLISHED_SURFACES].join(', ')}); add one with a page under docs/, or exempt it with a reason in ${PUBLISHED_DOCS_BASELINE_PATH}`,
    );
  }

  for (const id of gapIds) {
    const fm = byId.get(id);
    const surfaces = Array.isArray(fm?.requiresDocs) ? fm.requiresDocs : [];
    const needs =
      fm?.lifecycle === 'Implemented' && !surfaces.some((s) => PUBLISHED_SURFACES.has(s));
    if (!needs) {
      fail(
        id,
        `${PUBLISHED_DOCS_BASELINE_PATH}: gaps entry no longer needed (RFC now has a published surface or is not Implemented); remove it`,
      );
    } else if (baseGaps && !baseGaps.has(id)) {
      fail(
        id,
        `${PUBLISHED_DOCS_BASELINE_PATH}: gaps entry is absent from the baseline on the base ref; the baseline may shrink, never grow`,
      );
    }
  }
  return failures;
}

/**
 * Format the report for stderr/stdout. Returns the exit code (0 = OK, 1 = drift).
 */
export function reportAndExit({ files, failures, warnings, enforcedCount, skippedCount }) {
  for (const w of warnings) {
    console.log(`[rfc-check] WARN ${w.rfc}: ${w.reason}`);
  }
  if (failures.length > 0) {
    console.error(`[rfc-check] FAIL: ${failures.length} drift(s) across ${files.length} RFC(s)`);
    for (const f of failures) {
      const surface = f.surface ? ` (surface=${f.surface})` : '';
      console.error(`  - ${f.rfc}${surface}: ${f.reason}`);
    }
    console.error(
      `  fix: add at least one .md file under the matching docs/<subdir>/ that mentions the RFC id, OR set 'deferredDocs: true' + deadline in the RFC frontmatter (see spec/rfcs/README.md).`,
    );
    return 1;
  }
  console.log(
    `[rfc-check] OK: ${files.length} RFC(s) walked, ${enforcedCount} enforced, ${skippedCount} skipped (pre-sign-off), ${warnings.length} deferred`,
  );
  return 0;
}

// ─── OQ-resolution marker scan (AISDLC-764; AISDLC-298 rule moved into code) ──

/**
 * A line carrying an Open Question resolution marker: `**Resolution:**`,
 * `RESOLVED:` or `✅ RESOLVED`. Resolving an OQ is the operator's (or the
 * planner's, after a walkthrough) act, never a developer subagent's.
 */
export const OQ_RESOLUTION_MARKER_REGEX = /\*\*Resolution:\*\*|\bRESOLVED:|✅\s*RESOLVED/;

/**
 * Heading that opens an Open Questions section: level 2 or 3, tolerating a
 * number or letter prefix ("## 8. Open Questions", "## B.12 Open Questions")
 * and trailing text ("## Open Questions (Remaining)").
 */
export const OQ_SECTION_HEADING_REGEX =
  /^(#{2,3})\s+(?:[A-Z]\.)?(?:\d+\.)*\d*\.?\s*Open Questions\b/i;

/**
 * Lines of the Open Questions section of an RFC body (empty when absent). The
 * section ends at the next heading of the same or higher level than the one
 * that opened it, so a `###` subsection inside a `##` section stays inside.
 */
export function openQuestionsLines(source) {
  const lines = String(source ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const out = [];
  let level = 0;
  for (const line of lines) {
    const start = OQ_SECTION_HEADING_REGEX.exec(line);
    if (start) {
      level = start[1].length;
      continue;
    }
    if (level) {
      const h = /^(#{1,6})\s/.exec(line);
      if (h && h[1].length <= level) level = 0;
    }
    if (level) out.push(line);
  }
  return out;
}

/**
 * Marker-bearing Open Questions lines present in `toContent` that are not
 * already present (multiset difference) in `fromContent`. `fromContent` is
 * null for a new file, so every marker in a new RFC's OQ section counts.
 */
export function findNewOqResolutionMarkers(fromContent, toContent) {
  return findNewOqResolutionMarkerEntries(fromContent, toContent).map((m) => m.line);
}

/**
 * The same scan, with the line after each new marker (`next`, '' at the end of
 * the section) so the evidence citation can sit on either (AISDLC-1452).
 */
export function findNewOqResolutionMarkerEntries(fromContent, toContent) {
  const remaining = new Map();
  for (const line of openQuestionsLines(fromContent)) {
    if (!OQ_RESOLUTION_MARKER_REGEX.test(line)) continue;
    const key = line.trim();
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const added = [];
  const lines = openQuestionsLines(toContent);
  lines.forEach((line, i) => {
    if (!OQ_RESOLUTION_MARKER_REGEX.test(line)) return;
    const key = line.trim();
    const n = remaining.get(key) ?? 0;
    if (n > 0) remaining.set(key, n - 1);
    else added.push({ line: key, next: (lines[i + 1] ?? '').trim() });
  });
  return added;
}

/** `Evidence: .ai-sdlc/decisions/evidence/<file>.json` in a resolution (AISDLC-1452). */
export const OQ_EVIDENCE_CITATION_REGEX = new RegExp(
  `Evidence:\\s*\`?(${DECISION_EVIDENCE_DIR.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}/[A-Za-z0-9._-]+\\.json)`,
);

/** The ledger a new resolution marker cites on its own line or the next, or null. */
export function oqEvidenceCitation({ line, next }) {
  const m = OQ_EVIDENCE_CITATION_REGEX.exec(line) ?? OQ_EVIDENCE_CITATION_REGEX.exec(next ?? '');
  return m ? m[1] : null;
}

/**
 * AISDLC-1452 RFC resolution gate: a new resolution marker cites a ledger that
 * is part of the diff or already on the base, and passes the one checker
 * (`pipeline-cli/attestation-core/evidence-ledger-core.mjs`) against the head
 * tree. Returns the failure strings (empty when it passes).
 */
export function checkOqMarkerEvidence({ marker, git, baseRef, headRef, repoRoot }) {
  const { file, line } = marker;
  const where = `${file}: Open Questions resolution marker (${JSON.stringify(line.slice(0, 80))})`;
  const ledgerPath = oqEvidenceCitation(marker);
  if (!ledgerPath) {
    return [
      `${where} cites no evidence ledger. Put \`Evidence: ${DECISION_EVIDENCE_DIR}/<file>.json\` on the marker line or the line after it, citing a ledger that passes \`node pipeline-cli/bin/cli-decisions.mjs evidence check <ledger>\` (DEC-0442).`,
    ];
  }
  let text;
  try {
    text = git(['show', `${headRef}:${ledgerPath}`]);
  } catch {
    return [`${where} cites ${ledgerPath}, which does not exist at ${headRef}.`];
  }
  let tracked = false;
  try {
    tracked = git(['diff', '--name-only', baseRef, headRef, '--', ledgerPath]).trim() !== '';
  } catch {
    tracked = false;
  }
  if (!tracked) {
    try {
      git(['cat-file', '-e', `${baseRef}:${ledgerPath}`]);
      tracked = true;
    } catch {
      tracked = false;
    }
  }
  if (!tracked) {
    return [`${where} cites ${ledgerPath}, which is neither part of this diff nor on ${baseRef}.`];
  }
  const parsed = parseEvidenceLedger(text);
  const result = parsed.failures
    ? { ok: false, failures: parsed.failures }
    : // A resolution marker settles the question, so a links-only block passes (AISDLC-1804).
      checkEvidenceLedger(parsed.ledger, { repoRoot, settled: true });
  return result.ok ? [] : [`${where}: ${formatEvidenceRefusal(ledgerPath, result.failures)}`];
}

/** Operator identities listed in a lifecycle-approvers.yaml text. */
export function parseApproverIdentities(text) {
  const ids = new Set();
  for (const m of String(text ?? '').matchAll(
    /^\s*-\s*identity:\s*['"]?([A-Za-z0-9_-]+)['"]?\s*$/gm,
  )) {
    ids.add(m[1]);
  }
  return ids;
}

/**
 * Parse `git diff --name-status -z` output into `{ status, path, oldPath }`
 * entries (`oldPath` is set for renames and copies only).
 */
export function parseNameStatusZ(out) {
  const tokens = String(out ?? '').split('\0');
  if (tokens[tokens.length - 1] === '') tokens.pop();
  const entries = [];
  for (let i = 0; i < tokens.length;) {
    const status = tokens[i++];
    if (!status) continue;
    if (status[0] === 'R' || status[0] === 'C') {
      const oldPath = tokens[i++];
      entries.push({ status: status[0], oldPath, path: tokens[i++] });
    } else {
      entries.push({ status: status[0], path: tokens[i++] });
    }
  }
  return entries;
}

/**
 * Scan every RFC changed between `baseRef` and `headRef` for newly added
 * Open Questions resolution markers. Fail closed: any git error is a failure.
 *
 * Authority comes only from signals the PR author cannot forge (AISDLC-764):
 * `approvingLogins` is the list of logins with an APPROVED GitHub review on
 * the head SHA, fetched by the workflow itself with GITHUB_TOKEN (never from
 * PR-controlled text). The allowlist is read from `baseRef`
 * (`.ai-sdlc/lifecycle-approvers.yaml`), never the PR's own tree, and the
 * approver must differ from `prAuthor`. A PR-body marker is NOT honoured: the
 * author writes the body.
 *
 * Renames are followed (`-M`): a renamed RFC is compared against its content at
 * the old path, so a pure rename adds no marker; a rename that falls below git's
 * similarity threshold appears as a new file and fails closed.
 *
 * @returns {{ failures: string[], approvedBy: string|null, markers: Array<{file: string, line: string}> }}
 */
export function checkOqResolutionMarkers({
  repoRoot = REPO_ROOT,
  baseRef,
  headRef = 'HEAD',
  approvingLogins = [],
  prAuthor = '',
  rfcsRelDir = 'spec/rfcs',
  gitFn,
} = {}) {
  const git =
    gitFn ??
    ((args) =>
      execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf-8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      }));
  const failures = [];
  if (!baseRef) {
    return {
      failures: ['oq-scan: no base ref given (--base-ref); cannot scan the diff'],
      approvedBy: null,
      markers: [],
    };
  }
  let entries;
  try {
    entries = parseNameStatusZ(
      git([
        'diff',
        '--name-status',
        '-z',
        '-M',
        '--diff-filter=AMRC',
        baseRef,
        headRef,
        '--',
        rfcsRelDir,
      ]),
    ).filter((e) => e.path.endsWith('.md') && !e.path.includes(TEMPLATE_FILENAME));
  } catch (err) {
    return {
      failures: [`oq-scan: cannot diff ${baseRef}..${headRef}: ${err.message}`],
      approvedBy: null,
      markers: [],
    };
  }
  const markers = [];
  for (const { path: file, oldPath } of entries) {
    let from = null;
    try {
      // Renames and copies compare against the source path's base content.
      from = git(['show', `${baseRef}:${oldPath ?? file}`]);
    } catch {
      from = null; // new file
    }
    let to;
    try {
      to = git(['show', `${headRef}:${file}`]);
    } catch (err) {
      failures.push(`oq-scan: cannot read ${file} at ${headRef}: ${err.message}`);
      continue;
    }
    for (const m of findNewOqResolutionMarkerEntries(from, to)) markers.push({ file, ...m });
  }
  if (markers.length === 0) return { failures, approvedBy: null, markers };

  // AISDLC-1452: every new marker rests on a passing evidence ledger, approved or not.
  for (const marker of markers) {
    failures.push(...checkOqMarkerEvidence({ marker, git, baseRef, headRef, repoRoot }));
  }

  let approvers = new Set();
  try {
    approvers = parseApproverIdentities(
      git(['show', `${baseRef}:.ai-sdlc/lifecycle-approvers.yaml`]),
    );
  } catch {
    approvers = new Set();
  }
  const author = String(prAuthor ?? '').toLowerCase();
  const approver = (approvingLogins ?? []).find(
    (login) => approvers.has(login) && String(login).toLowerCase() !== author,
  );
  if (approver) return { failures, approvedBy: approver, markers };

  for (const { file, line } of markers) {
    failures.push(
      `${file}: adds an Open Questions resolution marker (${JSON.stringify(line.slice(0, 80))}). ` +
        'Only the operator or planner resolves an OQ, after a walkthrough: the PR needs an APPROVED ' +
        'review on the head commit from a login listed in .ai-sdlc/lifecycle-approvers.yaml on the ' +
        'base branch, other than the PR author. A developer must escalate instead ' +
        '(cli-decisions escalate), not resolve it inline.',
    );
  }
  return { failures, approvedBy: null, markers };
}

function parseArgs(argv) {
  const args = {
    rfcsDir: DEFAULT_RFCS_DIR,
    docsDir: DEFAULT_DOCS_DIR,
    baseRef: null,
    headRef: 'HEAD',
    prBody: '',
    approvingLoginsFile: null,
    prAuthor: '',
    oqScan: false,
    baseline: resolve(REPO_ROOT, PUBLISHED_DOCS_BASELINE_PATH),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--rfcs-dir') args.rfcsDir = resolve(argv[++i]);
    else if (a === '--docs-dir') args.docsDir = resolve(argv[++i]);
    else if (a === '--base-ref') args.baseRef = argv[++i];
    else if (a === '--pr-body') args.prBody = argv[++i];
    else if (a === '--approving-logins-file') args.approvingLoginsFile = argv[++i];
    else if (a === '--pr-author') args.prAuthor = argv[++i];
    else if (a === '--head-ref') args.headRef = argv[++i];
    else if (a === '--baseline') args.baseline = resolve(argv[++i]);
    else if (a === '--oq-scan') args.oqScan = true;
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/check-rfc-docs.mjs [--rfcs-dir <path>] [--docs-dir <path>] [--baseline <path>] [--base-ref <git-ref>] [--pr-body <text>] [--oq-scan --base-ref <ref> [--head-ref <ref>] [--approving-logins-file <path>] [--pr-author <login>]]',
      );
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  // AISDLC-764: OQ-resolution marker scan. Fail closed; needs full history.
  if (args.oqScan) {
    // Fail closed: when a logins file is named it must be readable JSON (an
    // array of strings); an absent flag means "no approvals", never "skip".
    let approvingLogins = [];
    if (args.approvingLoginsFile) {
      try {
        const parsed = JSON.parse(readFileSync(args.approvingLoginsFile, 'utf-8'));
        if (!Array.isArray(parsed) || parsed.some((l) => typeof l !== 'string')) {
          throw new Error('expected a JSON array of login strings');
        }
        approvingLogins = parsed;
      } catch (err) {
        console.error(
          `[rfc-oq-scan] FAIL cannot read approving logins ${args.approvingLoginsFile}: ${err.message}`,
        );
        process.exit(1);
      }
    }
    // The scan targets the checkout in cwd (the PR head), not this file's own
    // location, so CI can run a trusted copy of the script from the base commit.
    const r = checkOqResolutionMarkers({
      repoRoot: process.cwd(),
      baseRef: args.baseRef,
      headRef: args.headRef,
      approvingLogins,
      prAuthor: args.prAuthor,
    });
    if (r.failures.length > 0) {
      for (const f of r.failures) console.error(`[rfc-oq-scan] FAIL ${f}`);
      process.exit(1);
    }
    console.log(
      r.approvedBy
        ? `[rfc-oq-scan] OK: ${r.markers.length} new OQ resolution marker(s) approved by ${r.approvedBy}`
        : '[rfc-oq-scan] OK: no new OQ resolution markers',
    );
    process.exit(0);
  }

  // When --base-ref is not explicitly provided, fall back to GitHub Actions
  // environment variables. GITHUB_BASE_REF is set automatically for
  // pull_request and merge_group events (e.g. 'main'). This ensures the
  // lifecycle-transition check fires in CI even when the rfc:check npm script
  // is invoked without an explicit --base-ref flag (AC #3: forbidden transitions
  // fail CI). collectRfcTransitionsFromGit handles git errors gracefully (returns [])
  // so a missing/unreachable ref degrades cleanly rather than failing the build.
  const effectiveBaseRef =
    args.baseRef || (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null);

  // Phase 1: docs-surface check (requiresDocs vs actual doc files).
  const report = checkAllRfcs(args);
  report.failures.push(
    ...checkPublishedDocs(
      report.frontmatters,
      loadPublishedDocsBaseline(args.baseline),
      effectiveBaseRef ? loadPublishedDocsBaselineAtRef(effectiveBaseRef) : null,
    ),
  );
  const docsExitCode = reportAndExit(report);

  // Phase 2: lifecycle-transition check (wired in per AISDLC-297).
  // Runs when --base-ref is provided OR when GITHUB_BASE_REF env var is set (CI).
  if (effectiveBaseRef) {
    const transitions = collectRfcTransitionsFromGit({
      rfcsDir: args.rfcsDir,
      repoRoot: REPO_ROOT,
      baseRef: effectiveBaseRef,
      prBody: args.prBody,
    });
    const lifecycleReport = checkAllTransitions(transitions);
    const lifecycleExitCode = reportTransitionsAndExit(lifecycleReport);
    process.exit(Math.max(docsExitCode, lifecycleExitCode));
  } else {
    process.exit(docsExitCode);
  }
}

// Compare real paths: a script run through a symlinked directory (macOS /var,
// a CI temp dir) must still execute, never silently exit 0 as a no-op.
const isEntryPoint = (() => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isEntryPoint) {
  main();
}
