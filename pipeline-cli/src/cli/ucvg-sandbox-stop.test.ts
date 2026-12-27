/**
 * AISDLC-1760 — a sandbox breach or error ends Stage 2/3 with no model call, an
 * approved:false report that says why, and a Stage 4 refusal. The runner is the
 * real one; only the driver is a mock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const driver = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock('../pipeline/sandbox-runner.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../pipeline/sandbox-runner.js')>();
  return {
    ...actual,
    runSandbox: (input: Parameters<typeof actual.runSandbox>[0]) =>
      actual.runSandbox({ ...input, driverOverride: driver.current as never }),
  };
});

import { MockSandboxDriver } from '../pipeline/sandbox-runner.js';
import { runCleanRoomSigner, unsignedReportPath } from '../pipeline/clean-room-signer.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { renderStatusComment, stateOfRun } from '../governance/fork-status.js';
import { _ucvgSeams, runUcvgCli } from './ucvg.js';

const HEAD = 'a'.repeat(40);
let dir: string;
let summary: string;
let log: string;
const complete = vi.fn();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ucvg-stop-'));
  mkdirSync(join(dir, '.ai-sdlc'));
  writeFileSync(
    join(dir, '.ai-sdlc', 'untrusted-pr-gate.yaml'),
    'differentialTest:\n  resourceLimits:\n    wallClockSeconds: 1\n',
  );
  summary = join(dir, 'summary.md');
  log = '';
  complete.mockReset();
  vi.stubEnv('AI_SDLC_SANDBOX_INTEGRATION_TESTS', '');
  vi.stubEnv('GITHUB_STEP_SUMMARY', summary);
  // No base tree export: `dir` is not a git repository.
  vi.stubEnv('AI_SDLC_UCVG_FIXTURE_SUBDIR', 'none');
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    log += String(chunk);
    return true;
  });
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  _ucvgSeams.computePrDiffFn = () => 'diff --git a/stub.ts b/stub.ts\n+// stub\n';
  _ucvgSeams.modelClientFactory = () => ({ complete });
});

afterEach(() => {
  _ucvgSeams.computePrDiffFn = null;
  _ucvgSeams.modelClientFactory = null;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  removeFixtureDir(dir);
});

async function runStage2(): Promise<{
  consensus: { approved: boolean };
  sandboxStop: { outcome: string; message: string };
}> {
  await runUcvgCli([
    'sandbox-run',
    '--pr-number',
    '7',
    '--head-sha',
    HEAD,
    '--base-sha',
    'b'.repeat(40),
    '--pr-content-dir',
    dir,
    '--work-dir',
    dir,
    '--output-dir',
    dir,
  ]);
  return JSON.parse(readFileSync(unsignedReportPath(dir, 7), 'utf8'));
}

function runStage4() {
  return runCleanRoomSigner({
    reportArtifactPath: unsignedReportPath(dir, 7),
    headSha: HEAD,
    workDir: dir,
  });
}

describe('sandbox stop (AISDLC-1760)', () => {
  it('time limit: no model call, the limit and elapsed time are named, Stage 4 refuses', async () => {
    driver.current = new MockSandboxDriver('docker', undefined, 1_500);

    const report = await runStage2();

    expect(complete).not.toHaveBeenCalled();
    expect(report.consensus.approved).toBe(false);
    expect(report.sandboxStop.outcome).toBe('resource-breach');
    const message = report.sandboxStop.message;
    expect(message).toMatch(/^Sandbox stopped after \d+s: wall-clock limit of 1 seconds reached/);
    expect(message.length).toBeLessThanOrEqual(140);

    const signed = runStage4();
    expect(signed.success).toBe(false);
    const refusal = signed.success ? '' : signed.error;
    expect(refusal).toContain(message);

    for (const text of [log, JSON.stringify(report), refusal, readFileSync(summary, 'utf8')]) {
      expect(text).toContain(message);
      expect(text).not.toMatch(/tests? (failed|did not pass)|"?FAILED/i);
    }
    expect(log).not.toContain('differentialTest=');

    // The workflow's status-comment job reads the same report.
    expect(
      stateOfRun({
        classifyResult: 'success',
        budgetAllowed: 'true',
        degraded: 'false',
        signResult: 'failure',
        report,
      }),
    ).toEqual({ state: 'blocked-on-us', items: [{ message }] });
  });

  it('sandbox error: no model call, approved:false report, Stage 4 refuses', async () => {
    driver.current = new MockSandboxDriver('docker', { outcome: 'error', error: 'docker: boom' });

    const report = await runStage2();

    expect(complete).not.toHaveBeenCalled();
    expect(report.consensus.approved).toBe(false);
    expect(report.sandboxStop.outcome).toBe('error');
    expect(log).toContain('error=docker: boom');
    expect(log).toContain('See the Stage 2 log.');
    expect(readFileSync(summary, 'utf8')).toContain('See the Stage 2 log.');
    // The gate status is this message; the status comment is rendered from the report.
    expect(report.sandboxStop.message).not.toMatch(/\blog\b/i);
    const comment = renderStatusComment({
      ...stateOfRun({
        classifyResult: 'success',
        budgetAllowed: 'true',
        degraded: 'false',
        signResult: 'failure',
        report,
      }),
      headSha: HEAD,
    });
    expect(comment).toContain(report.sandboxStop.message);
    expect(comment).not.toMatch(/\blog\b/i);
    const signed = runStage4();
    expect(signed.success).toBe(false);
    expect(signed.success ? '' : signed.error).toContain('Sandbox error');
  });
});

describe('skipped-test counts (AISDLC-1760)', () => {
  const withCounts = (base: number, head: number) =>
    new MockSandboxDriver('docker', {
      outcome: 'success',
      durationMs: 1,
      differentialTest: {
        upstreamSuitePassed: true,
        upstreamSuiteOutput: '',
        newTestsPassed: true,
        newTestsOutput: '',
        newCodeCoveragePct: 85,
        upstreamSkippedTests: base,
        newSkippedTests: head,
      },
    });
  const approving = '{"approved":true,"findings":[],"promptInjectionDetected":false}';

  it('are carried in the report and no gate reads them', async () => {
    complete.mockResolvedValue({ text: approving, usage: { inputTokens: 1, outputTokens: 1 } });
    const outcomes: unknown[] = [];
    for (const [base, head] of [
      [0, 0],
      [3, 9999],
    ]) {
      driver.current = withCounts(base!, head!);
      const report = (await runStage2()) as unknown as {
        skippedTests: unknown;
        differentialTest: Record<string, unknown>;
        consensus: unknown;
      };
      expect(report.skippedTests).toEqual({ base, head });
      expect(Object.keys(report.differentialTest)).toHaveLength(3);
      const signed = runStage4();
      outcomes.push({
        consensus: report.consensus,
        signed: signed.success ? 'ok' : `${signed.phase}: ${signed.error}`,
      });
    }
    expect(outcomes[1]).toEqual(outcomes[0]);
    for (const call of complete.mock.calls) {
      expect(JSON.stringify(call)).not.toContain('9999');
    }
  });
});
