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

// Directories never searched: build output, coverage, vendored packages, git metadata,
// sibling worktrees and machine-local runtime state (all git-ignored, so `git grep`
// never saw them; reviewer transcripts quote task prompts that name the retired
// advisory), plus the history paths allowed to keep the retired name. Walking the tree
// with node:fs instead of `git grep` keeps the check working in the dependency-PR
// sandbox, which has no `.git` (AISDLC-1483).
const SKIPPED_DIR_NAMES = new Set(['node_modules', 'dist', 'coverage', '.git', '.worktrees']);
const SKIPPED_REL_DIRS = new Set(
  [
    'backlog',
    'spec/rfcs',
    '.ai-sdlc/transcripts',
    '.ai-sdlc/state',
    '.ai-sdlc/memory',
    '.ai-sdlc/review-state',
    '.claude/transcripts',
    '.claude/memory',
  ].map((p) => p.split('/').join(sep)),
);

/** Git-ignored local files: logs and the `.ai-sdlc/state.db*` runtime database. */
const isIgnoredFile = (name: string, rel: string): boolean =>
  name === 'CHANGELOG.md' ||
  name.endsWith('.log') ||
  rel.startsWith(['.ai-sdlc', 'state.db'].join(sep));

/** Repo-relative paths (posix separators) of files whose text contains `needle`. */
function filesContaining(root: string, needle: string): string[] {
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs);
      if (entry.isDirectory()) {
        if (SKIPPED_DIR_NAMES.has(entry.name) || SKIPPED_REL_DIRS.has(rel)) continue;
        walk(abs);
      } else if (entry.isFile() && !isIgnoredFile(entry.name, rel)) {
        if (readFileSync(abs, 'utf8').includes(needle)) hits.push(rel.split(sep).join('/'));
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

  it('walker reports files outside the excluded paths and skips the excluded ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'wcag-retired-'));
    try {
      const put = (rel: string): void => {
        const abs = join(root, ...rel.split('/'));
        mkdirSync(join(abs, '..'), { recursive: true });
        writeFileSync(abs, `mentions ${oldName} here\n`);
      };
      for (const rel of [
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
      ]) {
        put(rel);
      }
      writeFileSync(join(root, 'clean.ts'), 'nothing here\n');
      expect(filesContaining(root, oldName)).toEqual([
        '.ai-sdlc/reviews/t.jsonl',
        'docs/nested/leak.md',
        'spec/schemas/leak.json',
        'src/leak.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
