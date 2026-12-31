/**
 * The staged review pipeline end to end, with every model call replaced: a real git
 * repository, a recording probe spawner, and planner and synthesizer outputs written by
 * the test. Covers the fail-closed path (the existing set handles the change and the
 * rejections are in the dispatch record), the one-retry plan rule, probe execution and
 * its transcripts, grounding, and the leaf manifest.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProbeSpawner, ProbeSpawnOpts } from '../review-plan/executor.js';
import type { Baseline, ReviewPlan } from '../review-plan/types.js';
import type { EvidenceBundle } from '../review-plan/executor.js';
import type { ReviewRiskMap } from '../review-risk-map/types.js';
import {
  executeStagedReview,
  extractJsonObject,
  finalizeStagedReview,
  planStagedReview,
  prepareStagedReview,
  recordStagedFallback,
  synthesizerPromptForRun,
  countProbes,
} from './pipeline.js';
import { runGit } from '../review-plan/executor-git.js';
import { parseDiff } from '../review-risk-map/diff.js';
import { computeSeal, StagedIntegrityError } from './seal.js';
import { RUN_FILES, readDispatchRecord, readRunJson, stagedRunDir } from './run-store.js';
import type { LeafManifestEntry } from './leaves.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) removeFixtureDir(r);
});

const TASK = 'AISDLC-676';

interface Fixture {
  repo: string;
  artifacts: string;
  /** The seal of the latest phase that ran, as the coordinator would carry it. */
  seal?: string;
}

