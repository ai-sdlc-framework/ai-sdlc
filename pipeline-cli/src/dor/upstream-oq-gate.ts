/**
 * DoR upstream-OQ gate (AISDLC-296 / RFC-0011 extension).
 *
 * Closes the governance gap surfaced by AISDLC-269/270/271: implementation
 * tasks were filed and dispatched against RFCs that still had unresolved
 * Open Questions because the DoR gate only checked task-level clarification
 * readiness, not upstream RFC OQ status.
 *
 * ## Gate rules
 *
 * A task is blocked when it references an RFC (via `references:` frontmatter
 * or via body text matching `RFC-NNNN`) AND:
 *   a) the referenced RFC's `lifecycle:` field is `Draft` or
 *      `Ready for Review` (not `Signed Off` or `Implemented`), OR
 *   b) the RFC's §OQ section contains at least one unresolved OQ
 *      (no `Resolution:` marker on the question).
 *
 * ## Manual override
 *
 * A task with `blocked.reason` in its frontmatter (explicit operator note)
 * is grandfathered — the upstream OQ check is skipped and the task is
 * treated as intentionally-acknowledged. This prevents the gate from
 * retroactively blocking in-flight tasks that the operator already reviewed.
 *
 * ## Event
 *
 * Every rejection emits a `DorRejectedByOpenUpstreamOq` event record
 * (returned in the `UpstreamOqCheckResult`). The calibration log caller is
 * responsible for persisting it; this module is side-effect-free on the
 * filesystem.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Lifecycle states that BLOCK dispatching impl tasks. */
export const BLOCKED_LIFECYCLES = new Set<string>(['Draft', 'Ready for Review']);

/** Lifecycle states that ALLOW dispatching impl tasks. */
export const ALLOWED_LIFECYCLES = new Set<string>(['Signed Off', 'Implemented', 'Superseded']);

export interface RfcOqCheckInput {
  /** Stable RFC identifier (e.g. 'RFC-0024'). */
  rfcId: string;
  /** Resolved path to the RFC file on disk. */
  rfcFilePath: string;
  /**
   * Optional — RFC body text, pre-loaded. When omitted the gate reads
   * `rfcFilePath` from disk. Callers with the content already in memory
   * (tests, ingress shims) pass it to avoid duplicate I/O.
   */
  rfcContent?: string;
}

export interface RfcOqCheckResult {
  rfcId: string;
  /** Resolved lifecycle value from RFC frontmatter. 'unknown' when absent. */
  lifecycle: string;
  /**
   * Whether the lifecycle is in the blocked set (Draft / Ready for Review).
   * Note: even an `Implemented` RFC can still have open OQs (editing
   * oversight), so lifecycle and OQ checks are independent gates.
   */
  lifecycleBlocked: boolean;
  /** Number of unresolved OQs in the RFC body. */
  unresolvedOqCount: number;
  /** Summary of unresolved OQ headings (up to 5 for brevity). */
  unresolvedOqSample: string[];
  /** AISDLC-1320: every unresolved OQ with its file line. */
  unresolvedOqEntries?: UnresolvedOqEntry[];
  /** AISDLC-1320: path of the RFC file, for `<file>:<line>` output. */
  rfcFilePath?: string;
  /** True when either lifecycleBlocked or unresolvedOqCount > 0. */
  rejected: boolean;
  /**
   * AISDLC-311 — how the task references this RFC.
   *   'requires'   = runtime-code dependency (lifecycle + OQ status BLOCK).
   *   'assumes'    = design-contract dependency (only existence required;
   *                  lifecycle + OQ status DO NOT block).
   *   'reference'  = mentioned via `references:` or bare body text (legacy
   *                  conservative path — treated as 'requires' for backward
   *                  compat unless the same RFC is also in 'assumes').
   */
  dependencyKind?: 'requires' | 'assumes' | 'reference';
}

export interface UpstreamOqCheckInput {
  /** Task identifier (e.g. 'AISDLC-270'). Used only for event attribution. */
  taskId: string;
  /** Raw frontmatter text of the task (YAML, without the `---` delimiters). */
  frontmatter: string;
  /**
   * Markdown body of the task (without frontmatter). Used to extract bare
   * `RFC-NNNN` references that aren't already in the `references:` list.
   */
  body: string;
  /** Project root — used to resolve RFC file paths. */
  workDir: string;
  /**
   * Override the RFC loader — useful in tests to avoid filesystem I/O.
   * Receives the resolved RFC file path and returns the RFC content string,
   * or `null` when the file is not found.
   */
  readRfcFile?: (filePath: string) => string | null;
}

