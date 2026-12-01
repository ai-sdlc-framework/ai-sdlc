/**
 * RFC-0018 Phase 5 — WCAG version evolution (AISDLC-469, OQ-7).
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

import {
  WCAG_VERSIONS,
  WCAG_VERSION_NOT_LATEST_DECISION_KIND,
  LATEST_WCAG_VERSION,
  evaluateWcagVersion,
  computeJourneyScopedScores,
  type JourneyContext,
  type JourneyDeclaration,
} from './journey-sa2-router.js';

const schema = JSON.parse(
  readFileSync(new URL('../../spec/schemas/journey.v1.schema.json', import.meta.url), 'utf8'),
) as { properties: { accessibility: { properties: { wcagVersion: { enum: string[] } } } } };

function ctxFor(version: (typeof WCAG_VERSIONS)[number]): JourneyContext {
  const journey: JourneyDeclaration = {
    id: 'j',
    scope: 'soul',
    completionCriteria: { kind: 'terminal-success-state', target: 'done' },
    accessibility: { wcagLevel: 'AAA', wcagVersion: version, conformanceTarget: 100 },
    successMetrics: [],
  } as JourneyDeclaration;
  return {
    journeysBySoul: { s: [journey] },
    workItemTargeting: [{ id: 'T-1', targetedJourneys: ['s/j'] }],
    journeyScores: {},
  } as unknown as JourneyContext;
}

describe('additive wcagVersion enum (AC #1)', () => {
  it('keeps existing versions and appends new W3C Recommendations (3.0 draft excluded, v0.4)', () => {
    expect(WCAG_VERSIONS).toEqual(['2.0', '2.1', '2.2']);
  });
  it('schema enum matches the router list', () => {
    expect(schema.properties.accessibility.properties.wcagVersion.enum).toEqual([...WCAG_VERSIONS]);
  });
});

describe('wcag-version-not-latest Decision (RFC-0018 v0.4 OQ-7 amendment item 2)', () => {
  it('2.2 is the latest version', () => {
    expect(LATEST_WCAG_VERSION).toBe('2.2');
  });
  it.each(['2.0', '2.1'])('emits a low-severity advisory for %s', (v) => {
    const d = evaluateWcagVersion(v);
    expect(d).not.toBeNull();
    expect(d?.kind).toBe(WCAG_VERSION_NOT_LATEST_DECISION_KIND);
    expect(d?.kind).toBe('wcag-version-not-latest');
    expect(d?.severity).toBe('low');
    expect(d?.advisory).toBe(true);
    expect(d?.declaredVersion).toBe(v);
    expect(d?.latestVersion).toBe('2.2');
  });
  it.each(['2.2', '3.0', 'bogus'])('emits nothing for %s', (v) => {
    expect(evaluateWcagVersion(v)).toBeNull();
  });
});

describe('advisory has no scoring impact (AC #3)', () => {
  it('pre-computed scores pass through unchanged for every declared wcagVersion', () => {
    const strip = (r: ReturnType<typeof computeJourneyScopedScores>) => ({
      sa2: r.sa2,
      ck: r.ck,
      er5Elevated: r.er5Elevated,
    });
    const base = strip(computeJourneyScopedScores('T-1', 0.5, 0.5, false, ctxFor('2.2')));
    for (const v of WCAG_VERSIONS) {
      expect(strip(computeJourneyScopedScores('T-1', 0.5, 0.5, false, ctxFor(v)))).toEqual(base);
    }
  });
});

describe('no emission on a scoring pass (RFC-0018 v0.4.1 OQ-7 item 1, AISDLC-1402 AC #3)', () => {
  it.each(WCAG_VERSIONS)(
    'computeJourneyScopedScores returns no advisory for a WCAG %s journey',
    (v) => {
      const r = computeJourneyScopedScores('T-1', 0.5, 0.5, false, ctxFor(v));
      expect(r.routingPath).toBe('single-journey');
      expect(r).not.toHaveProperty('advisories');
    },
  );
});

describe('WCAG 3.0 forward-compat (AC #4, #5)', () => {
  it('emits no advisory for the 3.0 draft (rejected by the schema instead)', () => {
    expect(evaluateWcagVersion('3.0')).toBeNull();
  });
  it('doc publishes the scoring-model shift', () => {
    const doc = readFileSync(
      new URL('../../docs/operations/wcag-version-evolution.md', import.meta.url),
      'utf8',
    );
    expect(doc).toContain('wcag-version-not-latest');
    expect(doc).toContain('scoringModel');
    expect(doc).toMatch(/binary/i);
    expect(doc).toMatch(/graduated/i);
  });
});

// The walk uses node:fs instead of `git grep`, so the check also runs in the dependency-PR
// sandbox, which has no `.git` (AISDLC-1483). Never searched: git metadata and the history
// paths allowed to keep the retired name.
const ALWAYS_SKIPPED_REL_DIRS = ['.git', 'backlog', 'spec/rfcs'];

// Build output, vendored packages, sibling worktrees and machine-local runtime state are
// git-ignored, so `git grep` never saw them (reviewer transcripts quote task prompts that
// name the retired advisory). The directory entries of the root `.gitignore` decide what to
// skip; this list applies only when the root has no `.gitignore`.
const FALLBACK_SKIPPED_DIR_NAMES = ['node_modules', 'dist', 'coverage', '.worktrees'];
const FALLBACK_SKIPPED_REL_DIRS = [
  '.ai-sdlc/transcripts',
  '.ai-sdlc/state',
  '.ai-sdlc/memory',
  '.ai-sdlc/review-state',
  '.claude/transcripts',
  '.claude/memory',
];

interface DirRule {
  negate: boolean;
  /** Matched against the repo-relative posix path when anchored, else the entry name. */
  anchored: boolean;
  re: RegExp;
}

