/** `cli-context create --propose` sends an unknown type to the proposal route (AISDLC-1539.5). */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildContextCli, unknownTerms } from './context.js';
import { DEFAULT_ONTOLOGY, serializeOntology } from '../knowledge/ontology.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let dir: string;
afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(dir);
  process.exitCode = 0;
});

const ENTRY = {
  fields: {
    id: 'k-1',
    trunk: 'engineering',
    type: 'gizmo',
    value: 'A gizmo fact',
    confidence: 0.7,
    band: 'working',
    authority: 'inferred',
    scope: 'internal',
    source: 'test',
    observed: '2026-01-01',
    decay: 'durable',
    relations: [],
    reverify: 'rerun the test',
  },
  body: '',
};

async function run(bands: string, extra: string[]): Promise<{ out: string[]; code: number }> {
  dir = mkdtempSync(join(tmpdir(), 'ctx-propose-'));
  const tracked = join(dir, '.ai-sdlc/knowledge');
  mkdirSync(tracked, { recursive: true });
  writeFileSync(
    join(tracked, 'ontology.yaml'),
    `${serializeOntology(DEFAULT_ONTOLOGY)}proposals:\n  bands: ${bands}\n`,
  );
  const input = join(dir, 'in.json');
  const entry = { ...ENTRY, fields: { ...ENTRY.fields } };
  if (!DEFAULT_ONTOLOGY.trunks.includes('engineering'))
    entry.fields.trunk = DEFAULT_ONTOLOGY.trunks[0]!;
  writeFileSync(input, JSON.stringify(entry));
  const out: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => !!out.push(String(c)));
  await buildContextCli(['create', '--input', input, '--project-dir', dir, ...extra]).parseAsync();
  return { out, code: Number(process.exitCode ?? 0) };
}

const flags = ['--propose', '--definition', 'A small widget', '--example', 'the gizmo of x'];

describe('cli-context create --propose', () => {
  it('refuses an unknown type without --propose', async () => {
    const r = await run('{ upper: 0.1, lower: 0.05 }', []);
    expect(r.out.join('')).toContain("unknown entry type 'gizmo'");
    expect(r.code).toBe(1);
  });

  it('creates the type and then writes the entry', async () => {
    const r = await run('{ upper: 0.1, lower: 0.05 }', flags);
    const lines = r.out.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ proposed: 'type', outcome: 'created', band: 'upper' });
    expect(lines[1]).toMatchObject({ id: 'k-1', status: 'applied' });
    expect(r.code).toBe(0);
  });

  it('holds a pending proposal and does not write the entry', async () => {
    const r = await run('{ upper: 1.0, lower: 0.05 }', flags);
    const lines = r.out.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ proposed: 'type', outcome: 'pending', band: 'middle' });
    expect(lines[1]!.reason).toMatch(/pending.*entry not written/);
    expect(r.code).toBe(1);
  });

  it('drops a low-scoring proposal and does not write the entry', async () => {
    const r = await run('{ upper: 1.0, lower: 0.99 }', flags);
    const lines = r.out.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ outcome: 'dropped', band: 'lower' });
    expect(lines[1]!.reason).toMatch(/dropped.*entry not written/);
    expect(r.code).toBe(1);
  });

  it('refuses a proposal with no definition or example', async () => {
    const r = await run('{ upper: 0.1, lower: 0.05 }', ['--propose']);
    expect(JSON.parse(r.out[0]!)).toMatchObject({ outcome: 'refused' });
    expect(r.code).toBe(1);
  });
});

describe('unknownTerms', () => {
  it('names unknown types, trunks and relations once each', () => {
    const o = { entryTypes: ['fact'], trunks: ['t'], relations: ['r'] };
    expect(
      unknownTerms(
        { type: 'x', trunk: 'y', relations: [{ type: 'z' }, { type: 'z' }, { type: 'r' }] },
        o,
      ),
    ).toEqual([
      { kind: 'type', name: 'x' },
      { kind: 'trunk', name: 'y' },
      { kind: 'relation', name: 'z' },
    ]);
    expect(unknownTerms({ type: 'fact' }, o)).toEqual([]);
  });
});
