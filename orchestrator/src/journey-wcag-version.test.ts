/**
 * RFC-0018 Phase 5 — WCAG version evolution (AISDLC-469, OQ-7).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

describe('runtime wiring through computeJourneyScopedScores (AC #2)', () => {
  it.each(['2.0', '2.1'] as const)('surfaces the advisory for a targeted WCAG %s journey', (v) => {
    const r = computeJourneyScopedScores('T-1', 0.5, 0.5, false, ctxFor(v));
    expect(r.advisories).toHaveLength(1);
    expect(r.advisories[0].kind).toBe('wcag-version-not-latest');
    expect(r.advisories[0].severity).toBe('low');
  });
  it('surfaces no advisory for the latest version or untargeted items', () => {
    expect(computeJourneyScopedScores('T-1', 0.5, 0.5, false, ctxFor('2.2')).advisories).toEqual(
      [],
    );
    expect(computeJourneyScopedScores('T-9', 0.5, 0.5, false, ctxFor('2.0')).advisories).toEqual(
      [],
    );
  });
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

describe('old advisory name retired (AISDLC-1401 AC #3)', () => {
  it('appears only in RFC, changelog and backlog history', () => {
    // Built at runtime so this file does not match itself.
    const oldName = ['wcag', 'version', 'superseded'].join('-');
    const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
    let hits = '';
    try {
      hits = execFileSync(
        'git',
        [
          'grep',
          '-l',
          '--fixed-strings',
          oldName,
          '--',
          '.',
          ':(exclude)spec/rfcs/**',
          ':(exclude)**/CHANGELOG.md',
          ':(exclude)CHANGELOG.md',
          ':(exclude)backlog/**',
        ],
        { cwd: repoRoot, encoding: 'utf8' },
      );
    } catch (err) {
      // git grep exits 1 when nothing matches.
      if ((err as { status?: number }).status !== 1) throw err;
    }
    expect(hits.trim()).toBe('');
  });
});
