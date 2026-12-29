/**
 * Runs `cli-admit` and the diagnostics against the real orchestrator and task
 * files on disk; `cli-admit.test.ts` covers argument handling with mocks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scoreIssueForAdmission, type AdmissionInput } from '@ai-sdlc/orchestrator';
import { DIMENSIONS, diagnoseAdmission, type AdmissionDiagnostics } from './admit-diagnostics.js';

const THRESHOLDS = { minimumScore: 0.05, minimumConfidence: 0.2 };

function issue(patch: Partial<AdmissionInput> = {}): AdmissionInput {
  return {
    issueNumber: 1,
    title: 't',
    body: 'b',
    labels: [],
    reactionCount: 0,
    commentCount: 0,
    createdAt: new Date().toISOString(),
    authorAssociation: 'MEMBER',
    ...patch,
  };
}

function diagnose(input: AdmissionInput): AdmissionDiagnostics {
  return diagnoseAdmission(input, undefined, scoreIssueForAdmission(input, THRESHOLDS));
}

describe('diagnoseAdmission', () => {
  it('reports every dimension at default for a bare item', () => {
    const d = diagnose(issue());
    expect(d.dimensionsWithInput).toBe(0);
    expect(d.priorityWarning).toContain('No priority label');
    expect(d.recommendation).toContain('priority');
  });

  it('warns without a recognised priority and not with p1', () => {
    expect(diagnose(issue({ labels: ['bug'] })).priorityWarning).toBeDefined();
    expect(diagnose(issue({ labels: ['p1'] })).priorityWarning).toBeUndefined();
    const field = issue({ backlogContext: { priorityField: 'medium' } });
    expect(diagnose(field).priorityWarning).toBeUndefined();
    expect(diagnose(field).dimensionDefaults.humanCurve.isDefault).toBe(false);
  });

  it('reports market force, entropy tax and calibration as not scored at admission', () => {
    const d = diagnose(issue({ labels: ['p1'] })).dimensionDefaults;
    for (const name of ['marketForce', 'entropyTax', 'calibration'] as const) {
      expect(d[name].isDefault).toBe(true);
      expect(d[name].reason).toContain('not scored at admission');
    }
  });

  it('leaves the result of scoreIssueForAdmission without diagnostics', () => {
    const input = issue({ labels: ['p1'] });
    const result = scoreIssueForAdmission(input, THRESHOLDS);
    const before = structuredClone(result);
    diagnoseAdmission(input, undefined, result);
    expect(result).toEqual(before);
    expect(result).not.toHaveProperty('diagnostics');
  });

  it('marks dimensions with real input', () => {
    const d = diagnose(
      issue({
        labels: ['p0', 'enhancement'],
        reactionCount: 3,
        body: '### Complexity\n\n3\n',
      }),
    );
    expect(d.dimensionDefaults.soulAlignment.isDefault).toBe(false);
    expect(d.dimensionDefaults.demandPressure.reason).toContain('reactions');
    expect(d.dimensionDefaults.executionReality.reason).toBe('derived from complexity 3');
    expect(d.dimensionsWithInput).toBe(4);
    expect(d.recommendation).toContain('No action');
  });

  it('reports the complexity assumed for an empty criteria list as a default', () => {
    const d = diagnose(issue({ backlogContext: { acceptanceCriteriaCount: 0 } }));
    expect(d.dimensionDefaults.executionReality.isDefault).toBe(true);
    expect(d.dimensionDefaults.executionReality.reason).toContain('complexity 1 assumed');
  });

  it('reports a status veto and a design-system cap as real input', () => {
    const vetoed = diagnose(issue({ backlogContext: { status: 'Draft' } }));
    expect(vetoed.dimensionDefaults.soulAlignment.reason).toContain('vetoed');

    const designSystemContext = { catalogCoverage: 10, tokenCompliance: 10 };
    const assumed = diagnose(issue({ designSystemContext }));
    expect(assumed.dimensionDefaults.executionReality.reason).toContain('lowered');
    const derived = diagnose(issue({ designSystemContext, body: '### Complexity\n\n2\n' }));
    expect(derived.dimensionDefaults.executionReality.reason).toContain('lowered');
  });

  it('recommends the next missing input', () => {
    const body = '### Complexity\n\n3\n';
    expect(diagnose(issue({ labels: ['p1'] })).recommendation).toContain('size label');
    expect(diagnose(issue({ labels: ['p1'], body })).recommendation).toContain('soul alignment');
    expect(diagnose(issue({ labels: ['p1', 'spec'], body })).recommendation).toContain('demand');
  });
});

describe('cli-admit with task files', () => {
  const originalArgv = process.argv;
  let root: string;
  let exit: ReturnType<typeof vi.spyOn>;
  let log: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  function task(id: string, frontmatter: string): void {
    writeFileSync(
      join(root, 'backlog', 'tasks', `${id} - x.md`),
      `---\nid: ${id}\ntitle: x\nstatus: To Do\n${frontmatter}\n---\n\n## Description\n\nd\n`,
    );
  }

  async function run(...args: string[]): Promise<void> {
    process.argv = ['node', 'cli-admit.ts', ...args, '--config-root', root];
    vi.resetModules();
    await import('./cli-admit.js');
    await vi.waitFor(() =>
      expect(log.mock.calls.length + exit.mock.calls.length).toBeGreaterThan(0),
    );
  }

  function batch(ids: string[]): string {
    const file = join(root, 'ids.txt');
    writeFileSync(file, `${ids.join('\n')}\n`);
    return file;
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'admit-diag-'));
    mkdirSync(join(root, 'backlog', 'tasks'), { recursive: true });
    task('AISDLC-1', 'labels:\n  - p1\n  - size:S');
    task('AISDLC-2', 'labels: []');
    exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as () => never);
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.argv = originalArgv;
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('puts diagnostics for all seven dimensions in the JSON without any flag', async () => {
    await run('--task-id', 'AISDLC-1');
    const out = JSON.parse(log.mock.calls[0]![0] as string);
    expect(Object.keys(out.diagnostics.dimensionDefaults)).toEqual([...DIMENSIONS]);
    for (const name of DIMENSIONS) {
      const entry = out.diagnostics.dimensionDefaults[name];
      expect(entry.value).toBe(out.score.dimensions[name]);
      expect(typeof entry.isDefault).toBe('boolean');
      expect(entry.reason).toBeTruthy();
    }
    expect(out.diagnostics.priorityWarning).toBeUndefined();
  });

  it('reports two scored, default rates, the composite range and the skipped id', async () => {
    await run('--report-batch', batch(['AISDLC-1', 'AISDLC-999', 'AISDLC-2']));
    const report = log.mock.calls[0]![0] as string;
    expect(report).toContain('Scored: 2');
    expect(report).toContain('marketForce: 2/2 at default');
    expect(report).toContain('humanCurve: 1/2 at default');
    expect(report).toContain('executionReality: 1/2 at default');
    expect(report).toMatch(/lowest \d\.\d{4}, highest \d\.\d{4}, range \d\.\d{4}/);
    expect(report).toContain('Skipped ids: AISDLC-999');
    expect(exit).not.toHaveBeenCalled();
  });

  it('exits non-zero when no id loads', async () => {
    await run('--report-batch', batch(['AISDLC-998', 'AISDLC-999']));
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('AISDLC-998, AISDLC-999'));
  });

  it('rejects --report-batch with the GitHub tracker', async () => {
    await run('--report-batch', batch(['AISDLC-1']), '--tracker', 'github');
    expect(exit).toHaveBeenCalledWith(1);
    // The mocked exit lets the run continue; wait for its end before cleanup.
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
  });
});