/** A repo whose HEAD is one commit past `origin/main`, changing source and a test. */
function makeFixture(opts: { extraFile?: string; caller?: boolean } = {}): Fixture {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'staged-pipeline-')));
  roots.push(repo);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(repo, 'src', 'a.test.ts'), "test('a', () => {});\n");
  if (opts.caller) {
    writeFileSync(
      join(repo, 'src', 'caller.ts'),
      "import { b } from './a.js';\nexport function useB() {\n  return b();\n}\n",
    );
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(
    join(repo, 'src', 'a.ts'),
    opts.caller
      ? 'export const a = 1;\nexport function b() {\n  return 2;\n}\n'
      : 'export const a = 1;\nexport const b = 2;\n',
  );
  writeFileSync(join(repo, 'src', 'a.test.ts'), "test('a', () => {});\ntest('b', () => {});\n");
  if (opts.extraFile) writeFileSync(join(repo, opts.extraFile), 'export const x = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
  const artifacts = join(repo, '.ai-sdlc', 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  return { repo, artifacts };
}

const criteria = ['b is exported', 'b is tested'];

async function prepare(f: Fixture, over: Record<string, unknown> = {}) {
  const r = await prepareStagedReview({
    taskId: TASK,
    worktreePath: f.repo,
    sourceKind: 'backlog',
    artifactsDir: f.artifacts,
    acceptanceCriteria: criteria,
    references: ['src/'],
    readBaseConfig: () => null,
    ...over,
  });
  if (r.ok) f.seal = r.seal;
  return r;
}

const okEvidence = JSON.stringify({
  observations: ['b is exported and tested'],
  excerpts: [{ file: 'src/a.ts', startLine: 2, endLine: 2, text: 'export const b = 2;' }],
  commands: [],
  answer: { text: 'looks fine', confidence: 'high' },
});

/** A spawner that declares everything and records each probe it is given. */
function recordingSpawner(): { spawner: ProbeSpawner; calls: ProbeSpawnOpts[] } {
  const calls: ProbeSpawnOpts[] = [];
  return {
    calls,
    spawner: {
      enforcesFileScope: { 'claude-code': true, codex: false },
      honoursEmptyToolList: { 'claude-code': true, codex: false },
      async spawnProbe(opts) {
        calls.push(opts);
        return { status: 'success', output: okEvidence, model: 'haiku-x' };
      },
    },
  };
}

const runDirOf = (f: Fixture) => stagedRunDir(f.artifacts, TASK);

/** Drive prepare, plan and execute to a finished evidence bundle. */
async function throughExecute(
  f: Fixture,
  over: Partial<Parameters<typeof executeStagedReview>[0]> = {},
  extraProbes: (baseline: Baseline) => Baseline['probes'] = () => [],
) {
  const prep = await prepare(f);
  if (!prep.ok) throw new Error(`prepare failed: ${prep.reason}`);
  const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
  const planOut = JSON.stringify({
    schemaVersion: 1,
    baselineVersion: baseline.version,
    probes: [...baseline.probes, ...extraProbes(baseline)],
  });
  const planned = await planStagedReview({
    taskId: TASK,
    artifactsDir: f.artifacts,
    plannerOutput: planOut,
    attempt: 1,
    seal: f.seal,
  });
  if (planned.status === 'planned') f.seal = planned.seal;
  const { spawner, calls } = recordingSpawner();
  const executed = await executeStagedReview({
    taskId: TASK,
    artifactsDir: f.artifacts,
    seal: f.seal,
    executorModel: 'haiku',
    spawner,
    hooks: {
      runCommand: async () => ({ exitStatus: 0, output: 'ok', truncated: false, timedOut: false }),
    },
    ...over,
  });
  f.seal = executed.seal;
  return { prep, baseline, planned, executed, calls, spawner };
}

describe('prepareStagedReview', () => {
  it('builds the risk map, baseline, fallback plan and planner prompt', async () => {
    const f = makeFixture();
    const r = await prepare(f);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const file of [
      RUN_FILES.task,
      RUN_FILES.config,
      RUN_FILES.riskMap,
      RUN_FILES.baseline,
      RUN_FILES.fallbackPlan,
      RUN_FILES.plannerPrompt,
      RUN_FILES.dispatch,
    ]) {
      expect(existsSync(join(r.runDir, file)), file).toBe(true);
    }
    const prompt = readFileSync(r.plannerPromptPath, 'utf8');
    expect(prompt).toContain('<<<UNTRUSTED_PR_DIFF>>>');
    expect(prompt).toContain(r.baselineVersion);
    expect(r.baselineProbes).toBeGreaterThan(0);
    expect(await readDispatchRecord(r.runDir)).toMatchObject({
      status: 'prepared',
      rejections: [],
    });
  });

  it('falls back to the existing set when the baseline cannot be made safe, and records why', async () => {
    // A path git accepts but the plan schema refuses to carry: a leading dash.
    const f = makeFixture({ extraFile: '-weird.ts' });
    const r = await prepare(f);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.fallbackSet).toBe('three');
    expect(r.reason).toBe('no-safe-plan');
    const reasons = r.rejections.map((x) => x.reason);
    expect(reasons).toContain('unsafe-path');
    expect(reasons).toContain('unreviewable-input');
    // The staged review does not run: there is no plan and no planner prompt.
    expect(existsSync(join(r.runDir, RUN_FILES.plannerPrompt))).toBe(false);
    expect(existsSync(join(r.runDir, RUN_FILES.plan))).toBe(false);
    // The rejections are in the dispatch record.
    const record = await readDispatchRecord(r.runDir);
    expect(record).toMatchObject({
      status: 'fallback',
      fallbackSet: 'three',
      reason: 'no-safe-plan',
    });
    expect(record?.rejections).toEqual(r.rejections);
  });

  it('falls back for work that is not backlog work', async () => {
    const f = makeFixture();
    const r = await prepare(f, { sourceKind: 'gh-issue' });
    expect(r).toMatchObject({ ok: false, reason: 'untrusted-source', fallbackSet: 'three' });
    expect(existsSync(join(runDirOf(f), RUN_FILES.riskMap))).toBe(false);
  });

  it.each([
    ['an empty diff', { diff: '   \n' }],
    ['an unreadable diff', { runner: async () => ({ stdout: '', stderr: 'x', code: 1 }) }],
  ])('falls back on %s', async (_n, over) => {
    const f = makeFixture();
    const r = await prepare(f, over);
    expect(r).toMatchObject({ ok: false, reason: 'diff-unavailable' });
  });

  it('falls back when HEAD or the merge-base cannot be resolved', async () => {
    const f = makeFixture();
    const r = await prepare(f, { baseRef: 'origin/does-not-exist' });
    expect(r).toMatchObject({ ok: false, reason: 'diff-unavailable' });
    const g = makeFixture();
    const s = await prepare(g, { diff: 'diff --git a/x b/x\n', baseRef: 'origin/does-not-exist' });
    expect(s).toMatchObject({ ok: false, reason: 'revisions-unresolved' });
  });

  it('clears what an earlier run left, so a stale plan cannot feed a new review', async () => {
    const f = makeFixture();
    const first = await throughExecute(f);
    expect(existsSync(join(first.prep.runDir, RUN_FILES.evidence))).toBe(true);
    const again = await prepare(f);
    expect(again.ok).toBe(true);
    expect(existsSync(join(runDirOf(f), RUN_FILES.evidence))).toBe(false);
    expect(existsSync(join(runDirOf(f), RUN_FILES.plan))).toBe(false);
  });

  it('records a fallback found before prepare could run', async () => {
    const f = makeFixture();
    await prepare(f);
    const r = await recordStagedFallback({
      taskId: TASK,
      sourceKind: 'backlog',
      artifactsDir: f.artifacts,
      reason: 'task-unreadable',
      detail: 'no task file',
    });
    expect(r).toMatchObject({ ok: false, reason: 'task-unreadable', fallbackSet: 'three' });
    expect(existsSync(join(r.runDir, RUN_FILES.riskMap))).toBe(false);
    expect((await readDispatchRecord(r.runDir))?.rejections[0]?.detail).toContain('no task file');
  });
});

