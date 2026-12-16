/**
 * AISDLC-1640: `related` and `graph` on a backend that answers them itself. Its own file, because
 * the backend registry is per process and another fixture also registers `remote`.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildContextCli } from '../../cli/context.js';
import { removeFixtureDir } from '../../__test-helpers/remove-fixture-dir.js';
import { readKnowledgeGraph, readKnowledgeRelated } from '../read-seam.js';

let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'relation-backend-'));
  mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
  writeFileSync(
    join(root, '.ai-sdlc/context.yaml'),
    'knowledge:\n  backend: remote\n  backendModule: ai-sdlc-fixture-graph-remote\n',
  );
  const pkgDir = join(root, 'node_modules/ai-sdlc-fixture-graph-remote');
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    '{"name":"ai-sdlc-fixture-graph-remote","main":"index.js"}',
  );
  writeFileSync(
    join(pkgDir, 'index.js'),
    `exports.registerKnowledgeBackends = (r) => r.registerKnowledgeBackend('remote', () => ({
      kind: 'remote',
      get: () => null,
      list: () => [],
      related: async (id, opts) => [
        { id: 'z', type: 'relates-to', depth: opts.depth, from: id, direction: 'out' },
      ],
      graph: async (sel) => ({
        nodes: [sel.id, 'z'],
        edges: [{ src: sel.id, type: 'relates-to', dst: 'z' }],
        distance: new Map([[sel.id, 0], ['z', 1]]),
        beyond: 3,
      }),
    }));\n`,
  );
});

afterAll(() => removeFixtureDir(root));

async function run(args: string[]): Promise<{ out: string; err: string }> {
  let out = '';
  let err = '';
  const o = vi.spyOn(process.stdout, 'write').mockImplementation((s) => ((out += s), true));
  const e = vi.spyOn(process.stderr, 'write').mockImplementation((s) => ((err += s), true));
  try {
    await buildContextCli().parseAsync([...args, '--project-dir', root]);
  } finally {
    o.mockRestore();
    e.mockRestore();
  }
  return { out, err };
}

describe('relation reads answered by the backend', () => {
  it('cli-context related and graph print the backend answer', async () => {
    const rel = await run(['related', 'a', '--depth', '1', '--json']);
    expect(rel.err).toBe('');
    expect(JSON.parse(rel.out).related).toEqual([
      { id: 'z', type: 'relates-to', depth: 1, from: 'a', direction: 'out' },
    ]);
    const graph = await run(['graph', 'a', '--format', 'json']);
    expect(graph.err).toBe('');
    expect(JSON.parse(graph.out)).toEqual({
      nodes: ['a', 'z'],
      edges: [{ src: 'a', type: 'relates-to', dst: 'z' }],
    });
  });

  it('the control service reads bound the backend answer', async () => {
    expect((await readKnowledgeRelated(root, 'a', { depth: 99 })).items[0]?.depth).toBe(3);
    const bounded = await readKnowledgeGraph(root, { id: 'a', maxNodes: 1 });
    expect(bounded.nodes).toEqual(['a']);
    expect(bounded.edges).toEqual([]);
    expect(bounded.beyond).toBe(3);
    expect(bounded.hidden).toBe(1);
  });
});