const globToRegExp = (glob: string): RegExp =>
  new RegExp(
    `^${glob
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*')}$`,
  );

/**
 * Directory rules from the root `.gitignore`: entries ending in `/`, with `*` globs and
 * `!` negation; a pattern holding a `/` is anchored to the root, otherwise it matches a
 * directory name at any depth. Returns null when the root has no `.gitignore`.
 */
function gitignoreDirRules(root: string): DirRule[] | null {
  let text: string;
  try {
    text = readFileSync(join(root, '.gitignore'), 'utf8');
  } catch {
    return null;
  }
  const rules: DirRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    const body = negate ? line.slice(1) : line;
    if (!body.endsWith('/')) continue;
    const pattern = body.replace(/^\/+/, '').replace(/\/+$/, '');
    if (pattern === '') continue;
    rules.push({ negate, anchored: pattern.includes('/'), re: globToRegExp(pattern) });
  }
  return rules;
}

function fallbackDirRules(): DirRule[] {
  return [
    ...FALLBACK_SKIPPED_DIR_NAMES.map((n) => ({
      negate: false,
      anchored: false,
      re: globToRegExp(n),
    })),
    ...FALLBACK_SKIPPED_REL_DIRS.map((p) => ({
      negate: false,
      anchored: true,
      re: globToRegExp(p),
    })),
  ];
}

/** Git semantics: the last matching rule wins. */
function isIgnoredDir(rules: DirRule[], name: string, relPosix: string): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.re.test(rule.anchored ? relPosix : name)) ignored = !rule.negate;
  }
  return ignored;
}

/** Git-ignored local files: logs and the `.ai-sdlc/state.db*` runtime database. */
const isIgnoredFile = (name: string, relPosix: string): boolean =>
  name === 'CHANGELOG.md' || name.endsWith('.log') || relPosix.startsWith('.ai-sdlc/state.db');