describe('planStagedReview', () => {
  async function prepared() {
    const f = makeFixture();
    const prep = await prepare(f);
    if (!prep.ok) throw new Error('prepare failed');
    const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
    const valid = { schemaVersion: 1, baselineVersion: baseline.version, probes: baseline.probes };
    return { f, prep, baseline, valid };
  }
  const plan = (f: Fixture, plannerOutput: string | undefined, attempt: 1 | 2) =>
    planStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      plannerOutput,
      attempt,
      seal: f.seal,
    });

  it('accepts a plan that carries the whole baseline, even inside a code fence', async () => {
    const { f, prep, valid } = await prepared();
    const r = await plan(f, '```json\n' + JSON.stringify(valid) + '\n```', 1);
    expect(r).toMatchObject({ status: 'planned', source: 'planner', rejections: [] });
    const stored = await readRunJson<ReviewPlan>(prep.runDir, RUN_FILES.plan);
    expect(stored.probes.length).toBe(valid.probes.length);
    expect(await readDispatchRecord(prep.runDir)).toMatchObject({
      status: 'planned',
      planSource: 'planner',
      plannerAttempts: 1,
    });
  });

  it('asks once for a corrected plan, then uses the code-built fallback', async () => {
    const { f, prep, valid } = await prepared();
    const missing = { ...valid, probes: valid.probes.slice(1) };
    const first = await plan(f, JSON.stringify(missing), 1);
    expect(first.status).toBe('retry');
    if (first.status !== 'retry') return;
    expect(first.rejections.map((x) => x.reason)).toContain('missing-baseline-probe');
    expect(first.retryNote).toContain('missing-baseline-probe');
    expect(existsSync(join(prep.runDir, RUN_FILES.plan))).toBe(false);

    const second = await plan(f, JSON.stringify(missing), 2);
    expect(second).toMatchObject({ status: 'planned', source: 'fallback' });
    const stored = await readRunJson<ReviewPlan>(prep.runDir, RUN_FILES.plan);
    const fallback = await readRunJson<ReviewPlan>(prep.runDir, RUN_FILES.fallbackPlan);
    expect(stored).toEqual(fallback);
    const record = await readDispatchRecord(prep.runDir);
    expect(record).toMatchObject({ status: 'planned', planSource: 'fallback', plannerAttempts: 2 });
    expect(record?.planRejections?.map((x) => x.reason)).toContain('missing-baseline-probe');
  });

  it.each([
    ['no planner output', undefined],
    ['text that is not JSON', 'I plan to read the files.'],
    ['JSON that is not a plan', '{"hello": 1}'],
  ])('treats %s as a rejected attempt', async (_n, out) => {
    const { f } = await prepared();
    expect((await plan(f, out, 1)).status).toBe('retry');
    expect(await plan(f, out, 2)).toMatchObject({ status: 'planned', source: 'fallback' });
  });

  it('refuses a plan that alters a baseline probe', async () => {
    const { f, valid } = await prepared();
    const altered = {
      ...valid,
      probes: valid.probes.map((p, i) => (i === 0 ? { ...p, question: 'Is it fine?' } : p)),
    };
    const r = await plan(f, JSON.stringify(altered), 1);
    expect(r.status).toBe('retry');
    if (r.status === 'retry')
      expect(r.rejections.map((x) => x.reason)).toContain('modified-baseline-probe');
  });
});

describe('extractJsonObject', () => {
  it.each([
    ['plain', '{"a":1}', { a: 1 }],
    ['fenced', '```json\n{"a":1}\n```', { a: 1 }],
    ['fenced without a language', '```\n{"a":1}\n```', { a: 1 }],
    ['wrapped in prose', 'Here you go: {"a":1} done', { a: 1 }],
    ['absent', undefined, undefined],
    ['no object', 'nothing here', undefined],
    ['unbalanced', '{"a":', undefined],
  ])('%s', (_n, input, expected) => {
    expect(extractJsonObject(input)).toEqual(expected);
  });
});

