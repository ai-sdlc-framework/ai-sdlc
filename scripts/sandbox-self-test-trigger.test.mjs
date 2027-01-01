/**
 * Run with: node --test scripts/sandbox-self-test-trigger.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldRun, startsProcess } from './sandbox-self-test-trigger.mjs';

const PACKAGES = ['orchestrator', 'pipeline-cli'];
const SPAWNS = "import { execFileSync } from 'node:child_process';\n";
const packagesFor = (files) =>
  PACKAGES.filter((pkg) => shouldRun(Object.keys(files), pkg, (p) => files[p]));

test('AC #1: a test file that runs a script starts only its own package', () => {
  for (const pkg of PACKAGES) {
    assert.deepEqual(packagesFor({ [`${pkg}/src/a/b.test.ts`]: SPAWNS }), [pkg]);
  }
});

test('AC #2: a test file that starts no process starts nothing', () => {
  assert.deepEqual(
    packagesFor({
      'pipeline-cli/src/a.test.ts': "import { it } from 'vitest';\n",
      'orchestrator/src/b.test.ts': "import type { ChildProcess } from 'node:child_process';\n",
    }),
    [],
  );
});

test('AC #3: every sandbox and dependency trigger starts both packages', () => {
  for (const path of [
    'pipeline-cli/src/pipeline/sandbox-runner.ts',
    '.ai-sdlc/untrusted-pr-gate.yaml',
    'pnpm-lock.yaml',
    'package.json',
  ]) {
    assert.deepEqual(packagesFor({ [path]: '' }), PACKAGES, path);
  }
});

test('only test files of the two packages are read, and deleted files are skipped', () => {
  assert.deepEqual(
    packagesFor({
      'pipeline-cli/src/run.ts': SPAWNS,
      'ai-sdlc-plugin/hooks/a.test.mjs': SPAWNS,
      'orchestrator/package.json': '',
      'orchestrator/src/gone.test.ts': undefined,
    }),
    [],
  );
});

test('process starts and execute bits are recognised', () => {
  for (const source of [
    SPAWNS,
    "import {\n  spawn,\n} from 'child_process';",
    "const { spawn } = require('node:child_process');",
    "const cp = await import('node:child_process');",
    "import { execa } from 'execa';",
    'writeFileSync(stub, body, { mode: 0o755 });',
    "chmodSync(join(dir, 'gh'), 0o700);",
    "const hook = 'chmod +x .git/hooks/pre-push';",
    `${SPAWNS}vi.mock('node:child_process', async (o) => ({ ...(await o.importActual()) }));`,
  ]) {
    assert.equal(startsProcess(source), true, source);
  }
  for (const source of [
    'writeFileSync(file, body, { mode: 0o600 });',
    'chmodSync(file, 0o644);',
    `${SPAWNS}vi.mock('node:child_process');`,
    '// child_process is not used here',
  ]) {
    assert.equal(startsProcess(source), false, source);
  }
});
