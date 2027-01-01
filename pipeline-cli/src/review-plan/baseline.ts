/**
 * The baseline checklist: probes every review plan must contain, built by code
 * from the risk map. A planner may add probes and reorder; it cannot remove or
 * alter these.
 *
 * The security probe set follows the checks the security reviewer agent lists:
 * injection, authentication and authorization, secrets, path traversal,
 * server-side request forgery, and unsafe deserialization.
 *
 * Read and trace probes are grouped by file: one probe names the line ranges of several
 * hunks and covers each of them.
 *
 * A file the diff deletes is not in the head commit, so no other probe names it. It gets one
 * `search` probe, which the executor hands the removed text, and which covers its hunks.
 *
 * Probes are deterministic: hunks and files are sorted, and ids derive from
 * those sorted positions, so the same risk map always yields the same baseline.
 *
 * @module review-plan/baseline
 */

import type {
  Baseline,
  Probe,
  ProbeFileRef,
  RiskHunk,
  RiskMapInput,
  SecurityCategory,
  TaskInput,
} from './types.js';
import { languageForPath } from '../review-risk-map/tree-sitter-languages.js';

/** Bump when the checklist changes. Plans built against another version are rejected. */
export const BASELINE_CHECKLIST_VERSION = '4';

export const DEFAULT_TEST_COMMAND = 'pnpm test';

/**
 * The limits on one grouped probe. 600 lines of quoted code stays within the executor's
 * 32 kB per-probe evidence budget, and 10 ranges keeps an answer for each range readable.
 * A single hunk over the line limit gets a probe of its own.
 */
export const MAX_GROUP_HUNKS = 10;
export const MAX_GROUP_LINES = 600;
/** The plan schema's cap on the symbols of one probe target. */
const MAX_GROUP_SYMBOLS = 100;

interface IndexedHunk {
  hunk: RiskHunk;
  /** Position in the id-sorted hunk list; the first one of a group names its probe. */
  index: number;
}

/** Split hunks into groups of one file each, in line order, within the group limits. */
function groupByFile(items: readonly IndexedHunk[]): IndexedHunk[][] {
  const files = new Map<string, IndexedHunk[]>();
  for (const item of items) {
    const own = files.get(item.hunk.file);
    if (own) own.push(item);
    else files.set(item.hunk.file, [item]);
  }
  const groups: IndexedHunk[][] = [];
  for (const own of files.values()) {
    own.sort((a, b) => a.hunk.startLine - b.hunk.startLine || a.index - b.index);
    let group: IndexedHunk[] = [];
    let lines = 0;
    let symbols = 0;
    for (const item of own) {
      const span = Math.max(1, item.hunk.endLine - item.hunk.startLine + 1);
      const named = item.hunk.symbols?.length ?? 0;
      if (
        group.length > 0 &&
        (group.length >= MAX_GROUP_HUNKS ||
          lines + span > MAX_GROUP_LINES ||
          symbols + named > MAX_GROUP_SYMBOLS)
      ) {
        groups.push(group);
        group = [];
        lines = 0;
        symbols = 0;
      }
      group.push(item);
      lines += span;
      symbols += named;
    }
    groups.push(group);
  }
  return groups;
}

export function isHighRisk(hunk: RiskHunk, threshold: number): boolean {
  // Fail closed: a missing, NaN or infinite score is treated as high risk.
  return !hunk.judged || !Number.isFinite(hunk.riskScore) || hunk.riskScore >= threshold;
}

interface SecurityCheck {
  id: string;
  type: 'read' | 'trace';
  question: string;
}

const SECURITY_CHECKS: Record<SecurityCategory, readonly SecurityCheck[]> = {
  authentication: [
    {
      id: 'auth-checks',
      type: 'read',
      question: 'Is an authentication check missing or bypassable in this change?',
    },
    {
      id: 'auth-callers',
      type: 'trace',
      question: 'Do all callers of the changed code reach it only after authentication?',
    },
  ],
  authorization: [
    {
      id: 'privilege-escalation',
      type: 'read',
      question: 'Can this change let a caller act beyond its privileges?',
    },
    {
      id: 'authz-callers',
      type: 'trace',
      question: 'Do all callers of the changed code enforce authorization first?',
    },
  ],
  'input-handling': [
    {
      id: 'injection',
      type: 'read',
      question: 'Is untrusted input reaching a command, query, template, or markup sink unescaped?',
    },
    {
      id: 'ssrf',
      type: 'read',
      question: 'Can a caller control a URL that this code fetches?',
    },
    {
      id: 'deserialization',
      type: 'read',
      question: 'Is untrusted data passed to a parser, eval, or dynamic constructor?',
    },
  ],
  secrets: [
    {
      id: 'hardcoded-secrets',
      type: 'read',
      question: 'Does this change contain a hardcoded key, token, password, or credential?',
    },
  ],
  'shell-or-path': [
    {
      id: 'command-injection',
      type: 'read',
      question: 'Is any input interpolated into a shell command or process argument?',
    },
    {
      id: 'path-traversal',
      type: 'read',
      question: 'Is any input used in a file path without normalisation and containment?',
    },
  ],
  'manifest-or-workflow': [
    {
      id: 'workflow-injection',
      type: 'read',
      question: 'Does this manifest or workflow change run untrusted input or widen permissions?',
    },
    {
      id: 'manifest-secrets',
      type: 'read',
      question: 'Does this manifest or workflow change expose or hardcode a credential?',
    },
  ],
};