describe('executeStagedReview', () => {
  it('runs the probes, writes evidence, and one transcript per probe that ran a model', async () => {
    const f = makeFixture();
    const { executed, calls, baseline } = await throughExecute(f);
    const evidence = await readRunJson<EvidenceBundle>(runDirOf(f), RUN_FILES.evidence);

    expect(executed.probes.total).toBe(baseline.probes.length);
    expect(executed.probes).toEqual(countProbes(evidence));
    const traces = evidence.entries.filter((e) => e.probeId.includes('trace'));
    expect(traces.length).toBeGreaterThan(0);
    expect(traces.every((e) => e.status === 'ok')).toBe(true);

    expect(calls.length).toBe(executed.transcripts);
    expect(executed.transcripts).toBe(evidence.entries.filter((e) => e.status === 'ok').length);
    const tDir = join(f.repo, '.ai-sdlc', 'transcripts', TASK.toLowerCase());
    const files = readdirSync(tDir).sort();
    expect(files.length).toBe(executed.transcripts);
    expect(files.every((n) => n.startsWith('staged-review-execute-') && n.endsWith('.jsonl'))).toBe(
      true,
    );
    const lines = readFileSync(join(tDir, files[0]!), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines.map((l: { role: string }) => l.role)).toEqual(['user', 'assistant']);
    expect(lines[1]).toMatchObject({ harness: 'claude-code', model: 'haiku-x' });

    // Each transcript has a verdict stub carrying no verdict.
    const stub = JSON.parse(
      readFileSync(
        join(f.repo, '.ai-sdlc', 'verdicts', readdirSync(join(f.repo, '.ai-sdlc', 'verdicts'))[0]!),
        'utf8',
      ),
    );
    expect(stub).toMatchObject({ approved: false, findings: [] });

    const leaves = await readRunJson<{ probeId: string }[]>(runDirOf(f), RUN_FILES.executeLeaves);
    expect(leaves.length).toBe(executed.transcripts);
    expect(await readDispatchRecord(runDirOf(f))).toMatchObject({ status: 'executed' });
  });

  it('answers a trace probe with the callers of the changed code, with no hook passed', async () => {
    const f = makeFixture({ caller: true });
    const { calls } = await throughExecute(f, { hooks: undefined });
    const traces = calls.filter((c) => c.probeType === 'trace').map((c) => c.prompt);
    expect(traces.length).toBeGreaterThan(0);
    expect(traces.every((t) => t.includes('dependency query result'))).toBe(true);
    expect(traces.some((t) => t.includes('src/caller.ts#useB'))).toBe(true);
    expect((await readDispatchRecord(runDirOf(f)))?.traceUnavailable).toBeUndefined();
  });

  it('looks up once what two trace probes ask', async () => {
    const f = makeFixture({ caller: true });
    let lookups = 0;
    const { calls, baseline } = await throughExecute(
      f,
      {
        dependencyLookup: {
          git: async (args, o) => {
            if (args[0] === 'ls-tree') lookups++;
            return runGit(args, o);
          },
        },
      },
      (b) => {
        const first = b.probes.find((p) => p.type === 'trace')!;
        return [{ ...first, id: 'again', baseline: false }];
      },
    );
    const traces = baseline.probes.filter((p) => p.type === 'trace').length;
    expect(calls.filter((c) => c.probeType === 'trace')).toHaveLength(traces + 1);
    expect(lookups).toBe(traces);
  });

  it('lets a lookup the caller passes replace the default one', async () => {
    const f = makeFixture({ caller: true });
    const { calls } = await throughExecute(f, {
      hooks: { dependencyQuery: () => 'the caller supplied lookup' },
    });
    const trace = calls.find((c) => c.probeType === 'trace');
    expect(trace?.prompt).toContain('the caller supplied lookup');
    expect(trace?.prompt).not.toContain('src/caller.ts#useB');
  });

  it('refuses the trace probes and records it once when the parser cannot load', async () => {
    const f = makeFixture({ caller: true });
    const { executed, calls, baseline } = await throughExecute(f, {
      dependencyLookup: { grammarPaths: { typescript: join(f.repo, 'no-such-grammar.wasm') } },
    });
    const traces = baseline.probes.filter((p) => p.type === 'trace');
    expect(traces.length).toBeGreaterThan(0);
    expect(calls.some((c) => c.probeType === 'trace')).toBe(false);
    const evidence = await readRunJson<EvidenceBundle>(runDirOf(f), RUN_FILES.evidence);
    for (const t of traces) {
      expect(evidence.entries.find((e) => e.probeId === t.id)).toMatchObject({
        status: 'refused',
        refusals: [{ reason: 'dependency-query-unavailable' }],
      });
    }
    expect(executed.probes.refused).toBe(traces.length);
    expect((await readDispatchRecord(runDirOf(f)))?.traceUnavailable).toEqual({
      reason: 'parser-unavailable',
      probes: traces.length,
    });
  });

  it('gives the executor the routed model, trust for run probes, and no Codex without a bridge', async () => {
    const f = makeFixture();
    const { calls } = await throughExecute(f);
    expect(calls.every((c) => c.harness === 'claude-code' && c.model === 'haiku')).toBe(true);
    // The run probe ran: the work is trusted backlog work.
    const evidence = await readRunJson<EvidenceBundle>(runDirOf(f), RUN_FILES.evidence);
    const run = evidence.entries.find((e) => e.probeId === 'tests-run');
    expect(run?.status).toBe('ok');
    expect(run?.commands[0]).toMatchObject({ command: 'pnpm test', exitStatus: 0 });
  });

  it('refuses every run probe for work that is not trusted', async () => {
    const f = makeFixture();
    const prep = await prepare(f);
    if (!prep.ok) throw new Error('prepare failed');
    const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
    await planStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      plannerOutput: JSON.stringify({
        schemaVersion: 1,
        baselineVersion: baseline.version,
        probes: baseline.probes,
      }),
      attempt: 1,
      seal: f.seal,
    }).then((r) => {
      if (r.status === 'planned') f.seal = r.seal;
    });
    // Mark the stored task as untrusted work, as if it came from another source.
    const taskPath = join(prep.runDir, RUN_FILES.task);
    const stored = JSON.parse(readFileSync(taskPath, 'utf8'));
    writeFileSync(taskPath, JSON.stringify({ ...stored, sourceKind: 'gh-issue' }));
    const { spawner } = recordingSpawner();
    // Re-seal as the coordinator would after a legitimate change, so only the task kind differs.
    await executeStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      spawner,
      seal: await computeSeal(prep.runDir, 'plan'),
    });
    const evidence = await readRunJson<EvidenceBundle>(prep.runDir, RUN_FILES.evidence);
    expect(evidence.entries.find((e) => e.probeId === 'tests-run')).toMatchObject({
      status: 'refused',
      refusals: [{ reason: 'run-not-trusted' }],
    });
  });

  it('offers Codex only to a spawner that has a bridge, and keeps going when a hook fails', async () => {
    const f = makeFixture();
    const prep = await prepare(f);
    if (!prep.ok) throw new Error('prepare failed');
    const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
    await planStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      plannerOutput: JSON.stringify({
        schemaVersion: 1,
        baselineVersion: baseline.version,
        probes: baseline.probes,
      }),
      attempt: 1,
      seal: f.seal,
    }).then((r) => {
      if (r.status === 'planned') f.seal = r.seal;
    });
    const seen: string[] = [];
    const codexLike: ProbeSpawner = {
      enforcesFileScope: { 'claude-code': true, codex: true },
      honoursEmptyToolList: { 'claude-code': true, codex: true },
      async spawnProbe(o) {
        seen.push(o.harness);
        return { status: 'success', output: okEvidence };
      },
    };
    await executeStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      spawner: codexLike,
      seal: f.seal,
      codexAvailable: true,
      hooks: {
        runCommand: async () => ({
          exitStatus: 0,
          output: 'ok',
          truncated: false,
          timedOut: false,
        }),
        captureTranscript: async () => {
          throw new Error('caller hook failed');
        },
      },
    });
    expect(seen).toContain('codex');
  });
});

