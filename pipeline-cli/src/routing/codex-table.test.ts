import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCodexTable, MODEL_ROUTING_PATH } from './load-table.js';
import { codexModel, routedModel } from './role-model.js';

const CLAUDE = `apiVersion: ai-sdlc.io/v1alpha1
kind: ModelRouting
metadata:
  name: model-routing
spec:
  strength: [sonnet, opus]
  cells:
    developer:
      '*': { model: opus }
`;

const CODEX = `codex:
  strength: [small, mid, big]
  cells:
    developer:
      '*': { model: mid }
    security-reviewer:
      '*': { model: big }
`;

const GOOD = CLAUDE + CODEX;
const lookup = (text: string | null, role = 'developer') =>
  codexModel(role, { readBaseTable: () => text });

describe('codexModel', () => {
  it('reads the wildcard cell of the Codex table', () => {
    expect(lookup(GOOD)).toEqual({ ok: true, model: 'mid' });
    expect(lookup(GOOD, 'security-reviewer')).toEqual({ ok: true, model: 'big' });
  });

  it.each([
    ['an absent table', null, 'no-table'],
    ['an empty file', '  \n', 'no-table'],
    ['invalid YAML', 'codex: [', 'invalid-yaml'],
    ['no Codex table', CLAUDE, 'no-codex-table'],
    ['a schema violation', `${CLAUDE}codex:\n  cells: {}\n`, 'schema-invalid'],
    [
      'a model outside strength',
      GOOD.replace('model: mid', 'model: other'),
      'model-not-in-strength',
    ],
    [
      'a candidate outside strength',
      GOOD.replace('model: mid', 'model: mid, candidates: [other]'),
      'model-not-in-strength',
    ],
    [
      'a security reviewer below the strongest model',
      GOOD.replace('model: big', 'model: mid'),
      'security-reviewer-not-strongest',
    ],
    [
      'candidates on the security reviewer',
      GOOD.replace('model: big', 'model: big, candidates: [mid]'),
      'security-reviewer-candidates',
    ],
  ])('returns an error and no model for %s', (_name, text, reason) => {
    const result = lookup(text);
    expect(result).toEqual({ ok: false, reason, error: expect.stringContaining(reason) });
    expect(result).not.toHaveProperty('model');
  });

  it.each(['code-reviewer', 'constructor'])('returns no-cell for the role %s', (role) => {
    expect(lookup(GOOD, role)).toEqual({
      ok: false,
      reason: 'no-cell',
      error: expect.stringContaining(role),
    });
  });

  it('reports no-table when the reader throws', () => {
    const readBaseTable = () => {
      throw new Error('boom');
    };
    expect(loadCodexTable({ workDir: '.', readBaseTable })).toEqual({
      ok: false,
      reason: 'no-table',
    });
  });

  it.each([
    ['a security reviewer too weak', CODEX.replace('model: big', 'model: small')],
    ['a schema violation', 'codex: nope\n'],
    ['an unknown key', `${CODEX}  extra: 1\n`],
  ])('leaves the Claude lookup unchanged with %s', (_name, codex) => {
    const readBaseTable = () => CLAUDE + codex;
    expect(codexModel('developer', { readBaseTable }).ok).toBe(false);
    expect(routedModel('developer', { readBaseTable })).toBe('opus');
  });
});

describe('codexModel reads the base ref only', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('ignores an edit in the working tree', () => {
    const work = mkdtempSync(join(tmpdir(), 'codex-table-'));
    dir = work;
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: work,
        stdio: 'ignore',
        env: { ...process.env, GIT_DIR: join(work, '.git'), GIT_WORK_TREE: work },
      });
    mkdirSync(join(work, '.ai-sdlc'));
    writeFileSync(join(work, MODEL_ROUTING_PATH), GOOD);
    git('init', '-q');
    git('add', '-f', MODEL_ROUTING_PATH);
    git('-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--no-gpg-sign', '-m', 'table');
    writeFileSync(join(work, MODEL_ROUTING_PATH), GOOD.replace('model: mid', 'model: small'));

    expect(codexModel('developer', { workDir: work, baseRef: 'HEAD' })).toEqual({
      ok: true,
      model: 'mid',
    });
  });
});
