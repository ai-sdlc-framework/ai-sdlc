// AISDLC-1942: the substrate contract gate (RFC-0028 OQ-7.2 rule 1) runs on pull requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';

const SCRIPT = 'scripts/check-substrate-contract.mjs';
const workflow = load(
  readFileSync(new URL('../.github/workflows/ai-sdlc-gate.yml', import.meta.url), 'utf8'),
);

const hits = Object.entries(workflow.jobs).flatMap(([job, def]) =>
  (def.steps ?? [])
    .filter((step) => step.run?.includes(SCRIPT))
    .map((step) => ({ job, def, step })),
);

/** Run the workflow step's own command in a fixture repository holding a copy of the script. */
function runStep(files) {
  const root = mkdtempSync(join(tmpdir(), 'substrate-ci-gate-'));
  try {
    mkdirSync(join(root, 'scripts'));
    copyFileSync(fileURLToPath(new URL(`../${SCRIPT}`, import.meta.url)), join(root, SCRIPT));
    const here = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
    cpSync(here('spec/schemas'), join(root, 'spec', 'schemas'), { recursive: true });
    symlinkSync(here('node_modules'), join(root, 'node_modules'));
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(root, 'substrate-contracts'), { recursive: true });
      writeFileSync(join(root, 'substrate-contracts', name), JSON.stringify(body));
    }
    const env = { ...process.env, ...hits[0].step.env };
    delete env.AI_SDLC_BYPASS_ALL_GATES;
    delete env.AI_SDLC_SKIP_SUBSTRATE_GATE;
    // The workflow value is an Actions expression; a fixture has no base commit.
    delete env.AI_SDLC_SUBSTRATE_BASE_REF;
    return spawnSync('bash', ['-e', '-c', hits[0].step.run], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the gate step is in a job that ai-sdlc/pr-ready needs', () => {
  assert.equal(hits.length, 1);
  const [{ job, def, step }] = hits;
  assert.equal(workflow.jobs['pr-ready'].name, 'ai-sdlc/pr-ready');
  assert.ok(workflow.jobs['pr-ready'].needs.includes(job), `pr-ready does not need ${job}`);
  assert.equal(step.if, undefined);
  assert.ok(!step['continue-on-error'] && !def['continue-on-error']);
  assert.equal(step.env?.AI_SDLC_SKIP_DECISION_EMIT, '1');
});

test('a phantom soul ID makes the step command exit 1', () => {
  const result = runStep({
    'tessellation.json': { souls: ['soul-a'] },
    'soul-x.json': { kind: 'SubstrateContract', spec: { soulId: 'soul-x' } },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Assertion 2 FAIL/);
});

test('with no substrate-contracts directory the step passes', () => {
  const result = runStep({});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /cold-start/);
});
