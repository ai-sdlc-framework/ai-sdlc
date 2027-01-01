/**
 * A change that deletes files (AISDLC-1987): the deleted paths are not in the head commit,
 * so each gets one probe that is handed the removed text from the merge-base commit.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  REFERRING_SCOPE_NOTE,
  executePlan,
  type ProbeSpawnOpts,
  type ProbeSpawner,
} from '../review-plan/executor.js';
import type { Baseline, Probe, ReviewPlan } from '../review-plan/types.js';
import {
  executeStagedReview,
  finalizeStagedReview,
  planStagedReview,
  prepareStagedReview,
} from './pipeline.js';
import { RUN_FILES, readRunJson } from './run-store.js';
import type { EvidenceBundle } from '../review-plan/executor.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) removeFixtureDir(r);
});

const TASK = 'AISDLC-1987';

/** A repo with `base` on `origin/main` and one commit that applies `change`. */
function makeRepo(
  base: Record<string, string>,
  change: Record<string, string | null>,
): { repo: string; artifacts: string; mergeBase: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'staged-deleted-')));
  roots.push(repo);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  const apply = (files: Record<string, string | null>) => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) rmSync(join(repo, path));
      else {
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        writeFileSync(join(repo, path), text);
      }
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'c');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  apply(base);
  const mergeBase = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  apply(change);
  const artifacts = join(repo, '.ai-sdlc', 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  return { repo, artifacts, mergeBase };
}

const OLD = 'export function oldThing() {\n  return 1;\n}\n';
const OLD_TEST = "import { oldThing } from './old.js';\ntest('old', () => oldThing());\n";

const answer = JSON.stringify({
  observations: ['nothing else refers to it'],
  excerpts: [],
  commands: [],
  answer: { text: 'safe', confidence: 'high' },
});

function spawnerOf(fails: (o: ProbeSpawnOpts) => boolean = () => false): {
  spawner: ProbeSpawner;
  calls: ProbeSpawnOpts[];
} {
  const calls: ProbeSpawnOpts[] = [];
  return {
    calls,
    spawner: {
      enforcesFileScope: { 'claude-code': true, codex: false },
      honoursEmptyToolList: { 'claude-code': true, codex: false },
      async spawnProbe(opts) {
        calls.push(opts);
        return fails(opts)
          ? { status: 'error', output: '' }
          : { status: 'success', output: answer, model: 'haiku-x' };
      },
    },
  };
}

/** The staged review with the baseline plan alone. */
async function review(
  change: Record<string, string | null>,
  fails?: (o: ProbeSpawnOpts) => boolean,
) {
  const f = makeRepo(
    {
      'src/old.ts': OLD,
      'src/old.test.ts': OLD_TEST,
      'src/kept.ts': 'export const k = 1;\n',
      'src/kept.test.ts': "test('k', () => {});\n",
    },
    change,
  );
  const common = { taskId: TASK, artifactsDir: f.artifacts };
  const prep = await prepareStagedReview({
    ...common,
    worktreePath: f.repo,
    sourceKind: 'backlog',
    acceptanceCriteria: ['old is gone'],
    references: ['src/'],
    readBaseConfig: () => null,
  });
  if (!prep.ok) throw new Error(`prepare failed: ${prep.reason}`);
  const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
  const planned = await planStagedReview({
    ...common,
    plannerOutput: JSON.stringify({
      schemaVersion: 1,
      baselineVersion: baseline.version,
      probes: baseline.probes,
    }),
    attempt: 1,
    seal: prep.seal,
  });
  if (planned.status !== 'planned') throw new Error('plan rejected');
  const { spawner, calls } = spawnerOf(fails);
  const executed = await executeStagedReview({
    ...common,
    seal: planned.seal,
    spawner,
    hooks: {
      runCommand: async () => ({ exitStatus: 0, output: 'ok', truncated: false, timedOut: false }),
    },
  });
  const evidence = await readRunJson<EvidenceBundle>(prep.runDir, RUN_FILES.evidence);
  const final = await finalizeStagedReview({
    ...common,
    seal: executed.seal,
    synthesizerOutput: JSON.stringify({
      approved: true,
      findings: [],
      summary: 'fine',
      promptInjectionDetected: false,
    }),
  });
  if (!final.ok) throw new Error(`finalize failed: ${final.reason}`);
  return { baseline, calls, evidence, final };
}

