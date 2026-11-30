/**
 * `cli-context create`, `list` and `get` (AISDLC-1470): every read and write goes through the
 * configured KnowledgeStore, so a non-files backend sees them all.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContextCli, filterEntries, parseCreateInput } from './context.js';
import {
  registerKnowledgeBackend,
  type StoredEntry,
  type WriteResult,
} from '../knowledge/knowledge-store.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let dir: string;
// An agent session: entries are agent-written, so the OQ-3 caps apply.
beforeEach(() => vi.stubEnv('AI_SDLC_ACTIVE_TASK_ID', 'AISDLC-1470'));
afterEach(() => {
  removeFixtureDir(dir);
  process.exitCode = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function fields(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    trunk: 'process',
    type: 'fact',
    value: `value of ${id}`,
    confidence: 0.7,
    authority: 'inferred',
    scope: 'internal',
    source: 'test',
    observed: '2026-11-29',
    decay: 'durable',
    relations: [],
    reverify: 'run the test',
    ...over,
  };
}

async function run(args: string[], input?: string) {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => !!out.push(String(c)));
  vi.spyOn(process.stderr, 'write').mockImplementation((c) => !!err.push(String(c)));
  const extra: string[] = [];
  if (input !== undefined) {
    const file = join(dir, `input-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(file, input);
    extra.push('--input', file);
  }
  try {
    await buildContextCli([...args, ...extra, '--project-dir', dir])
      .exitProcess(false)
      .fail(false)
      .parseAsync();
  } finally {
    vi.restoreAllMocks();
  }
  return { out: out.join(''), err: err.join('') };
}

const entry = (id: string, over: Record<string, unknown> = {}, body = 'Body.\n') =>
  JSON.stringify({ fields: fields(id, over), body });

describe('cli-context create (files backend)', () => {
  it('creates an entry, filling contentHash, and prints the WriteResult', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    const { out } = await run(['create'], entry('fact-a'));
    const r = JSON.parse(out) as WriteResult;
    expect(r).toMatchObject({ id: 'fact-a', created: true, status: 'applied' });
    expect(r.path).toBe(join('process', 'fact-a.md'));
    expect(process.exitCode ?? 0).toBe(0);
    const text = readFileSync(join(dir, '.ai-sdlc/knowledge/process/fact-a.md'), 'utf-8');
    expect(text).toContain('contentHash:');
    expect(text).toContain('writtenBy: agent');
    await run(['validate']);
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('routes a protected entry to the protected root', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    await run(['create'], entry('secret', { scope: 'protected', trunk: 'memory' }));
    expect(existsSync(join(dir, '.ai-sdlc/knowledge-protected/memory/secret.md'))).toBe(true);
    expect(existsSync(join(dir, '.ai-sdlc/knowledge/memory/secret.md'))).toBe(false);
  });

  it('rejects an invalid entry without writing and exits 1', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    const { out } = await run(['create'], entry('bad', { authority: 'canonical', trunk: 'nope' }));
    const r = JSON.parse(out) as WriteResult;
    expect(r.status).toBe('rejected');
    expect(r.reason).toMatch(/invalid entry: .*unknown trunk 'nope'/);
    expect(r.reason).toMatch(/authority 'inferred'/);
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(dir, '.ai-sdlc/knowledge'))).toBe(false);
  });

  it('rejects a second create of the same entry (store rejection exits 1)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    await run(['create'], entry('dup'));
    const { out } = await run(['create'], entry('dup'));
    expect(JSON.parse(out)).toMatchObject({ status: 'rejected', created: false });
    expect(process.exitCode).toBe(1);
  });

  it('rejects malformed JSON and a wrong shape', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    const bad = JSON.parse((await run(['create'], '{not json')).out) as WriteResult;
    expect(bad.status).toBe('rejected');
    expect(bad.reason).toMatch(/^malformed input: /);
    expect(process.exitCode).toBe(1);
    expect(() => parseCreateInput('[]')).toThrow(/JSON object/);
    expect(() => parseCreateInput('{"fields":[]}')).toThrow(/'fields' object/);
    expect(() => parseCreateInput('{"fields":{},"body":3}')).toThrow(/'body' must be a string/);
    expect(parseCreateInput('{"fields":{"id":"x"}}')).toEqual({ fields: { id: 'x' }, body: '' });
  });
});

describe('cli-context list and get (files backend)', () => {
  async function seed(): Promise<void> {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    await run(['create'], entry('p-fact'));
    await run(['create'], entry('p-rule', { type: 'constraint' }));
    await run(['create'], entry('s-fact', { trunk: 'systems' }));
    await run(['create'], entry('hidden', { scope: 'protected', trunk: 'memory' }));
    await run(['create'], entry('old', { status: 'superseded' }));
  }

  const ids = async (args: string[]): Promise<string[]> =>
    (JSON.parse((await run(['list', '--json', ...args])).out) as { id: string }[])
      .map((e) => e.id)
      .sort();

  it('lists tracked entries by default and filters by root', async () => {
    await seed();
    expect(await ids([])).toEqual(['old', 'p-fact', 'p-rule', 's-fact']);
    expect(await ids(['--scope', 'protected'])).toEqual(['hidden']);
    expect(await ids(['--scope', 'all'])).toEqual(['hidden', 'old', 'p-fact', 'p-rule', 's-fact']);
  });

  it('filters by trunk, type, status and authority', async () => {
    await seed();
    expect(await ids(['--trunk', 'systems'])).toEqual(['s-fact']);
    expect(await ids(['--type', 'constraint'])).toEqual(['p-rule']);
    expect(await ids(['--status', 'active'])).toEqual(['p-fact', 'p-rule', 's-fact']);
    expect(await ids(['--status', 'superseded'])).toEqual(['old']);
    expect(await ids(['--authority', 'inferred', '--trunk', 'process'])).toEqual([
      'old',
      'p-fact',
      'p-rule',
    ]);
    expect(await ids(['--authority', 'canonical'])).toEqual([]);
  });

  it('prints one tab-separated line per entry without --json', async () => {
    await seed();
    const { out } = await run(['list', '--trunk', 'systems']);
    expect(out).toBe('s-fact\ttracked\tsystems\tfact\tinferred\tactive\n');
  });

  it('gets one entry as JSON or as an entry file, and fails on an unknown id', async () => {
    await seed();
    const got = JSON.parse((await run(['get', 'hidden', '--json'])).out) as {
      id: string;
      scope: string;
      fields: Record<string, unknown>;
      body: string;
    };
    expect(got).toMatchObject({ id: 'hidden', scope: 'protected', body: 'Body.\n' });
    expect(got.fields.value).toBe('value of hidden');
    const text = (await run(['get', 'p-fact'])).out;
    expect(text).toMatch(/^---\n/);
    expect(text).toContain('id: p-fact');
    expect(process.exitCode ?? 0).toBe(0);
    const miss = await run(['get', 'nope', '--json']);
    expect(miss.out).toBe('');
    expect(miss.err).toBe("error: no knowledge entry with id 'nope'\n");
    expect(process.exitCode).toBe(1);
  });
});

describe('filterEntries', () => {
  const e = (f: Record<string, unknown>): StoredEntry => ({
    fields: f,
    body: '',
    scope: 'tracked',
    path: 'x.md',
  });

  it('treats a missing status as active and applies every filter', () => {
    const a = e({ id: 'a', trunk: 't', type: 'fact', authority: 'inferred' });
    const b = e({
      id: 'b',
      trunk: 't',
      type: 'fact',
      authority: 'canonical',
      status: 'superseded',
    });
    expect(filterEntries([a, b], {})).toEqual([a, b]);
    expect(filterEntries([a, b], { status: 'active' })).toEqual([a]);
    expect(filterEntries([a, b], { status: 'superseded', authority: 'canonical' })).toEqual([b]);
    expect(filterEntries([a, b], { trunk: 'other' })).toEqual([]);
  });
});

describe('cli-context create, list and get on a registered non-files backend', () => {
  it('reach the backend and never touch the knowledge roots on disk', async () => {
    dir = mkdtempSync(join(tmpdir(), 'cli-context-entries-'));
    const calls: string[] = [];
    const stored: StoredEntry[] = [
      { fields: fields('remote-t'), body: '', scope: 'tracked', path: 'r/t', version: 'v1' },
      {
        fields: fields('remote-p', { scope: 'protected' }),
        body: '',
        scope: 'protected',
        path: 'r/p',
      },
    ];
    registerKnowledgeBackend('fake-1470', () => ({
      kind: 'fake-1470',
      get: (id) => (calls.push(`get:${id}`), stored.find((s) => s.fields.id === id) ?? null),
      list: (scope) => {
        calls.push(`list:${String(scope)}`);
        return scope === 'all' ? stored : stored.filter((s) => s.scope === scope);
      },
      listRaw: () => [],
      create: async (en, o) => {
        calls.push(`create:${String(en.fields.id)}:${o.scope}`);
        return {
          id: String(en.fields.id),
          path: 'remote/path',
          created: true,
          status: 'applied',
          version: 'v2',
        };
      },
      write: async (id) => ({ id, path: '', created: false, status: 'rejected', reason: 'n/a' }),
    }));
    mkdirSync(join(dir, '.ai-sdlc'));
    writeFileSync(join(dir, '.ai-sdlc/context.yaml'), 'knowledge:\n  backend: fake-1470\n');

    const created = JSON.parse((await run(['create'], entry('new-one'))).out) as WriteResult;
    expect(created).toEqual({
      id: 'new-one',
      path: 'remote/path',
      created: true,
      status: 'applied',
      version: 'v2',
    });
    const listed = JSON.parse((await run(['list', '--json', '--scope', 'all'])).out) as {
      id: string;
      version?: string;
    }[];
    expect(listed.map((l) => l.id)).toEqual(['remote-t', 'remote-p']);
    expect(listed[0].version).toBe('v1');
    const got = JSON.parse((await run(['get', 'remote-p', '--json'])).out) as { scope: string };
    expect(got.scope).toBe('protected');
    expect(process.exitCode ?? 0).toBe(0);

    expect(calls).toEqual(['create:new-one:tracked', 'list:all', 'get:remote-p']);
    expect(existsSync(join(dir, '.ai-sdlc/knowledge'))).toBe(false);
    expect(existsSync(join(dir, '.ai-sdlc/knowledge-protected'))).toBe(false);
  });
});