/** Repo-relative paths (posix separators) of files whose text contains `needle`. */
function filesContaining(root: string, needle: string): string[] {
  const rules = gitignoreDirRules(root) ?? fallbackDirRules();
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).split(sep).join('/');
      if (entry.isDirectory()) {
        if (ALWAYS_SKIPPED_REL_DIRS.includes(rel) || isIgnoredDir(rules, entry.name, rel)) {
          continue;
        }
        walk(abs);
      } else if (entry.isFile() && !isIgnoredFile(entry.name, rel)) {
        if (readFileSync(abs, 'utf8').includes(needle)) hits.push(rel);
      }
    }
  };
  walk(root);
  return hits.sort();
}

describe('old advisory name retired (AISDLC-1401 AC #3)', () => {
  // Built at runtime so this file does not match itself.
  const oldName = ['wcag', 'version', 'superseded'].join('-');

  it('appears only in RFC, changelog and backlog history', () => {
    const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
    expect(filesContaining(repoRoot, oldName)).toEqual([]);
  });

  const withFixture = (files: string[], body: (root: string) => void): void => {
    const root = mkdtempSync(join(tmpdir(), 'wcag-retired-'));
    try {
      for (const rel of files) {
        const abs = join(root, ...rel.split('/'));
        mkdirSync(join(abs, '..'), { recursive: true });
        writeFileSync(abs, `mentions ${oldName} here\n`);
      }
      writeFileSync(join(root, 'clean.ts'), 'nothing here\n');
      body(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it('without a root .gitignore, applies the fallback skip list', () => {
    withFixture(
      [
        'src/leak.ts',
        'docs/nested/leak.md',
        'spec/rfcs/RFC-0018.md',
        'spec/schemas/leak.json',
        'backlog/tasks/t.md',
        'CHANGELOG.md',
        'pkg/CHANGELOG.md',
        'node_modules/x/index.js',
        'pkg/dist/out.js',
        '.git/config',
        '.worktrees/t/src/leak.ts',
        'coverage/lcov-report/index.html',
        '.ai-sdlc/transcripts/T-1/correctness-reviewer.jsonl',
        '.ai-sdlc/state.db',
        'debug.log',
        '.ai-sdlc/reviews/t.jsonl',
        'build/out.js',
      ],
      (root) => {
        expect(filesContaining(root, oldName)).toEqual([
          '.ai-sdlc/reviews/t.jsonl',
          'build/out.js',
          'docs/nested/leak.md',
          'spec/schemas/leak.json',
          'src/leak.ts',
        ]);
      },
    );
  });

  it('honours the directory entries of the root .gitignore instead of the fallback list', () => {
    withFixture(
      [
        'src/leak.ts',
        'spec/rfcs/RFC-0018.md',
        'backlog/tasks/t.md',
        'pkg/CHANGELOG.md',
        '.git/config',
        'build/out.js',
        'pkg/build/out.js',
        'gen-a/out.js',
        '.ai-sdlc/transcripts/T-1/r.jsonl',
        'pkg/.ai-sdlc/transcripts/kept.jsonl',
        'pkg/dist/out.js',
        'keep/dist/kept.js',
        'node_modules/x/index.js',
        'notes.md',
      ],
      (root) => {
        writeFileSync(
          join(root, '.gitignore'),
          [
            '# comment',
            'build/',
            'gen-*/',
            '/.ai-sdlc/transcripts/',
            'dist/',
            '!keep/dist/',
            'notes.md',
            '',
          ].join('\n'),
        );
        // node_modules is not in this .gitignore, so the fallback list no longer applies;
        // notes.md is a file entry, not a directory entry.
        expect(filesContaining(root, oldName)).toEqual([
          'keep/dist/kept.js',
          'node_modules/x/index.js',
          'notes.md',
          'pkg/.ai-sdlc/transcripts/kept.jsonl',
          'src/leak.ts',
        ]);
      },
    );
  });
});
