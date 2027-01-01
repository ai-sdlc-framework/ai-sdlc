import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  MAX_EXTENSION_PAGE,
  MAX_EXTENSION_PROBLEMS,
  readExtensionDetail,
  readExtensionPage,
} from './extensions-view.js';

let base: string;
let root: string;

function put(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'extensions-view-')));
  root = path.join(base, 'project');
  mkdirSync(path.join(root, 'backlog'), { recursive: true });
  vi.stubEnv('HOME', path.join(base, 'home'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(base, 'home', '.claude'));
  expect(spawnSync('git', ['init', '-q'], { cwd: root }).status).toBe(0);
  put(path.join(root, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\n---\nReview.');
  put(path.join(root, '.claude', 'rules', 'style.md'), '# style');
  put(path.join(root, '.claude', 'rules', 'ignored.md'), '# ignored');
  put(path.join(root, '.gitignore'), '.claude/rules/ignored.md\n');
  expect(spawnSync('git', ['add', '-A'], { cwd: root }).status).toBe(0);
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(base);
});

const page = (options = {}) => {
  const r = readExtensionPage({ projectRoot: root }, options);
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('readExtensionPage', () => {
  it('filters on the whole list by kind, name and source, ignoring case', () => {
    expect(page().total).toBe(3);
    expect(page({ kind: 'agent' }).items.map((i) => i.name)).toEqual(['reviewer']);
    expect(page({ query: ' STYLE ' }).total).toBe(1);
    expect(page({ query: 'project' }).total).toBe(3);
    expect(page({ query: 'user' }).total).toBe(0);
  });

  it('pages and bounds the limit', () => {
    const first = page({ limit: 2 });
    expect(first).toMatchObject({ total: 3, offset: 0, limit: 2, nextOffset: 2 });
    expect(page({ limit: 2, offset: 2 })).toMatchObject({ nextOffset: null });
    expect(page({ limit: 10_000 }).limit).toBe(MAX_EXTENSION_PAGE);
    expect(page({ limit: 0 }).limit).toBe(1);
  });

  it('marks a file git ignores', () => {
    const ignored = page({ query: 'ignored' }).items[0]!;
    expect(ignored).toMatchObject({ ignored: true, route: 'read-only' });
    expect(page({ query: 'style' }).items[0]!.ignored).toBeUndefined();
  });

  it('cuts the list of problems', () => {
    for (let i = 0; i < MAX_EXTENSION_PROBLEMS + 3; i++) {
      put(path.join(root, '.claude', 'agents', `bad-${i}.md`), '---\nname: x\n');
    }
    const { problems } = page();
    expect(problems).toHaveLength(MAX_EXTENSION_PROBLEMS + 1);
    expect(problems.at(-1)).toBe('3 more problems');
  });

  it('refuses instead of throwing when a read fails', () => {
    const r = readExtensionPage({ projectRoot: root }, {}, () => {
      throw new Error('no runner');
    });
    expect(r).toEqual({ ok: false, reason: 'no runner' });
  });
});

describe('readExtensionDetail', () => {
  it('shows one item of the list and refuses an unknown id', () => {
    const rule = page({ query: 'style' }).items[0]!;
    expect(readExtensionDetail({ projectRoot: root }, 'rule', rule.id)).toMatchObject({
      ok: true,
      text: '# style',
    });
    expect(readExtensionDetail({ projectRoot: root }, 'rule', 'nope').ok).toBe(false);
  });
});
