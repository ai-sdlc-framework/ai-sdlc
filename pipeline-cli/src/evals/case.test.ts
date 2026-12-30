import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadCase, loadCases, selectSubset, tagQuarantined, validateCaseSpec } from './case.js';
import { isAgentShaping, matchesPath } from './paths.js';
import { caseYaml, writeCase } from '../__test-helpers/eval-fixtures.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'eval-case-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('case.yaml validation', () => {
  it('loads a valid case with its task references', () => {
    const c = loadCase(writeCase(root, 'a'));
    expect(c.id).toBe('a');
    expect(c.references).toEqual(['pipeline-cli/src/x/']);
  });

  it.each([
    [{ baseSha: 'nope' }, 'baseSha'],
    [{ budgetUsd: 0 }, 'budgetUsd'],
    [{ tags: ['silver'] }, 'tags.0'],
    [{ expect: { maxFiles: 0 } }, 'expect.maxFiles'],
    [{ surprise: 1 }, 'surprise'],
    [{ origin: undefined }, 'origin'],
  ])('refuses %j naming %s', (patch, field) => {
    const dir = writeCase(root, 'a', patch);
    expect(() => loadCase(dir)).toThrow(`${field}: `);
  });

  it('reports the root for a non-object document', () => {
    expect(validateCaseSpec(null)[0]).toMatch(/^\(root\): /);
  });

  it('refuses a mismatched id, bad YAML and missing files', () => {
    expect(() => loadCase(writeCase(root, 'a', { id: 'b' }))).toThrow('id: must equal');
    const bad = writeCase(root, 'c');
    writeFileSync(path.join(bad, 'case.yaml'), 'id: [');
    expect(() => loadCase(bad)).toThrow('not valid YAML');
    rmSync(path.join(bad, 'task.md'));
    expect(() => loadCase(bad)).toThrow('task.md is missing');
    rmSync(path.join(bad, 'case.yaml'));
    expect(() => loadCase(bad)).toThrow('case.yaml is missing');
  });

  it('reads no cases from a missing directory and no references from a bare task', () => {
    expect(loadCases(path.join(root, 'none'))).toEqual([]);
    const dir = writeCase(root, 'a');
    writeFileSync(path.join(dir, 'task.md'), 'no frontmatter\n');
    expect(loadCases(root)[0]!.references).toEqual([]);
  });
});

describe('selection', () => {
  it('returns only the cases whose paths match', () => {
    writeCase(root, 'agents', { paths: ['ai-sdlc-plugin/agents/**'] });
    writeCase(root, 'hooks', { paths: ['ai-sdlc-plugin/hooks'] });
    writeCase(root, 'root', { paths: ['CLAUDE.md'] });
    const cases = loadCases(root);
    const ids = (changed: string[]) => selectSubset(cases, changed).map((c) => c.id);
    expect(ids(['ai-sdlc-plugin/agents/developer.md'])).toEqual(['agents']);
    expect(ids(['ai-sdlc-plugin/hooks/a.js', './CLAUDE.md'])).toEqual(['hooks', 'root']);
    expect(ids(['README.md'])).toEqual([]);
  });

  it('matches paths and agent-shaping files', () => {
    expect(matchesPath('a/b.ts', 'a/')).toBe(true);
    expect(matchesPath('ab/c.ts', 'a')).toBe(false);
    expect(isAgentShaping('ai-sdlc-plugin/skills/x/SKILL.md')).toBe(true);
    expect(isAgentShaping('pipeline-cli/src/x.ts')).toBe(false);
  });
});

describe('tagQuarantined', () => {
  const tagged = (yaml: string) => {
    const dir = path.join(root, 'a');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'case.yaml'), yaml);
    writeFileSync(path.join(dir, 'task.md'), 'x\n');
    const c = loadCase(dir);
    tagQuarantined(c);
    tagQuarantined(c);
    expect(loadCase(dir).tags).toEqual(['mined', 'quarantined']);
    return readFileSync(path.join(dir, 'case.yaml'), 'utf8');
  };
  const base = caseYaml('a').replace(/tags:.*\n/, '');

  it('edits a flow list and keeps comments elsewhere', () => {
    const out = tagged(`# keep\n${base}tags: [mined] # note\n`);
    expect(out).toContain('# keep');
    expect(out).toContain('tags: [mined, quarantined]');
  });

  it('edits a block list', () => {
    expect(tagged(`tags:\n  - mined\n${base}`)).toContain('tags: [mined, quarantined]');
  });

  it.each([
    'tags:\n  - mined\n  # why\n',
    'tags:\n\n  # why\n\n  - mined\n',
    'tags: # note\r\n  - mined\r\n\r\n',
  ])('edits a block list holding comment or blank lines: %j', (tags) => {
    expect(tagged(`${tags}${base}`)).toContain('tags: [mined, quarantined]');
  });

  it('rewrites the document when the in-place edit would not parse', () => {
    tagged(`${base}tags: [ # a ] bracket\n  mined]\n`);
  });

  it('rewrites the document when the tags line has another form', () => {
    tagged(`${base}"tags": [mined]\n`);
  });
});
