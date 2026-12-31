import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeFixtureDir } from '../../__test-helpers/remove-fixture-dir.js';
import { buildContextCli } from '../../cli/context.js';
import { hashValue } from '../entry.js';
import {
  INDEX_LOCK_PATH,
  indexState,
  recordRebuildOutcome,
  refreshIndexIfBehind,
} from './freshness.js';
import { rebuildIndex } from './service.js';

const BIN = fileURLToPath(new URL('../../../bin/cli-context.mjs', import.meta.url));
const INDEX = '.ai-sdlc/context-index.db';

let root: string;
afterEach(() => {
  if (root) removeFixtureDir(root);
  root = '';
});

function add(id: string, value: string): void {
  const p = join(root, '.ai-sdlc/knowledge/systems', `${id}.md`);
  mkdirSync(dirname(p), { recursive: true });
  const fields = {
    id,
    trunk: 'systems',
    type: 'fact',
    value,
    confidence: 0.7,
    authority: 'inferred',
    scope: 'internal',
    source: `src/${id}.ts`,
    observed: '2026-10-09',
    decay: 'durable',
    relations: [],
    contentHash: hashValue(value),
  };
  writeFileSync(p, `---\n${JSON.stringify(fields)}\n---\n`);
}

function project(): void {
  root = mkdtempSync(join(tmpdir(), 'freshness-'));
}

function query(text: string): string[] {
  const res = spawnSync(process.execPath, [BIN, 'query', text, '--project-dir', root], {
    encoding: 'utf-8',
  });
  return (JSON.parse(res.stdout) as { results: { id: string }[] }).results.map((h) => h.id);
}

const rebuilt = () =>
  vi.waitFor(() => expect(indexState(root)).toBe('current'), { timeout: 30_000, interval: 100 });

describe('the files backend keeps its index current (AISDLC-1925)', () => {
  it('returns an entry added after the index was built, with no manual command', async () => {
    project();
    add('first-entry', 'walrus ledger rotation');
    await rebuildIndex(root);
    add('second-entry', 'pelican archive retention');
    expect(indexState(root)).toBe('behind');
    query('pelican archive retention');
    await rebuilt();
    expect(query('pelican archive retention')).toContain('second-entry');
  }, 60_000);

  it('starts a rebuild on the first session-start run and returns inside the deadline', async () => {
    project();
    add('first-entry', 'walrus ledger rotation');
    const { surface } = createRequire(import.meta.url)(
      '../../../../ai-sdlc-plugin/hooks/lib/context-surface.js',
    ) as { surface: (...args: unknown[]) => unknown };
    const env = { PIPELINE_CLI_BIN: dirname(BIN), AI_SDLC_CONTEXT_ROLE: 'planner' };
    const started = Date.now();
    surface('sessionStart', { session_id: 's1' }, env, root);
    // The hook's own query deadline is 4 seconds.
    expect(Date.now() - started).toBeLessThan(4000);
    await rebuilt();
    expect(query('walrus ledger rotation')).toContain('first-entry');
  }, 60_000);

  it('after a compaction returns what the summary lost and not what it kept (AISDLC-1926)', async () => {
    project();
    add('kept-entry', 'walrus ledger rotation');
    add('lost-entry', 'pelican archive retention');
    mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(root, '.ai-sdlc/context-profiles.yaml'),
      'profiles:\n  planner:\n    moments: [compaction]\n    minScore: 0\n',
    );
    await rebuildIndex(root);
    const load = spawnSync(
      process.execPath,
      [BIN, 'query', 'walrus pelican', '--session', 's1', '--project-dir', root],
      { encoding: 'utf-8' },
    );
    expect(load.stdout).toContain('kept-entry');
    expect(load.stdout).toContain('lost-entry');
    const { surface } = createRequire(import.meta.url)(
      '../../../../ai-sdlc-plugin/hooks/lib/context-surface.js',
    ) as {
      surface: (...args: unknown[]) => { hookSpecificOutput: { additionalContext: string } };
    };
    const out = surface(
      'compaction',
      {
        session_id: 's1',
        source: 'compact',
        summary: 'We kept walrus ledger rotation and were looking at pelican things.',
      },
      { PIPELINE_CLI_BIN: dirname(BIN), AI_SDLC_CONTEXT_ROLE: 'planner' },
      root,
    );
    expect(out.hookSpecificOutput.additionalContext).toContain('lost-entry');
    expect(out.hookSpecificOutput.additionalContext).not.toContain('kept-entry');
  }, 60_000);

  it('does not rebuild an index that is up to date', async () => {
    project();
    add('first-entry', 'walrus ledger rotation');
    await rebuildIndex(root);
    const launch = vi.fn();
    expect(refreshIndexIfBehind(root, launch)).toEqual({ state: 'current', started: false });
    expect(launch).not.toHaveBeenCalled();
  });

  it('notices a changed entry, a new decision event, and an index with no fingerprint', async () => {
    project();
    add('first-entry', 'walrus ledger rotation');
    await rebuildIndex(root);
    utimesSync(join(root, '.ai-sdlc/knowledge/systems/first-entry.md'), new Date(), new Date(0));
    expect(indexState(root)).toBe('behind');
    await rebuildIndex(root);
    const events = join(root, '.ai-sdlc/_decisions/events');
    mkdirSync(events, { recursive: true });
    writeFileSync(join(events, 'one.json'), '{}');
    expect(indexState(root)).toBe('behind');
    writeFileSync(join(root, INDEX), 'not a database');
    expect(indexState(root)).toBe('behind');
  });

  it('launches once, and reports a failed rebuild before retrying it', () => {
    project();
    expect(refreshIndexIfBehind(root, vi.fn())).toEqual({ state: 'current', started: false });
    add('first-entry', 'walrus ledger rotation');
    const launch = vi.fn();
    expect(refreshIndexIfBehind(root, launch)).toMatchObject({ state: 'missing', started: true });
    expect(refreshIndexIfBehind(root, launch)).toMatchObject({ started: false });
    expect(launch).toHaveBeenCalledTimes(1);
    recordRebuildOutcome(root, 'disk full');
    expect(refreshIndexIfBehind(root, launch)).toMatchObject({
      started: false,
      lastError: 'disk full',
    });
    utimesSync(join(root, INDEX_LOCK_PATH), new Date(0), new Date(0));
    expect(refreshIndexIfBehind(root, launch)).toMatchObject({
      started: true,
      lastError: 'disk full',
    });
    recordRebuildOutcome(root);
    expect(existsSync(join(root, INDEX_LOCK_PATH))).toBe(false);
  });

  it('records the outcome of the index command and leaves no half-built file', async () => {
    project();
    add('first-entry', 'walrus ledger rotation');
    writeFileSync(join(root, '.ai-sdlc/context.yaml'), 'retrieval:\n  embedder: nope\n');
    const out = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await buildContextCli(['index', '--project-dir', root]).parseAsync();
    out.mockRestore();
    process.exitCode = 0;
    expect(readFileSync(join(root, INDEX_LOCK_PATH), 'utf-8')).toContain('nope');
    expect(existsSync(join(root, INDEX))).toBe(false);
  });

  it('leaves other backends to their sync', () => {
    project();
    writeFileSync(join(root, 'package.json'), '{}');
    mkdirSync(join(root, '.ai-sdlc'));
    writeFileSync(join(root, '.ai-sdlc/context.yaml'), 'knowledge:\n  backend: remote\n');
    expect(refreshIndexIfBehind(root, vi.fn())).toBeNull();
  });
});
