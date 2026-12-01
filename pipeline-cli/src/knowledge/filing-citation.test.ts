import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { citesAnyEntry, indexedEntryIds, knowledgeCitationWarning } from './filing-citation.js';

/** Write a retrieval index holding `ids` at the default path under `root`. */
function writeIndex(root: string, ids: string[], rel = '.ai-sdlc/context-index.db'): void {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  const db = new Database(path);
  db.exec('CREATE TABLE entries (id TEXT PRIMARY KEY)');
  const ins = db.prepare('INSERT INTO entries VALUES (?)');
  for (const id of ids) ins.run(id);
  db.close();
}

describe('filing citation warning (AISDLC-1495)', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'filing-citation-'));
  });
  afterEach(() => removeFixtureDir(root));

  it('warns, naming the file, when the index has entries and the text cites none', () => {
    writeIndex(root, ['decision-dec-0001', 'rfc-rfc-0053']);
    const w = knowledgeCitationWarning(root, 'backlog/tasks/X-1 - t.md', '## Context\nnone\n');
    expect(w).toContain('backlog/tasks/X-1 - t.md');
    expect(w).toContain('cli-context');
    expect(w?.split('\n')).toHaveLength(1);
  });

  it('does not warn when an entry id is cited', () => {
    writeIndex(root, ['decision-dec-0001', 'rfc-rfc-0053']);
    expect(knowledgeCitationWarning(root, 'f.md', '## Context\n- rfc-rfc-0053\n')).toBeNull();
  });

  it('does not warn when the index is empty or missing', () => {
    expect(knowledgeCitationWarning(root, 'f.md', 'text')).toBeNull();
    writeIndex(root, []);
    expect(knowledgeCitationWarning(root, 'f.md', 'text')).toBeNull();
  });

  it('never throws on an unreadable index; returns no ids', () => {
    mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(root, '.ai-sdlc/context-index.db'), 'not a database');
    expect(indexedEntryIds(root)).toEqual([]);
    expect(knowledgeCitationWarning(root, 'f.md', 'text')).toBeNull();
  });

  it('reads a configured index path and skips a non-sqlite adapter', () => {
    writeIndex(root, ['task-x-1'], 'custom/idx.db');
    mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(root, '.ai-sdlc/context.yaml'),
      'retrieval:\n  adapter: sqlite\n  indexPath: custom/idx.db\n',
    );
    expect(indexedEntryIds(root)).toEqual(['task-x-1']);
    writeFileSync(join(root, '.ai-sdlc/context.yaml'), 'retrieval:\n  adapter: enterprise\n');
    expect(indexedEntryIds(root)).toEqual([]);
  });

  it('matches whole ids only', () => {
    expect(citesAnyEntry('see task-x-10.', ['task-x-1'])).toBe(false);
    expect(citesAnyEntry('see `task-x-1`.', ['task-x-1'])).toBe(true);
    expect(citesAnyEntry('id a.b', ['a.b'])).toBe(true);
    expect(citesAnyEntry('id axb', ['a.b'])).toBe(false);
  });
});