/** Event emitted when the gate rejects a task. */
export interface DorRejectedByOpenUpstreamOqEvent {
  eventType: 'DorRejectedByOpenUpstreamOq';
  taskId: string;
  rfcRef: string;
  openOqCount: number;
  lifecycleBlocked: boolean;
  lifecycle: string;
}

export interface UpstreamOqCheckResult {
  /** Whether the task is rejected by the upstream OQ gate. */
  rejected: boolean;
  /**
   * True when the task has an explicit `blocked.reason` in frontmatter —
   * the gate was intentionally skipped (manual override).
   */
  manualOverride: boolean;
  /** Manual override reason text, when present. */
  overrideReason?: string;
  /** Per-RFC check results for all referenced RFCs. */
  rfcChecks: RfcOqCheckResult[];
  /** Events to persist to the caller's event log. Non-empty when rejected. */
  events: DorRejectedByOpenUpstreamOqEvent[];
  /**
   * Human-readable rejection summary. Non-empty only when `rejected` is
   * true. Intended for use in comment-loop / refusal messages.
   */
  rejectionSummary?: string;
}

// ---------------------------------------------------------------------------
// Frontmatter parsing helpers
// ---------------------------------------------------------------------------

/**
 * Extract the `lifecycle:` field from an RFC's YAML frontmatter.
 * Returns `'unknown'` when the field is absent or the frontmatter is
 * malformed. No full YAML parser — the field is always a simple scalar.
 */
