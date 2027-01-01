/**
 * AISDLC-1296 AC-6, AISDLC-1760 — gated integration test: the sandbox runs this
 * repository's own HEAD with the committed `.ai-sdlc/untrusted-pr-gate.yaml`
 * and a diff that adds one passing test to a package. CI runs the `orchestrator`
 * and `pipeline-cli` cases as parallel matrix jobs, one per
 * `AI_SDLC_SANDBOX_SELF_PACKAGE`; without it both run here in parallel. Each
 * prints its duration, which `wallClockSeconds` must stay above. Runs only when
 * `AI_SDLC_SANDBOX_INTEGRATION_TESTS=1` and Docker is available (network is
 * needed by the fetch container).
 */
import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadSandboxConfig, runSandbox, tailLines } from './sandbox-runner.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const ENABLED =
  process.env['AI_SDLC_SANDBOX_INTEGRATION_TESTS'] === '1' &&
  spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;

const SELECTED = process.env['AI_SDLC_SANDBOX_SELF_PACKAGE'];
const PACKAGES = SELECTED ? [SELECTED] : ['orchestrator', 'pipeline-cli'];

/** A diff adding one passing test under `<pkg>/src/`. */
function probeDiff(pkg: string): string {
  const path = `${pkg}/src/sandbox-self-probe.test.ts`;
  return (
    `diff --git a/${path} b/${path}\n` +
    `new file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,2 @@\n` +
    "+import { it, expect } from 'vitest';\n+it('sandbox probe', () => { expect(1).toBe(1); });\n"
  );
}

describe.skipIf(!ENABLED)('sandbox on this repository (AISDLC-1296 AC-6)', () => {
  it(
    'passes the base suite and a new test for each selected package',
    { timeout: 2_400_000 },
    async () => {
      const repoRoot = resolve(
        execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname }).toString().trim(),
      );
      const sha = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD']).toString().trim();
      const config = loadSandboxConfig(repoRoot);

      const runCase = async (pkg: string) => {
        const fetchOutputs: string[] = [];
        const baseTree = mkdtempSync(join(tmpdir(), 'self-int-base-'));
        try {
          const tarball = execFileSync('git', ['-C', repoRoot, 'archive', '--format=tar', 'HEAD'], {
            maxBuffer: 1 << 30,
          });
          execFileSync('tar', ['-x', '-C', baseTree], { input: tarball });
          execFileSync('chmod', ['-R', 'a+rX', baseTree]);
          const start = Date.now();
          const result = await runSandbox({
            prNumber: 1,
            prDiff: probeDiff(pkg),
            upstreamMainRef: sha,
            config,
            workDir: repoRoot,
            baseTreeDir: baseTree,
            onFetchOutput: (out) => fetchOutputs.push(out),
          });
          const seconds = Math.round((Date.now() - start) / 1000);
          process.stderr.write(
            `sandbox self-test [${pkg}]: ${String(seconds)}s of ` +
              `${String(config.differentialTest.resourceLimits.wallClockSeconds)}s\n`,
          );
          const dt = result.outcome === 'success' ? result.differentialTest : undefined;
          // AISDLC-1312: say why a suite failed; the last 200 lines only.
          if (!dt?.upstreamSuitePassed || !dt.newTestsPassed) {
            process.stderr.write(
              [
                `[${pkg}] sandbox outcome: ${result.outcome}`,
                'The sandbox mounts its writable paths noexec: a test that runs a script it wrote ' +
                  'must skip there, see pipeline-cli/src/__test-helpers/can-exec-tmp.ts.',
                `--- fetch phase (last 200 lines) ---\n${tailLines(fetchOutputs.join('\n'), 200)}`,
                `--- base suite (last 200 lines) ---\n${tailLines(dt?.upstreamSuiteOutput ?? JSON.stringify(result), 200)}`,
                `--- head suite (last 200 lines) ---\n${tailLines(dt?.newTestsOutput ?? '', 200)}`,
              ].join('\n') + '\n',
            );
          }
          return {
            pkg,
            outcome: result.outcome,
            upstreamSuitePassed: dt?.upstreamSuitePassed,
            newTestsPassed: dt?.newTestsPassed,
          };
        } finally {
          removeFixtureDir(baseTree);
        }
      };

      expect(await Promise.all(PACKAGES.map(runCase))).toEqual(
        PACKAGES.map((pkg) => ({
          pkg,
          outcome: 'success',
          upstreamSuitePassed: true,
          newTestsPassed: true,
        })),
      );
    },
  );
});