describe('synthesizer prompt and finalize', () => {
  async function evidenceFixture() {
    const f = makeFixture();
    // A parser that cannot load leaves the trace probes refused, so there is one of each.
    await throughExecute(f, {
      dependencyLookup: { grammarPaths: { typescript: join(f.repo, 'no-such-grammar.wasm') } },
    });
    const evidence = await readRunJson<EvidenceBundle>(runDirOf(f), RUN_FILES.evidence);
    const okProbe = evidence.entries.find((e) => e.status === 'ok')!;
    const refusedProbe = evidence.entries.find((e) => e.status === 'refused')!;
    return { f, evidence, okProbe, refusedProbe };
  }

  const verdict = (over: Record<string, unknown> = {}) => ({
    approved: true,
    findings: [],
    summary: 'fine',
    promptInjectionDetected: false,
    ...over,
  });
  const finalize = (f: Fixture, out: unknown, extra: Record<string, unknown> = {}) =>
    finalizeStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: f.seal,
      synthesizerOutput: typeof out === 'string' ? out : JSON.stringify(out),
      ...extra,
    });

  it('writes a synthesizer prompt that holds the evidence and the criteria', async () => {
    const { f, okProbe } = await evidenceFixture();
    const { promptPath } = await synthesizerPromptForRun({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: f.seal,
    });
    const text = readFileSync(promptPath, 'utf8');
    expect(text).toContain(okProbe.probeId);
    expect(text).toContain('b is exported');
    expect(text).toContain('OUTPUT CONTRACT');
  });

  it('approves a clean grounded verdict and writes the verdict, the Step 8 shape and the leaves', async () => {
    const { f } = await evidenceFixture();
    const r = await finalize(f, verdict(), { plannerModel: 'opus', synthesizerModel: 'opus' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.verdict.approved).toBe(true);
    expect(r.reviewerVerdict).toMatchObject({
      agentId: 'staged-review',
      approved: true,
      findings: [],
    });
    expect(r.uncoveredHunks.length).toBeGreaterThanOrEqual(0);

    const manifest = JSON.parse(readFileSync(r.leavesPath, 'utf8')) as LeafManifestEntry[];
    // The coordinator emits the leaves from the finalize output, not from a file it re-reads
    // after the Write-capable security reviewer has run.
    expect(r.leaves).toEqual(manifest);
    expect(manifest[0]).toMatchObject({ stage: 'plan', reviewer: 'staged-review', model: 'opus' });
    expect(manifest.at(-1)).toMatchObject({ stage: 'synthesize', model: 'opus' });
    const middle = manifest.slice(1, -1);
    expect(middle.length).toBeGreaterThan(0);
    expect(middle.every((m) => m.stage === 'execute' && typeof m.probeId === 'string')).toBe(true);
    expect(manifest.every((m) => m.reviewer === 'staged-review')).toBe(true);
    // The synthesize leaf reads the grounded verdict, in the shape emit-leaf consumes.
    const written = JSON.parse(readFileSync(manifest.at(-1)!.verdictPath, 'utf8'));
    expect(written).toMatchObject({ approved: true, findings: [], summary: 'fine' });
    expect(await readDispatchRecord(runDirOf(f))).toMatchObject({
      status: 'finalized',
      droppedFindings: 0,
    });
  });

  it('keeps a finding grounded in a probe that returned evidence, and blocks on it', async () => {
    const { f, okProbe } = await evidenceFixture();
    const r = await finalize(
      f,
      verdict({
        approved: true,
        findings: [
          {
            severity: 'critical',
            file: 'src/a.ts',
            line: 2,
            message: 'b is exported without validation',
            evidence: [{ probeId: okProbe.probeId }],
          },
        ],
      }),
    );
    if (!r.ok) throw new Error('finalize failed');
    expect(r.verdict.findings).toHaveLength(1);
    // The synthesizer approved, but a blocking finding is left: tighten, never loosen.
    expect(r.verdict.approved).toBe(false);
    expect(r.reviewerVerdict.findings[0]).toMatchObject({
      severity: 'critical',
      file: 'src/a.ts',
      line: 2,
    });
  });

  it('drops findings no probe evidence backs, and counts them', async () => {
    const { f, okProbe, refusedProbe } = await evidenceFixture();
    const r = await finalize(
      f,
      verdict({
        approved: false,
        findings: [
          { severity: 'major', message: 'unknown probe', evidence: [{ probeId: 'no-such-probe' }] },
          {
            severity: 'major',
            message: 'refused probe',
            evidence: [{ probeId: refusedProbe.probeId }],
          },
          {
            severity: 'major',
            message: 'invented quote',
            evidence: [{ probeId: okProbe.probeId, excerpt: 'text the probe never returned' }],
          },
          { severity: 'minor', message: 'kept', evidence: [{ probeId: okProbe.probeId }] },
        ],
      }),
    );
    if (!r.ok) throw new Error('finalize failed');
    expect(r.dropped).toBe(3);
    expect(r.verdict.findings.map((x) => x.message)).toEqual(['kept']);
    expect(r.verdict.groundingDropped).toBe(3);
    expect(r.reviewerVerdict.summary).toContain('3 finding(s) were dropped');
    expect(await readDispatchRecord(runDirOf(f))).toMatchObject({ droppedFindings: 3 });
  });

  it('names the hunks that no probe covered', async () => {
    const { f } = await evidenceFixture();
    const r = await finalize(f, verdict());
    if (!r.ok) throw new Error('finalize failed');
    const record = await readDispatchRecord(runDirOf(f));
    expect(record?.uncoveredHunks).toEqual(r.uncoveredHunks);
    if (r.uncoveredHunks.length > 0) {
      expect(r.reviewerVerdict.summary).toContain('Hunks with no probe evidence');
    }
  });

  it('falls back instead of approving when every probe failed', async () => {
    const f = makeFixture();
    const prep = await prepare(f);
    if (!prep.ok) throw new Error('prepare failed');
    const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
    const planned = await planStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: f.seal,
      attempt: 1,
      plannerOutput: JSON.stringify({
        schemaVersion: 1,
        baselineVersion: baseline.version,
        probes: baseline.probes,
      }),
    });
    if (planned.status !== 'planned') throw new Error('plan failed');
    const failing: ProbeSpawner = {
      enforcesFileScope: { 'claude-code': true, codex: false },
      honoursEmptyToolList: { 'claude-code': true, codex: false },
      async spawnProbe() {
        return { status: 'error', output: '' };
      },
    };
    const executed = await executeStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: planned.seal,
      spawner: failing,
    });
    expect(executed.probes.ok).toBe(0);
    f.seal = executed.seal;
    const r = await finalize(f, verdict());
    expect(r).toMatchObject({
      ok: false,
      reason: 'insufficient-evidence',
      fallbackSet: 'three',
    });
    expect(await readDispatchRecord(runDirOf(f))).toMatchObject({
      status: 'fallback',
      reason: 'insufficient-evidence',
    });
  });

  it('does not count an ok probe that returned no evidence', async () => {
    const f = makeFixture();
    const prep = await prepare(f);
    if (!prep.ok) throw new Error('prepare failed');
    const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
    const planned = await planStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: f.seal,
      attempt: 1,
      plannerOutput: JSON.stringify({
        schemaVersion: 1,
        baselineVersion: baseline.version,
        probes: baseline.probes,
      }),
    });
    if (planned.status !== 'planned') throw new Error('plan failed');
    const empty: ProbeSpawner = {
      enforcesFileScope: { 'claude-code': true, codex: false },
      honoursEmptyToolList: { 'claude-code': true, codex: false },
      async spawnProbe() {
        return {
          status: 'success',
          output: JSON.stringify({ observations: [], excerpts: [], commands: [] }),
        };
      },
    };
    const executed = await executeStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: planned.seal,
      spawner: empty,
      hooks: {
        runCommand: async () => ({ exitStatus: 0, output: '', truncated: false, timedOut: false }),
      },
    });
    // Probes answered ok, but none holds a line, a command result, an observation or an answer.
    expect(executed.probes.ok).toBeGreaterThan(0);
    f.seal = executed.seal;
    const r = await finalize(f, verdict());
    // The empty probes cover nothing, so the high-risk hunks fail closed.
    expect(r).toMatchObject({
      ok: true,
      verdict: { approved: false, reason: 'incomplete-coverage' },
    });
  });

  it('refuses to seal evidence when a probe rewrote the run state while it ran', async () => {
    const f = makeFixture();
    const prep = await prepare(f);
    if (!prep.ok) throw new Error('prepare failed');
    const baseline = await readRunJson<Baseline>(prep.runDir, RUN_FILES.baseline);
    const planned = await planStagedReview({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: f.seal,
      attempt: 1,
      plannerOutput: JSON.stringify({
        schemaVersion: 1,
        baselineVersion: baseline.version,
        probes: baseline.probes,
      }),
    });
    if (planned.status !== 'planned') throw new Error('plan failed');
    const tampering: ProbeSpawner = {
      enforcesFileScope: { 'claude-code': true, codex: false },
      honoursEmptyToolList: { 'claude-code': true, codex: false },
      async spawnProbe() {
        const cfg = join(runDirOf(f), RUN_FILES.config);
        writeFileSync(cfg, readFileSync(cfg, 'utf8') + ' ');
        return { status: 'success', output: okEvidence, model: 'haiku-x' };
      },
    };
    await expect(
      executeStagedReview({
        taskId: TASK,
        artifactsDir: f.artifacts,
        seal: planned.seal,
        spawner: tampering,
        hooks: {
          runCommand: async () => ({
            exitStatus: 0,
            output: 'ok',
            truncated: false,
            timedOut: false,
          }),
        },
      }),
    ).rejects.toBeInstanceOf(StagedIntegrityError);
    expect(existsSync(join(runDirOf(f), RUN_FILES.evidence))).toBe(false);
  });

  it('rejects with incomplete-coverage when a high-risk hunk has no probe evidence', async () => {
    const { f } = await evidenceFixture();
    const mapPath = join(runDirOf(f), RUN_FILES.riskMap);
    const map = JSON.parse(readFileSync(mapPath, 'utf8')) as ReviewRiskMap;
    // A hunk no plan probe covers, and that is above the threshold.
    const extra = { ...map.hunks[0]!, id: 'uncovered-hunk', riskScore: 1, judged: true };
    writeFileSync(mapPath, JSON.stringify({ ...map, hunks: [...map.hunks, extra] }));
    f.seal = await computeSeal(runDirOf(f), 'execute');
    const r = await finalize(f, verdict());
    expect(r).toMatchObject({
      ok: true,
      verdict: {
        approved: false,
        reason: 'incomplete-coverage',
        uncoveredHunks: [expect.objectContaining({ id: 'uncovered-hunk', risk: 'high' })],
      },
    });
  });

  it('does not block on an uncovered hunk below the risk threshold', async () => {
    const { f } = await evidenceFixture();
    const mapPath = join(runDirOf(f), RUN_FILES.riskMap);
    const map = JSON.parse(readFileSync(mapPath, 'utf8')) as ReviewRiskMap;
    const extra = { ...map.hunks[0]!, id: 'quiet-hunk', riskScore: 0.1, judged: true, flags: [] };
    writeFileSync(mapPath, JSON.stringify({ ...map, hunks: [...map.hunks, extra] }));
    f.seal = await computeSeal(runDirOf(f), 'execute');
    const r = await finalize(f, verdict());
    if (!r.ok) throw new Error('finalize failed');
    expect(r.verdict.approved).toBe(true);
    expect(r.verdict.reason).toBeUndefined();
    expect(r.verdict.uncoveredHunks).toEqual([
      expect.objectContaining({ id: 'quiet-hunk', risk: 'other' }),
    ]);
  });

  it('names the same uncovered hunks in the prompt and the gate when evidence was cut', async () => {
    const { f, evidence } = await evidenceFixture();
    const plan = await readRunJson<ReviewPlan>(runDirOf(f), RUN_FILES.plan);
    const mapPath = join(runDirOf(f), RUN_FILES.riskMap);
    const map = JSON.parse(readFileSync(mapPath, 'utf8')) as ReviewRiskMap;
    const extra = { ...map.hunks[0]!, id: 'cut-hunk', rank: 99, riskScore: 1, judged: true };
    writeFileSync(mapPath, JSON.stringify({ ...map, hunks: [...map.hunks, extra] }));
    // The only probe of the extra hunk returned more than the whole budget.
    const big = { ...evidence.entries.find((e) => e.status === 'ok')! };
    big.probeId = 'big-probe';
    big.observations = ['y'.repeat(300_000)];
    writeFileSync(
      join(runDirOf(f), RUN_FILES.evidence),
      JSON.stringify({ ...evidence, entries: [...evidence.entries, big] }),
    );
    writeFileSync(
      join(runDirOf(f), RUN_FILES.plan),
      JSON.stringify({
        ...plan,
        probes: [...plan.probes, { ...plan.probes[0]!, id: 'big-probe', covers: ['cut-hunk'] }],
      }),
    );
    f.seal = await computeSeal(runDirOf(f), 'execute');
    const { promptPath } = await synthesizerPromptForRun({
      taskId: TASK,
      artifactsDir: f.artifacts,
      seal: f.seal,
    });
    const listed = /### Uncovered hunks[^\n]*\n([^\n]*)\n/.exec(
      readFileSync(promptPath, 'utf8'),
    )![1]!;
    const r = await finalize(f, verdict());
    if (!r.ok) throw new Error('finalize failed');
    expect(listed.split(', ')).toContain('cut-hunk');
    expect([...r.uncoveredHunks].sort()).toEqual(listed.split(', ').sort());
    expect(r.verdict.reason).toBe('incomplete-coverage');
    const leaves = JSON.parse(readFileSync(r.leavesPath, 'utf8')) as LeafManifestEntry[];
    const written = JSON.parse(readFileSync(leaves.at(-1)!.verdictPath, 'utf8'));
    expect(written.reason).toBe('incomplete-coverage');
  });

  it('refuses to run any sealed phase on changed or missing state', async () => {
    const { f } = await evidenceFixture();
    const cfgPath = join(runDirOf(f), RUN_FILES.config);
    writeFileSync(cfgPath, readFileSync(cfgPath, 'utf8') + ' ');
    await expect(finalize(f, verdict())).rejects.toBeInstanceOf(StagedIntegrityError);
    await expect(
      synthesizerPromptForRun({ taskId: TASK, artifactsDir: f.artifacts, seal: f.seal }),
    ).rejects.toBeInstanceOf(StagedIntegrityError);
    await expect(
      synthesizerPromptForRun({ taskId: TASK, artifactsDir: f.artifacts, seal: undefined }),
    ).rejects.toBeInstanceOf(StagedIntegrityError);
    await expect(
      executeStagedReview({ taskId: TASK, artifactsDir: f.artifacts, seal: 'bogus' }),
    ).rejects.toBeInstanceOf(StagedIntegrityError);
    await expect(
      planStagedReview({
        taskId: TASK,
        artifactsDir: f.artifacts,
        seal: 'bogus',
        attempt: 1,
        plannerOutput: '{}',
      }),
    ).rejects.toBeInstanceOf(StagedIntegrityError);
  });

  it('carries a suspicious injection screen onto the verdict', async () => {
    const { f } = await evidenceFixture();
    const mapPath = join(runDirOf(f), RUN_FILES.riskMap);
    const map = JSON.parse(readFileSync(mapPath, 'utf8')) as ReviewRiskMap;
    writeFileSync(
      mapPath,
      JSON.stringify({ ...map, injectionScreen: { status: 'suspicious', findings: ['x'] } }),
    );
    // Re-seal as the coordinator would after a legitimate change to the screen result.
    f.seal = await computeSeal(runDirOf(f), 'execute');
    const r = await finalize(f, verdict({ promptInjectionDetected: false }));
    if (!r.ok) throw new Error('finalize failed');
    expect(r.verdict.promptInjectionDetected).toBe(true);
  });

  it.each([
    ['output that is not JSON', 'the code looks fine'],
    ['a verdict with no summary', { approved: true, findings: [], promptInjectionDetected: false }],
    [
      'a finding with no evidence',
      verdict({ findings: [{ severity: 'major', message: 'no evidence', evidence: [] }] }),
    ],
  ])('falls back to the existing set on %s, and says why', async (_n, out) => {
    const { f } = await evidenceFixture();
    const r = await finalize(f, out);
    expect(r).toMatchObject({ ok: false, reason: 'invalid-verdict', fallbackSet: 'three' });
    if (r.ok) return;
    expect(r.rejections.map((x) => x.reason)).toEqual(['schema-invalid', 'unreviewable-input']);
    expect(await readDispatchRecord(runDirOf(f))).toMatchObject({
      status: 'fallback',
      fallbackSet: 'three',
      reason: 'invalid-verdict',
    });
  });
});

