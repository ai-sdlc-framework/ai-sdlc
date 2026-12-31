/**
 * AISDLC-1945: admission runs the Soul Alignment engine in shadow. Drives the
 * real CLI against a temp product root and a stub depparse sidecar.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StateStore } from '@ai-sdlc/orchestrator';
import { parse, stringify } from 'yaml';

const repoFile = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url));

interface Run {
  verdict: Record<string, unknown>;
  exitCalls: number;
  stderr: string[];
  /** Shadow rows already stored at the moment the verdict was printed. */
  rows: Array<{ saDimension: string; phaseWeightsJson?: string }>;
}

let root: string;
let server: Server;
let serverUrl: string;
let serverStatus: number;
let requests: number;
const originalArgv = process.argv;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'admit-shadow-'));
  mkdirSync(join(root, '.ai-sdlc'));
  // A must-not-require constraint is what makes the engine call the sidecar.
  writeFixture('spec/examples/design-intent-documents/soul-a.did.yaml', 'did.yaml', (doc) => {
    doc.spec.soulPurpose.constraints = [
      {
        id: 'no-developer',
        concept: 'developer',
        relationship: 'must-not-require',
        detectionPatterns: ['requires developer'],
      },
    ];
  });
  writeFixture(
    'conformance/tests/v1alpha1/design-system-binding/valid-minimal.yaml',
    'dsb.yaml',
    (doc) => (doc.metadata.name = 'platform-x-design-system'),
  );
  serverStatus = 200;
  requests = 0;
  server = createServer((req, res) => {
    requests++;
    req.resume();
    req.on('end', () => {
      res.writeHead(serverStatus, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ matches: [] }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv('ARTIFACTS_DIR', join(root, 'artifacts'));
});

afterEach(async () => {
  process.argv = originalArgv;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
});

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
function writeFixture(source: string, name: string, edit: (doc: any) => void): void {
  const doc = parse(readFileSync(repoFile(source), 'utf-8'));
  edit(doc);
  writeFileSync(join(root, '.ai-sdlc', name), stringify(doc));
}

function readRows(): Run['rows'] {
  const store = StateStore.open(join(root, '.ai-sdlc', 'state.db'));
  try {
    return store.getDidScoringEvents({ issueNumber: 7 });
  } finally {
    store.close();
  }
}

async function admit(depparseUrl: string, extraArgs = ['--enrich-from-state']): Promise<Run> {
  vi.stubEnv('AI_SDLC_DEPPARSE_URL', depparseUrl);
  const stderr: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => void stderr.push(String(line)));
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as () => never);
  let printed: (run: Pick<Run, 'verdict' | 'rows'>) => void;
  const verdict = new Promise<Pick<Run, 'verdict' | 'rows'>>((done) => (printed = done));
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    printed({ verdict: JSON.parse(String(line)), rows: readRows() });
  });
  process.argv = [
    'node',
    'cli-admit.ts',
    '--title',
    'Add a developer integration',
    '--issue-number',
    '7',
    '--created-at',
    '2026-04-01T00:00:00Z',
    '--config-root',
    root,
    ...extraArgs,
  ];
  vi.resetModules();
  await import('./cli-admit.js');
  const out = await verdict;
  return { ...out, exitCalls: exit.mock.calls.length, stderr };
}

/** The verdict without its wall-clock stamp. */
const comparable = (run: Run): string =>
  JSON.stringify(run.verdict, (key, value) => (key === 'timestamp' ? undefined : value));

const skipLines = (run: Run): string[] =>
  run.stderr.filter((l) => l.startsWith('Soul Alignment shadow skipped'));

describe('cli-admit Soul Alignment shadow', () => {
  it('writes SA-1 and SA-2 rows with weights (0, 0) before the verdict is printed', async () => {
    const run = await admit(serverUrl);

    expect(requests).toBeGreaterThan(0);
    expect(run.rows.map((r) => r.saDimension).sort()).toEqual(['SA-1', 'SA-2']);
    for (const row of run.rows) {
      expect(JSON.parse(row.phaseWeightsJson!)).toEqual({
        wStructural: 0,
        wLlm: 0,
        rank: null,
      });
    }
    expect(skipLines(run)).toEqual([]);
  });

  it('leaves score and exit code unchanged, and says so when the URL is unset', async () => {
    const without = await admit('');
    expect(without.rows).toEqual([]);
    expect(skipLines(without)).toEqual([
      'Soul Alignment shadow skipped: AI_SDLC_DEPPARSE_URL is not set',
    ]);
    vi.restoreAllMocks();

    const withShadow = await admit(serverUrl);
    expect(withShadow.rows).toHaveLength(2);
    expect(comparable(withShadow)).toBe(comparable(without));
    expect(withShadow.exitCalls).toBe(without.exitCalls);
    expect(withShadow.exitCalls).toBe(0);
  });

  it('keeps score and exit code when the depparse server fails', async () => {
    const without = await admit('');
    vi.restoreAllMocks();

    serverStatus = 500;
    const failing = await admit(serverUrl);
    expect(requests).toBeGreaterThan(0);
    expect(comparable(failing)).toBe(comparable(without));
    expect(failing.exitCalls).toBe(0);
  });

  it('keeps score and exit code when the drift detector fails', async () => {
    const without = await admit('');
    vi.restoreAllMocks();

    vi.doMock('@ai-sdlc/orchestrator', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@ai-sdlc/orchestrator')>()),
      evaluateSoulDrift: () => {
        throw new Error('database is locked');
      },
    }));
    const failing = await admit('');
    vi.doUnmock('@ai-sdlc/orchestrator');

    expect(failing.stderr.join('\n')).toContain('soul drift evaluation failed');
    expect(comparable(failing)).toBe(comparable(without));
    expect(failing.exitCalls).toBe(0);
  });

  it('skips with one line on an unusable URL', async () => {
    const run = await admit('file:///etc/passwd');

    expect(run.rows).toEqual([]);
    expect(skipLines(run)).toHaveLength(1);
  });

  it('stays silent without --enrich-from-state', async () => {
    const run = await admit(serverUrl, []);

    expect(requests).toBe(0);
    expect(skipLines(run)).toEqual([]);
  });
});