describe('staged review of a change that deletes files', () => {
  it('covers the hunks of a deleted source file and its test from the baseline alone', async () => {
    const { baseline, calls, evidence, final } = await review({
      'src/old.ts': null,
      'src/old.test.ts': null,
    });
    expect(evidence.entries.filter((e) => e.status === 'refused')).toEqual([]);
    expect(final.uncoveredHunks).toEqual([]);
    expect(final.verdict.approved).toBe(true);
    const own = baseline.probes.filter((p) => p.id.startsWith('deleted-'));
    expect(own.map((p) => p.target.files)).toEqual([
      [{ path: 'src/old.test.ts' }],
      [{ path: 'src/old.ts' }],
    ]);
    const call = calls.find((c) => c.probeId === 'deleted-1')!;
    expect(call.prompt).toContain('removed by this change');
    expect(call.prompt).toContain('export function oldThing()');
    expect(call.allowedPaths).toContain('src/kept.ts');
    expect(call.allowedPaths).not.toContain('src/old.ts');
  });

  it('keeps scope-search and criteria-vs-tests runnable when another file changes', async () => {
    const { baseline, evidence } = await review({
      'src/old.ts': null,
      'src/old.test.ts': null,
      'src/kept.ts': 'export const k = 2;\n',
      'src/kept.test.ts': "test('k2', () => {});\n",
    });
    for (const id of ['scope-search', 'criteria-vs-tests', 'tests-run'])
      expect(evidence.entries.find((e) => e.probeId === id)?.status, id).toBe('ok');
    const named = baseline.probes
      .filter((p) => !p.id.startsWith('deleted-'))
      .flatMap((p) => p.target.files ?? [])
      .map((f) => f.path);
    expect(named.filter((p) => p.includes('old'))).toEqual([]);
  });

  it('blocks with incomplete-coverage when the deletion probe fails', async () => {
    const { final } = await review(
      { 'src/old.ts': null, 'src/kept.ts': 'export const k = 2;\n' },
      (o) => o.probeId.startsWith('deleted-'),
    );
    expect(final.verdict.approved).toBe(false);
    expect(final.verdict.reason).toBe('incomplete-coverage');
    expect(final.verdict.uncoveredHunks?.map((h) => h.file)).toEqual(['src/old.ts']);
  });
});

describe('executor: which removed paths a probe may name', () => {
  const search = (id: string, path: string): Probe => ({
    id,
    type: 'search',
    target: { files: [{ path }], query: 'references' },
    question: 'What refers to it?',
    covers: [],
  });
  const planOf = (probes: Probe[]): ReviewPlan => ({
    schemaVersion: 1,
    baselineVersion: '1',
    probes,
  });

  it('refuses a path that is neither in the head commit nor deleted by the diff', async () => {
    const f = makeRepo({ 'src/old.ts': OLD, 'src/kept.ts': 'x\n' }, { 'src/old.ts': null });
    writeFileSync(join(f.repo, '.env'), 'LOCAL=1\n');
    const { spawner, calls } = spawnerOf();
    const bundle = await executePlan(
      planOf([
        search('never', 'src/never.ts'),
        search('untracked', '.env'),
        { ...search('read-deleted', 'src/old.ts'), type: 'read' },
      ]),
      spawner,
      { repoRoot: f.repo, commandAllowlist: [], mergeBase: f.mergeBase },
    );
    expect(bundle.entries.map((e) => [e.status, e.refusals?.[0]?.reason])).toEqual([
      ['refused', 'not-tracked'],
      ['refused', 'not-tracked'],
      ['refused', 'not-tracked'],
    ]);
    expect(calls).toEqual([]);
  });

  it('refuses a deleted path when no merge-base was supplied', async () => {
    const f = makeRepo({ 'src/old.ts': OLD, 'src/kept.ts': 'x\n' }, { 'src/old.ts': null });
    const { spawner } = spawnerOf();
    const bundle = await executePlan(planOf([search('d', 'src/old.ts')]), spawner, {
      repoRoot: f.repo,
      commandAllowlist: [],
    });
    expect(bundle.entries[0]?.refusals?.[0]?.reason).toBe('not-tracked');
  });

  it('searches the files that mention a deleted file when the tree is too large to list', async () => {
    const filler = Object.fromEntries(
      Array.from({ length: 1100 }, (_, i) => [`fill/${'n'.repeat(190)}${i}.txt`, 'x\n']),
    );
    const f = makeRepo(
      {
        ...filler,
        'src/gone/index.ts': 'export const distantName = 1;\n',
        'other/user.ts': 'import { distantName } from "../src/gone/index.js";\n',
        'README.md': 'nothing\n',
      },
      { 'src/gone/index.ts': null },
    );
    const { spawner, calls } = spawnerOf();
    const limits = { repoRoot: f.repo, commandAllowlist: [], mergeBase: f.mergeBase };
    await executePlan(planOf([search('d', 'src/gone/index.ts')]), spawner, limits);
    expect(calls[0]?.allowedPaths).toEqual(['other/user.ts']);
    expect(calls[0]?.prompt).toContain(REFERRING_SCOPE_NOTE);
  });

  it('still gives the search a file when nothing mentions the deleted one', async () => {
    const filler = Object.fromEntries(
      Array.from({ length: 1100 }, (_, i) => [`fill/${'n'.repeat(190)}${i}.txt`, 'x\n']),
    );
    const f = makeRepo(
      { ...filler, 'src/gone/lonely.ts': 'export const unseen = 1;\n', 'README.md': 'nothing\n' },
      { 'src/gone/lonely.ts': null },
    );
    const { spawner, calls } = spawnerOf();
    const limits = { repoRoot: f.repo, commandAllowlist: [], mergeBase: f.mergeBase };
    await executePlan(planOf([search('d', 'src/gone/lonely.ts')]), spawner, limits);
    expect(calls[0]?.allowedPaths).toEqual(['README.md']);
  });
});