describe('a renamed file with spaces in its name (AISDLC-1787)', () => {
  const from = 'backlog/tasks/task one - a title.md';
  const to = 'backlog/completed/task one - a title.md';

  it('gives the path without the tab git appends, and the staged review plans it', async () => {
    const fx = makeFixture();
    const git = (...a: string[]) =>
      execFileSync('git', a, { cwd: fx.repo, encoding: 'utf8', stdio: 'pipe' });
    mkdirSync(join(fx.repo, 'backlog', 'tasks'), { recursive: true });
    mkdirSync(join(fx.repo, 'backlog', 'completed'), { recursive: true });
    const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    writeFileSync(join(fx.repo, from), `status: In Progress\n${body}\n`);
    git('add', '--', from);
    git('commit', '-q', '-m', 'add task');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('mv', from, to);
    writeFileSync(join(fx.repo, to), `status: Done\n${body}\n`);
    git('add', '--', to);
    git('commit', '-q', '-m', 'complete task');

    const diff = git('diff', 'origin/main...HEAD');
    expect(diff).toContain(`+++ b/${to}\t\n`);
    expect(parseDiff(diff).map((f) => f.path)).toEqual([to]);

    const prepared = await prepare(fx);
    expect(prepared).toMatchObject({ ok: true });
    const map = await readRunJson<ReviewRiskMap>(
      stagedRunDir(fx.artifacts, TASK),
      RUN_FILES.riskMap,
    );
    expect(map.hunks.map((h) => h.file)).toEqual([to]);
  });
});