export function extractRfcLifecycle(rfcContent: string): string {
  const fmMatch = rfcContent.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) return 'unknown';
  const fm = fmMatch[1] ?? '';
  const lifecycleMatch = fm.match(/^lifecycle:\s*(.+?)\s*$/m);
  if (!lifecycleMatch) return 'unknown';
  const raw = lifecycleMatch[1] ?? '';
  // Strip surrounding quotes.
  return raw.replace(/^['"]|['"]$/g, '');
}

/**
 * Extract the `blocked.reason` value from a task's YAML frontmatter text
 * (the content between `---` delimiters, without the delimiters themselves).
 *
 * Supports both inline form:
 *   blocked:
 *     reason: 'some text'
 *
 * and single-line (rare) form:
 *   blocked: { reason: 'some text' }
 *
 * Returns `null` when absent.
 */
export function extractBlockedReason(frontmatter: string): string | null {
  // Two-line form: `blocked:` followed by `  reason: ...`
  const twoLine = frontmatter.match(/^blocked:\s*\n\s+reason:\s*(.+?)\s*$/m);
  if (twoLine) {
    const raw = twoLine[1] ?? '';
    return raw.replace(/^['"]|['"]$/g, '') || null;
  }
  // Inline braces form: `blocked: { reason: '...' }`
  const inline = frontmatter.match(/^blocked:\s*\{[^}]*reason:\s*(.+?)\s*\}/m);
  if (inline) {
    const raw = inline[1] ?? '';
    return raw.replace(/^['"]|['"]$/g, '') || null;
  }
  return null;
}

/**
 * Extract `references:` list entries from a task's YAML frontmatter.
 * Returns only entries that look like RFC file paths
 * (`spec/rfcs/RFC-NNNN-*.md`) or bare RFC IDs (`RFC-NNNN`).
 */
export function extractRfcReferences(frontmatter: string): string[] {
  const refs: string[] = [];
  // Match list items under the references: key. Collect until we hit a
  // non-list line at the same or lesser indentation.
  const refsSection = frontmatter.match(/^references:\n((?:\s+-\s+.+\n?)*)/m);
  if (!refsSection) return refs;
  const lines = refsSection[1]?.split('\n') ?? [];
  for (const line of lines) {
    const item = line.replace(/^\s+-\s+/, '').trim();
    if (!item) continue;
    // Accept spec/rfcs/RFC-NNNN-*.md paths
    if (/^spec\/rfcs\/RFC-\d{4}/.test(item)) {
      refs.push(item);
      continue;
    }
    // Accept bare RFC-NNNN identifiers
    if (/^RFC-\d{4}$/.test(item)) {
      refs.push(item);
    }
  }
  return refs;
}

/**
 * Extract `requires:` or `assumes:` list entries from a task's YAML
 * frontmatter (AISDLC-311 — split dependency semantics).
 *
 * Tasks MAY declare:
 *   - `requires:` → runtime-code dependency on the listed RFCs' implementations.
 *     Tasks with `requires:` MUST wait for those RFCs to ship (lifecycle
 *     `Implemented`) before dispatch.
 *   - `assumes:` → design-contract dependency. Tasks with `assumes:` only need
 *     the RFCs to EXIST at `Ready for Review` or higher — the design surface
 *     is stable enough to write against. Documentation-only from the
 *     upstream-OQ gate's perspective.
 *
 * Supports both inline (`requires: [RFC-0001, RFC-0002]`) and block-list
 * (`requires:\n  - RFC-0001\n  - RFC-0002`) forms. Returns only entries that
 * look like bare RFC IDs.
 */
export function extractRfcDependencyList(
  frontmatter: string,
  field: 'requires' | 'assumes',
): string[] {
  const refs: string[] = [];
  // Inline form: `field: [RFC-0001, RFC-0002]`
  const inlineMatch = frontmatter.match(new RegExp(`^${field}:\\s*\\[([^\\]]*)\\]`, 'm'));
  if (inlineMatch) {
    const inner = inlineMatch[1] ?? '';
    for (const raw of inner.split(',')) {
      const item = raw.trim().replace(/^['"]|['"]$/g, '');
      if (/^RFC-\d{4}$/.test(item)) refs.push(item);
    }
    return refs;
  }
  // Block-list form: `field:\n  - RFC-0001\n  - RFC-0002`
  const blockMatch = frontmatter.match(new RegExp(`^${field}:\\n((?:\\s+-\\s+.+\\n?)*)`, 'm'));
  if (!blockMatch) return refs;
  const lines = blockMatch[1]?.split('\n') ?? [];
  for (const line of lines) {
    const item = line
      .replace(/^\s+-\s+/, '')
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (!item) continue;
    if (/^RFC-\d{4}$/.test(item)) refs.push(item);
  }
  return refs;
}

/**
 * Extract bare `RFC-NNNN` identifiers from a markdown body.
 * Returns deduplicated list.
 */
export function extractRfcIdsFromBody(body: string): string[] {
  const ids = new Set<string>();
  const matches = body.matchAll(/\bRFC-(\d{4})\b/g);
  for (const m of matches) {
    ids.add(`RFC-${m[1]}`);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// RFC file resolution
// ---------------------------------------------------------------------------

/**
 * Find the RFC file path for a given RFC ID in the `spec/rfcs/` directory.
 * Handles both:
 *   - bare IDs: `RFC-0024` → `spec/rfcs/RFC-0024-*.md`
 *   - relative paths: `spec/rfcs/RFC-0024-*.md` (pass-through after normalization)
 *
 * Returns `null` when no match is found.
 */
export function resolveRfcFilePath(rfcRef: string, workDir: string): string | null {
  const rfcDir = join(workDir, 'spec', 'rfcs');
  if (!existsSync(rfcDir)) return null;

  // Already a path: normalize to filename and search.
  let rfcId: string;
  if (rfcRef.startsWith('spec/rfcs/')) {
    const filename = rfcRef.replace('spec/rfcs/', '');
    const full = join(rfcDir, filename);
    if (existsSync(full)) return full;
    // Try prefix match (the filename might be a glob-like pattern without the full slug).
    rfcId = filename.match(/^(RFC-\d{4})/i)?.[1]?.toUpperCase() ?? '';
  } else {
    rfcId = rfcRef.match(/^(RFC-\d{4})/i)?.[1]?.toUpperCase() ?? '';
  }

  if (!rfcId) return null;

  try {
    const files = readdirSync(rfcDir);
    const match = files.find((f) => f.toUpperCase().startsWith(rfcId) && f.endsWith('.md'));
    return match ? join(rfcDir, match) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// OQ section scanner
// ---------------------------------------------------------------------------

/**
 * RFC section headings that contain open questions.
 * We match both Markdown `## N. Open Questions` and
 * plain `## Open Questions` (heading text only, level 2 or 3).
 */
const OQ_SECTION_RE = /^#{2,3}\s+(?:\d+\.\s+)?Open Questions\s*$/im;

/**
 * A question line inside the OQ section. Matches numbered list items
 * (`1. Q1 — ...`, `**OQ-1 — ...**`, `OQ-1 — ...`, `Q1: ...`) that look
 * like a question heading (not an inline bullet inside a resolution).
 *
 * Deliberately conservative — we look for lines that START a new question
 * record, not lines that are part of a resolution block.
 */
const OQ_QUESTION_RE = /^(?:\*\*)?(?:OQ-\d+(?:\.\d+)*\.?|Q\d+|\d+\.)[\s\-—:*]+(.+?)(?:\*\*)?$/im;

/** AISDLC-1700: `- **OQ-n ...` bullets are questions too (RFC-0045). */
const OQ_BULLET_RE = /^[-*]\s+\*\*OQ-\d+/;

/**
 * AISDLC-1175: a line starts a question block only in heading form: a
 * Markdown heading, an ordered-list item, or a bold-wrapped line. A plain
 * prose line that merely starts with `OQ-n` is body text (or preamble).
 */
function isQuestionHeading(line: string): boolean {
  const heading = line.match(/^#{1,6}\s+(.*)$/);
  if (heading) return OQ_QUESTION_RE.test(heading[1] ?? '');
  if (OQ_BULLET_RE.test(line)) return true;
  if (!OQ_QUESTION_RE.test(line)) return false;
  return /^(?:\d+\.\s|\*\*)/.test(line);
}

/**
 * Resolution marker patterns. An OQ is considered resolved when its
 * associated section contains one of these patterns on a separate line.
 */
const RESOLUTION_MARKERS = [
  /\*\*Resolution[:\s]/i,
  /^Resolution[:\s]/im,
  /✅\s*RESOLVED/i,
  /RESOLVED[:\s]/i,
];

/** AISDLC-1819: `1. ✅ <question> <answer>`; a check mark later in the line does not count. */
const ANSWERED_ITEM_RE = /^\d+\.\s+✅\s*\S/u;

/** An opening or closing code fence line. A backtick fence's info string has no backtick. */
const FENCE_RE = /^\s*(`{3,}(?=[^`]*$)|~{3,})(.*)$/;

/**
 * AISDLC-1819: empty every line of a fenced block, keeping line numbers. A fence
 * that is never closed is left as text, so a typo cannot hide real questions.
 */
function blankFencedBlocks(content: string): string {
  const lines = content.split('\n');
  let open: { at: number; fence: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]?.match(FENCE_RE);
    if (!m) continue;
    const [, fence = '', rest = ''] = m;
    if (!open) {
      open = { at: i, fence };
    } else if (fence.startsWith(open.fence) && rest.trim() === '') {
      lines.fill('', open.at, i + 1);
      open = null;
    }
  }
  return lines.join('\n');
}

/**
 * Scan the §OQ section of an RFC body for unresolved open questions.
 *
 * Strategy:
 *   1. Find the OQ section heading.
 *   2. Collect text until the next same-level heading.
 *   3. Split into per-question blocks.
 *   4. For each block, check whether a resolution marker is present.
 *
 * Returns an array of unresolved OQ heading strings.
 */
export function findUnresolvedOqs(rfcContent: string): string[] {
  return findUnresolvedOqEntries(rfcContent).map((e) => e.text);
}

/** An open question with its 1-based line in the RFC file. */
export interface UnresolvedOqEntry {
  line: number;
  text: string;
}

/**
 * AISDLC-1320: like `findUnresolvedOqs`, with the file line of each entry.
 *
 * Counting rule: an entry is an open question only when it is a question
 * heading, or a numbered or bold question item directly in the section. A
 * list inside a heading-form question, or under a sub-heading that is not a
 * question, is part of that text and is never counted.
 */
export function findUnresolvedOqEntries(rfcContent: string): UnresolvedOqEntry[] {
  return findOqEntries(rfcContent)
    .filter((e) => !e.resolved)
    .map(({ line, text }) => ({ line, text }));
}

/** An open question of an RFC with whether it carries a resolution marker (AISDLC-1608). */
export interface OqEntry extends UnresolvedOqEntry {
  resolved: boolean;
}

/**
 * AISDLC-1700: the id of a question line without its prefix (`OQ-10.1`,
 * `Q10.1` and `### 10.1` are all `10.1`), or null when it has none.
 */
export function oqId(text: string): string | null {
  const bare = text.replace(/^[\s#*\-✅]+/u, '');
  return bare.match(/^(?:OQ-?|Q)?(\d+(?:\.\d+)*)/i)?.[1] ?? null;
}

/** Every question of the RFC's Open Questions section, resolved or not. */
export function findOqEntries(rfcContent: string): OqEntry[] {
  const text = blankFencedBlocks(rfcContent);
  const sectionMatch = text.match(OQ_SECTION_RE);
  if (!sectionMatch || sectionMatch.index === undefined) return [];

  const headingEnd = sectionMatch.index + sectionMatch[0].length;
  // Line number (1-based) of the Open Questions heading itself.
  const baseLine = text.slice(0, headingEnd).split('\n').length;
  // Grab everything after the OQ heading until the next heading of the same
  // or a shallower level, so `### OQ-n` sub-headings stay inside a `##` section.
  const after = text.slice(headingEnd);
  const level = Math.min(3, sectionMatch[0].match(/^#+/)?.[0].length ?? 2);
  const nextHeadingMatch = after.match(new RegExp(`^#{1,${level}}\\s`, 'm'));
  const oqSectionText = nextHeadingMatch ? after.slice(0, nextHeadingMatch.index) : after;

  type Block = { heading: string; line: number; headingForm: boolean; lines: string[] };
  const lines = oqSectionText.split('\n');
  const blocks: Block[] = [];
  let current: Block | null = null;
  // True under a sub-heading that is not a question: list items there are text.
  let suppress = false;

  lines.forEach((line, i) => {
    const isHeadingLine = /^#{1,6}\s/.test(line);
    const isQuestion = isQuestionHeading(line);
    let starts = false;
    if (isQuestion) {
      if (isHeadingLine) {
        starts = true;
        suppress = false;
      } else {
        starts = !suppress && !current?.headingForm;
      }
    } else if (isHeadingLine) {
      suppress = true;
    }
    if (starts) {
      if (current) blocks.push(current);
      current = { heading: line.trim(), line: baseLine + i, headingForm: isHeadingLine, lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  });
  if (current) blocks.push(current);

  // AISDLC-1700: a section whose only questions are numbered sub-headings of the
  // section itself (`## 10. Open Questions` with `### 10.1 ...`, RFC-0032/0033).
  const sectionNumber = sectionMatch[0].match(/^#+\s+(\d+)\./)?.[1];
  if (blocks.length === 0 && sectionNumber !== undefined) {
    const sub = new RegExp(`^#{3,6}\\s+${sectionNumber}\\.\\d+\\s`);
    let open: Block | null = null;
    lines.forEach((line, i) => {
      if (sub.test(line)) {
        open = { heading: line.trim(), line: baseLine + i, headingForm: true, lines: [] };
        blocks.push(open);
      } else {
        open?.lines.push(line);
      }
    });
  }

  // A resolution marker anywhere in the block (including the heading line)
  // resolves it. RFC-0011's §13 uses inline markers on the heading line
  // (AISDLC-296 inline code-review MAJOR fix).
  return blocks.map((block) => {
    const blockText = [block.heading, ...block.lines].join('\n');
    const resolved =
      ANSWERED_ITEM_RE.test(block.heading) || RESOLUTION_MARKERS.some((re) => re.test(blockText));
    return { line: block.line, text: block.heading, resolved };
  });
}

// ---------------------------------------------------------------------------
// Per-RFC check
// ---------------------------------------------------------------------------

/**
 * Check a single RFC for lifecycle and OQ readiness.
 */
export function checkRfc(input: RfcOqCheckInput): RfcOqCheckResult {
  const content =
    input.rfcContent ??
    (() => {
      if (!existsSync(input.rfcFilePath)) return null;
      try {
        return readFileSync(input.rfcFilePath, 'utf8');
      } catch {
        return null;
      }
    })();

  if (content === null) {
    // RFC file not found — treat as unknown lifecycle, no OQ data.
    return {
      rfcId: input.rfcId,
      lifecycle: 'unknown',
      lifecycleBlocked: false,
      unresolvedOqCount: 0,
      unresolvedOqSample: [],
      rejected: false,
    };
  }

  const lifecycle = extractRfcLifecycle(content);
  const lifecycleBlocked = BLOCKED_LIFECYCLES.has(lifecycle);
  const unresolvedOqEntries = findUnresolvedOqEntries(content);
  const unresolvedOqCount = unresolvedOqEntries.length;
  const unresolvedOqSample = unresolvedOqEntries.slice(0, 5).map((e) => e.text.slice(0, 120));
  const rejected = lifecycleBlocked || unresolvedOqCount > 0;

  return {
    rfcId: input.rfcId,
    lifecycle,
    lifecycleBlocked,
    unresolvedOqCount,
    unresolvedOqSample,
    unresolvedOqEntries,
    rfcFilePath: input.rfcFilePath,
    rejected,
  };
}

// ---------------------------------------------------------------------------
// Main gate
// ---------------------------------------------------------------------------

/**
 * Run the upstream-OQ gate against a backlog task.
 *
 * 1. Extract all RFC references from frontmatter + body.
 * 2. If the task has a `blocked.reason`, skip the gate (manual override).
 * 3. For each RFC reference, check lifecycle + OQ status.
 * 4. Aggregate and return the result.
 */
export function checkUpstreamOqs(input: UpstreamOqCheckInput): UpstreamOqCheckResult {
  // Manual override: operator acknowledged the OQ status.
  const overrideReason = extractBlockedReason(input.frontmatter);
  if (overrideReason) {
    return {
      rejected: false,
      manualOverride: true,
      overrideReason,
      rfcChecks: [],
      events: [],
    };
  }

  // Collect dependencies by kind (AISDLC-311 split semantics).
  // - `requires:` and bare body / `references:` mentions both ENFORCE the
  //   upstream lifecycle + OQ gate (the gate's existing behavior preserved).
  // - `assumes:` is documentation-only: we still resolve + record the RFC
  //   check (so callers can render the design context) but the result NEVER
  //   contributes to `rejected`.
  const fromRequires = extractRfcDependencyList(input.frontmatter, 'requires');
  const fromAssumes = extractRfcDependencyList(input.frontmatter, 'assumes');
  const fromReferences = extractRfcReferences(input.frontmatter);
  const fromBody = extractRfcIdsFromBody(input.body);

  // Build the kind map. `requires:` wins over `reference` (legacy); `assumes:`
  // wins over `reference` so a task that explicitly declares a design-only
  // dependency isn't retroactively blocked by the same RFC also showing up
  // in `references:`. When an RFC appears in BOTH `requires:` and `assumes:`,
  // `requires:` wins (the runtime-code constraint is strictly stronger).
  const kindByRef = new Map<string, 'requires' | 'assumes' | 'reference'>();
  for (const ref of fromReferences) {
    const id = normalizeRfcId(ref);
    kindByRef.set(id, 'reference');
  }
  for (const ref of fromBody) {
    const id = normalizeRfcId(ref);
    if (!kindByRef.has(id)) kindByRef.set(id, 'reference');
  }
  for (const ref of fromAssumes) {
    const id = normalizeRfcId(ref);
    kindByRef.set(id, 'assumes');
  }
  for (const ref of fromRequires) {
    const id = normalizeRfcId(ref);
    kindByRef.set(id, 'requires');
  }

  // Deduplicate the original-form ref list (preferring frontmatter
  // representations) for use as the per-check `rfcRef` event field.
  const allRefs = deduplicate([...fromRequires, ...fromAssumes, ...fromReferences, ...fromBody]);

  if (allRefs.length === 0) {
    return {
      rejected: false,
      manualOverride: false,
      rfcChecks: [],
      events: [],
    };
  }

  const rfcChecks: RfcOqCheckResult[] = [];
  const events: DorRejectedByOpenUpstreamOqEvent[] = [];

  for (const ref of allRefs) {
    const rfcId = normalizeRfcId(ref);
    const rfcFilePath = resolveRfcFilePath(ref, input.workDir) ?? '';
    const kind = kindByRef.get(rfcId) ?? 'reference';

    // When a readRfcFile override is provided (tests), call it with the
    // resolved file path when available, otherwise fall back to the original
    // ref string so test doubles keyed on ref names (e.g. containing
    // 'RFC-9903') still match.
    const rfcContent = input.readRfcFile
      ? (input.readRfcFile(rfcFilePath || ref) ?? undefined)
      : undefined;

    const check = checkRfc({ rfcId, rfcFilePath, rfcContent });
    check.dependencyKind = kind;

    // AISDLC-311 — `assumes:` is documentation-only: the design surface only
    // needs to exist (any of Ready for Review / Signed Off / Implemented).
    // Override the `rejected` field for `assumes:` entries so they never
    // contribute to gate failure. The lifecycle + OQ fields are preserved
    // so callers can render context.
    if (kind === 'assumes') {
      check.rejected = false;
    }

    rfcChecks.push(check);

    if (check.rejected) {
      events.push({
        eventType: 'DorRejectedByOpenUpstreamOq',
        taskId: input.taskId,
        rfcRef: ref,
        openOqCount: check.unresolvedOqCount,
        lifecycleBlocked: check.lifecycleBlocked,
        lifecycle: check.lifecycle,
      });
    }
  }

  const rejected = rfcChecks.some((c) => c.rejected);
  const rejectionSummary = rejected ? buildRejectionSummary(rfcChecks) : undefined;

  return {
    rejected,
    manualOverride: false,
    rfcChecks,
    events,
    rejectionSummary,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeRfcId(ref: string): string {
  // From path: spec/rfcs/RFC-0024-foo.md → RFC-0024
  const match = ref.match(/RFC-(\d{4})/i);
  if (match) return `RFC-${match[1]}`;
  return ref;
}

function deduplicate(refs: string[]): string[] {
  // Deduplicate by normalized RFC id so `spec/rfcs/RFC-0024-foo.md` and
  // `RFC-0024` don't produce two checks for the same RFC.
  const seen = new Map<string, string>();
  for (const ref of refs) {
    const id = normalizeRfcId(ref);
    if (!seen.has(id)) seen.set(id, ref);
  }
  return [...seen.values()];
}

const MAX_LISTED_OQS = 20;

/** `<file>:<line>: <text>` lines for an RFC's open questions, capped at 20. */
export function formatOqEntryLines(c: RfcOqCheckResult): string[] {
  const entries = c.unresolvedOqEntries ?? [];
  const file = c.rfcFilePath || c.rfcId;
  const out = entries
    .slice(0, MAX_LISTED_OQS)
    .map((e) => `${file}:${e.line}: ${e.text.slice(0, 120)}`);
  if (entries.length > MAX_LISTED_OQS) out.push(`and ${entries.length - MAX_LISTED_OQS} more`);
  return out;
}

function buildRejectionSummary(checks: RfcOqCheckResult[]): string {
  const parts: string[] = [];
  for (const c of checks) {
    if (!c.rejected) continue;
    const reasons: string[] = [];
    if (c.lifecycleBlocked) {
      reasons.push(`lifecycle is '${c.lifecycle}' (not Signed Off or Implemented)`);
    }
    if (c.unresolvedOqCount > 0) {
      const listed = formatOqEntryLines(c);
      reasons.push(
        `${c.unresolvedOqCount} unresolved OQ(s):` +
          (listed.length > 0
            ? `\n${listed.map((l) => `  ${l}`).join('\n')}\n`
            : ` ${c.unresolvedOqSample.slice(0, 3).join('; ')}`),
      );
    }
    parts.push(`${c.rfcId}: ${reasons.join('; ')}`);
  }
  return (
    `DoR upstream-OQ gate blocked — referenced RFC(s) have open OQs or are not Signed Off. ` +
    `Resolve these before dispatching: ${parts.join(' | ')}. ` +
    `If the task only relies on the RFC's design and not on its open questions, list the RFC under \`assumes:\` instead of \`requires:\`; \`assumes:\` is not refused on lifecycle or open questions. ` +
    `Override by adding \`blocked.reason\` to the task's frontmatter with an explicit operator note.`
  );
}
