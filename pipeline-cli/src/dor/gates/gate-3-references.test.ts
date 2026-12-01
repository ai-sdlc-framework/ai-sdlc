import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateGate3 } from './gate-3-references.js';
import { fileExistenceResolver } from '../resolvers/file-existence.js';
import { urlHeadResolver } from '../resolvers/url-head.js';
import { cleanupTmpProject, makeTmpProject } from '../../__test-helpers/make-task.js';
import type { IssueInput, Resolver } from '../types.js';

let tmp: string;
beforeEach(() => {
  tmp = makeTmpProject();
  mkdirSync(join(tmp, 'spec', 'rfcs'), { recursive: true });
  writeFileSync(join(tmp, 'spec', 'rfcs', 'RFC-0011-foo.md'), '');
});
afterEach(() => cleanupTmpProject(tmp));

function input(body: string, references?: string[]): IssueInput {
  return { source: 'backlog', id: 'AISDLC-1', title: 't', body, workDir: tmp, references };
}

describe('evaluateGate3 pending refs (AISDLC-879)', () => {
  it('passes with a pending note when the id is in another open filing PR', async () => {
    const v = await evaluateGate3(input('plain', ['AISDLC-777']), {
      resolvers: [fileExistenceResolver],
      pendingRefs: { 'aisdlc-777': 'open filing PR #42' },
    });
    expect(v.verdict).toBe('pass');
    expect(v.pending).toEqual([{ ref: 'AISDLC-777', where: 'open filing PR #42' }]);
    expect(v.finding).toMatch(/#42/);
  });

  it('still fails an id that matches nothing', async () => {
    const v = await evaluateGate3(input('plain', ['AISDLC-778']), {
      resolvers: [fileExistenceResolver],
      pendingRefs: { 'AISDLC-777': 'open filing PR #42' },
    });
    expect(v.verdict).toBe('fail');
  });
});

function statusFetch(status: number, seen: string[] = []): typeof fetch {
  return ((url: string) => {
    seen.push(url);
    return Promise.resolve(new Response(null, { status }));
  }) as unknown as typeof fetch;
}

describe('evaluateGate3 URL statuses (AISDLC-1390)', () => {
  it.each([401, 403, 429])('passes a %i URL and reports it as unverified', async (status) => {
    const v = await evaluateGate3(input('See https://example.com/page for it.'), {
      resolvers: [urlHeadResolver],
      fetchImpl: statusFetch(status),
    });
    expect(v.verdict).toBe('pass');
    expect(v.unverified).toEqual([{ ref: 'https://example.com/page', status: `HTTP ${status}` }]);
    expect(v.finding).toBe(`unverified: https://example.com/page (HTTP ${status}).`);
  });

  it('still fails a 404 URL', async () => {
    const v = await evaluateGate3(input('See https://example.com/gone for it.'), {
      resolvers: [urlHeadResolver],
      fetchImpl: statusFetch(404),
    });
    expect(v.verdict).toBe('fail');
    expect(v.finding).toMatch(/https:\/\/example\.com\/gone \(HTTP 404\)/);
  });

  it('checks a frontmatter URL reference as a URL, not a file', async () => {
    const seen: string[] = [];
    const v = await evaluateGate3(input('plain', ['https://example.com/doc']), {
      resolvers: [fileExistenceResolver, urlHeadResolver],
      fetchImpl: statusFetch(200, seen),
    });
    expect(v.verdict).toBe('pass');
    expect(seen).toEqual(['https://example.com/doc']);
  });

  it('reports pending and unverified references together', async () => {
    const v = await evaluateGate3(input('plain', ['AISDLC-777', 'https://example.com/x']), {
      resolvers: [fileExistenceResolver, urlHeadResolver],
      fetchImpl: statusFetch(403),
      pendingRefs: { 'AISDLC-777': 'open filing PR #42' },
    });
    expect(v.verdict).toBe('pass');
    expect(v.finding).toBe(
      'pending: AISDLC-777 (open filing PR #42). unverified: https://example.com/x (HTTP 403).',
    );
  });
});

describe('evaluateGate3', () => {
  it('passes vacuously when no refs', async () => {
    const v = await evaluateGate3(input('plain text'));
    expect(v.verdict).toBe('pass');
    expect(v.confidence).toBe('medium');
  });

  it('passes when all refs resolve', async () => {
    const v = await evaluateGate3(input('See RFC-0011 for details.'), {
      resolvers: [fileExistenceResolver],
    });
    expect(v.verdict).toBe('pass');
    expect(v.confidence).toBe('high');
  });

  it('fails when an RFC ref does not resolve', async () => {
    const v = await evaluateGate3(input('See RFC-9999 for details.'), {
      resolvers: [fileExistenceResolver],
    });
    expect(v.verdict).toBe('fail');
    expect(v.finding).toMatch(/RFC-9999/);
  });

  it('uses the explicit references list as well', async () => {
    const v = await evaluateGate3(input('plain', ['RFC-0011']), {
      resolvers: [fileExistenceResolver],
    });
    expect(v.verdict).toBe('pass');
  });

  it('aggregates multiple failures with sample cap at 5', async () => {
    const refs = Array.from({ length: 8 }, (_, i) => `RFC-99${i.toString().padStart(2, '0')}`);
    const v = await evaluateGate3(input(refs.join(' '), []), {
      resolvers: [fileExistenceResolver],
    });
    expect(v.verdict).toBe('fail');
    expect(v.finding).toMatch(/8 reference\(s\)/);
  });

  it('catches resolver failures via injected resolver', async () => {
    const failer: Resolver = {
      name: 'file-existence',
      supports: () => true,
      resolve: async (ref) => ({ ref, resolved: false, reason: 'forced' }),
    };
    // Use a markdown link — body-prose backtick paths are no longer
    // extracted post-2026-05-23 narrowing (see extractReferences header).
    const v = await evaluateGate3(input('See [the helper](pipeline-cli/src/x.ts).'), {
      resolvers: [failer],
    });
    expect(v.verdict).toBe('fail');
    expect(v.finding).toMatch(/forced/);
  });
});

describe('evaluateGate3 deliverables (AISDLC-1148)', () => {
  it('passes a declared deliverable that does not exist, still fails other missing paths', async () => {
    const opts = { resolvers: [fileExistenceResolver] };
    const ok = await evaluateGate3(
      { ...input('plain', ['src/new-file.ts']), creates: ['./src/new-file.ts'] },
      opts,
    );
    expect(ok.verdict).toBe('pass');
    const bad = await evaluateGate3(
      { ...input('plain', ['src/new-file.ts', 'src/gone.ts']), creates: ['src/new-file.ts'] },
      opts,
    );
    expect(bad.verdict).toBe('fail');
    expect(bad.finding).toMatch(/gone\.ts/);
    expect(bad.finding).not.toMatch(/new-file/);
  });
});