/** Exposed for tests and for documentation of the probe set. */
export function securityChecksFor(category: SecurityCategory): readonly SecurityCheck[] {
  // Own keys only: a flag such as 'constructor' must not resolve to an inherited member.
  if (!Object.hasOwn(SECURITY_CHECKS, category))
    throw new BaselineInputError(`unknown security category: ${safeId(String(category))}`);
  return SECURITY_CHECKS[category];
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function range(h: RiskHunk): ProbeFileRef {
  return { path: h.file, startLine: h.startLine, endLine: h.endLine };
}

function safeId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40);
}

function underReferences(file: string, references: readonly string[]): boolean {
  return references.some((r) => {
    const ref = r.replace(/^\.\//, '');
    if (!ref) return false;
    return file === ref || file.startsWith(ref.endsWith('/') ? ref : `${ref}/`);
  });
}

/** Pick the test command from the allowlist: the first entry naming `test`. */
export function pickTestCommand(allowlist: readonly string[]): string | undefined {
  return allowlist.find((c) => /(^|[ :])test($|[ :])/.test(c));
}

const HUNK_ID = /^[A-Za-z0-9._:/#@-]{1,128}$/;
const SYMBOL = /^[A-Za-z_$][A-Za-z0-9_$.#:<>-]{0,199}$/;

/** Thrown when the risk map contains a value the plan schema cannot carry. */
export class BaselineInputError extends Error {}

export interface BuildBaselineOpts {
  riskThreshold: number;
  commandAllowlist: readonly string[];
}

export function buildBaselineProbes(
  riskMap: RiskMapInput,
  task: TaskInput,
  opts: BuildBaselineOpts,
): Baseline {
  const probes: Probe[] = [];
  for (const h of riskMap.hunks) {
    if (!HUNK_ID.test(h.id))
      throw new BaselineInputError(`hunk id outside the plan schema: ${safeId(h.id)}`);
  }
  // Symbols are optional hints; ones the schema cannot carry are dropped.
  const hunks = [...riskMap.hunks]
    .map((h) => (h.symbols ? { ...h, symbols: h.symbols.filter((x) => SYMBOL.test(x)) } : h))
    .sort(byId);

  const deleted = new Set(riskMap.deletedFiles ?? []);
  const present = (path: string): boolean => !deleted.has(path);

  // Per changed source file: its hunks in context and its changed tests.
  const sources = [...riskMap.changedSourceFiles].sort((a, b) => (a.path < b.path ? -1 : 1));
  sources.forEach((src, i) => {
    if (!present(src.path)) return;
    const own = hunks.filter((h) => h.file === src.path);
    const files: ProbeFileRef[] = [
      ...(own.length > 0 ? own.map(range) : [{ path: src.path }]),
      ...src.changedTests
        .filter(present)
        .sort()
        .map((path) => ({ path })),
    ];
    probes.push({
      id: `file-read-${i}`,
      type: 'read',
      target: { files },
      question: src.changedTests.some(present)
        ? 'What does this change do, and do the changed tests exercise it?'
        : 'What does this change do? No test changed for this file; does it need one?',
      covers: own.map((h) => h.id),
      baseline: true,
    });
  });

  // A trace probe asks for callers, which only a file in a parseable language can have.
  const traceable = (h: RiskHunk): boolean => languageForPath(h.file) !== undefined;

  const indexed: IndexedHunk[] = hunks
    .map((hunk, index) => ({ hunk, index }))
    .filter((x) => present(x.hunk.file));
  const ranges = (group: readonly IndexedHunk[]): ProbeFileRef[] => group.map((g) => range(g.hunk));
  const ids = (group: readonly IndexedHunk[]): string[] => group.map((g) => g.hunk.id);

  // High-risk hunks, grouped by file: read them and trace their callers.
  const highRisk = indexed.filter((x) => isHighRisk(x.hunk, opts.riskThreshold));
  for (const group of groupByFile(highRisk)) {
    probes.push({
      id: `hunk-read-${group[0]!.index}`,
      type: 'read',
      target: { files: ranges(group) },
      question:
        'What does each of these high-risk line ranges change, and what could go wrong? Answer for every range.',
      covers: ids(group),
      baseline: true,
    });
  }
  for (const group of groupByFile(highRisk.filter((x) => traceable(x.hunk)))) {
    const symbols = [...new Set(group.flatMap((g) => g.hunk.symbols ?? []))];
    probes.push({
      id: `hunk-trace-${group[0]!.index}`,
      type: 'trace',
      target: { files: ranges(group), ...(symbols.length ? { symbols } : {}) },
      question: 'Who calls the changed code, and do the callers still hold their assumptions?',
      covers: ids(group),
      baseline: true,
    });
  }

  // Security probe set, regardless of ranking, one probe per check and file group.
  const categories = [...new Set(hunks.flatMap((h) => h.flags))].sort();
  for (const cat of categories) {
    const flagged = indexed.filter((x) => x.hunk.flags.includes(cat));
    // An unknown flag is an input the checklist cannot cover: fail closed, never skip it.
    for (const check of securityChecksFor(cat)) {
      const own = check.type === 'trace' ? flagged.filter((x) => traceable(x.hunk)) : flagged;
      for (const group of groupByFile(own)) {
        probes.push({
          id: `sec-${check.id}-${group[0]!.index}`,
          type: check.type,
          target: { files: ranges(group) },
          question: check.question,
          covers: ids(group),
          baseline: true,
        });
      }
    }
  }

  // Tests: run the changed tests and compare criteria with test names and assertions.
  const testFiles = [...new Set(riskMap.changedTestFiles)].filter(present).sort();
  const testCommand = pickTestCommand(opts.commandAllowlist);
  if (testFiles.length > 0 && testCommand) {
    probes.push({
      id: 'tests-run',
      type: 'run',
      target: { command: testCommand, files: testFiles.map((path) => ({ path })) },
      question: 'Do the changed tests pass?',
      covers: [],
      baseline: true,
    });
  }
  const criteria = [...riskMap.criteria].sort(byId);
  const idList = criteria.map((c) => safeId(c.id)).join(', ');
  probes.push({
    id: 'criteria-vs-tests',
    type: 'compare',
    target: {
      files: testFiles.map((path) => ({ path })),
      query: `Compare acceptance criteria (${idList}) with test names and assertions`.slice(0, 500),
    },
    question: 'Does each acceptance criterion have a test whose assertions would fail without it?',
    covers: [],
    baseline: true,
  });

  // One compare per criterion the coverage judgment marked likely uncovered.
  criteria.forEach((c, i) => {
    if (!c.likelyUncovered) return;
    probes.push({
      id: `criterion-uncovered-${i}`,
      type: 'compare',
      target: { query: `Acceptance criterion ${safeId(c.id)} against the change and its tests` },
      question: `Is this acceptance criterion met by the change and covered by a test? ${c.text.slice(0, 300)}`,
      covers: [],
      baseline: true,
    });
  });

  // Scope: files changed outside the task's declared references.
  const outside = [...new Set(riskMap.changedFiles)]
    .filter((f) => present(f) && !underReferences(f, task.references))
    .sort();
  probes.push({
    id: 'scope-search',
    type: 'search',
    target: {
      query: 'Files changed outside the task references',
      ...(outside.length > 0 ? { files: outside.slice(0, 100).map((path) => ({ path })) } : {}),
    },
    question: 'Is each change outside the declared references justified by the task?',
    covers: [],
    baseline: true,
  });

  // One probe for each deleted file, covering all of its hunks.
  [...deleted].sort().forEach((path, i) => {
    const outsideReferences = underReferences(path, task.references)
      ? ''
      : ' The file is outside the declared references: is removing it justified by the task?';
    probes.push({
      id: `deleted-${i}`,
      type: 'search',
      target: {
        files: [{ path }],
        query: 'References to a deleted file and to the names it exported',
      },
      question:
        'This change deletes this file; its removed text is quoted from the merge-base commit. ' +
        'What in the head commit still refers to its path or to a name it exports, and is any ' +
        `check or behaviour lost with it?${outsideReferences}`,
      covers: hunks.filter((h) => h.file === path).map((h) => h.id),
      baseline: true,
    });
  });

  return { version: BASELINE_CHECKLIST_VERSION, probes };
}
