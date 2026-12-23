/**
 * release.yml publishes to npm by trusted publishing (OIDC) — AISDLC-1542.
 *
 * Run with: node --test .github/workflows/__tests__/release-npm-oidc.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const workflow = JSON.parse(
  execFileSync(
    'python3',
    [
      '-c',
      'import sys, yaml, json; print(json.dumps(yaml.safe_load(open(sys.argv[1]))))',
      join(REPO_ROOT, '.github', 'workflows', 'release.yml'),
    ],
    { encoding: 'utf-8' },
  ),
);

describe('release.yml — npm trusted publishing (AISDLC-1542)', () => {
  const job = workflow.jobs['publish-npm'];
  const installAt = job.steps.findIndex((s) => /npm install [^\n]*\bnpm@/.test(s.run ?? ''));
  const publishAt = job.steps.findIndex((s) => /pnpm -r publish/.test(s.run ?? ''));
  const publish = job.steps[publishAt];

  it('keeps id-token: write on the publish job', () => {
    assert.equal(job.permissions['id-token'], 'write');
  });

  it('reads no npm token in the job or in workflow-level env', () => {
    const scanned = JSON.stringify([job, workflow.env ?? {}]);
    assert.doesNotMatch(scanned, /NPM_TOKEN|NODE_AUTH_TOKEN|_authToken/);
  });

  it('publishes with a pinned npm >= 11.5.1 installed before the publish step', () => {
    assert.ok(installAt >= 0 && installAt < publishAt);
    const version = job.steps[installAt].run.match(/\bnpm@(\d+)\.(\d+)\.(\d+)/);
    assert.ok(version, 'npm must be pinned to an exact version');
    const [major, minor, patch] = version.slice(1).map(Number);
    assert.ok(major * 1e6 + minor * 1e3 + patch >= 11_005_001);
    // pnpm puts Node's bundled npm ahead of PATH, so only --npm-path selects it.
    assert.match(job.steps[installAt].run, /--prefix "\$RUNNER_TEMP\/npm-oidc"/);
    assert.match(publish.run, /^NPM_BIN="\$RUNNER_TEMP\/npm-oidc\/node_modules\/\.bin\/npm"$/m);
    assert.match(publish.run, /pnpm -r publish [^\n]*--npm-path="\$NPM_BIN"/);
  });

  it('keeps provenance on for every package', () => {
    assert.match(publish.run, /pnpm -r publish [^\n]*--provenance/);
    assert.equal(publish.env.NPM_CONFIG_PROVENANCE, 'true');
  });
});

describe('release.yml — npm trusted publisher check (AISDLC-1702)', () => {
  const job = workflow.jobs['npm-trust-check'];
  const publish = workflow.jobs['publish-npm'];

  it('runs only in this repository, on push to main and manual runs', () => {
    assert.match(job.if, /github\.repository == 'ai-sdlc-framework\/ai-sdlc'/);
    assert.match(job.if, /github\.event_name == 'push'/);
    assert.match(job.if, /github\.event_name == 'workflow_dispatch'/);
    assert.equal(job.needs, undefined);
    // PyYAML reads the `on` key as boolean true, which JSON renders as "true".
    assert.deepEqual(workflow.true.push.branches, ['main']);
    assert.deepEqual(Object.keys(workflow.true).sort(), ['push', 'workflow_dispatch']);
  });

  it('has only contents: read and id-token: write, and installs nothing', () => {
    assert.deepEqual(job.permissions, { contents: 'read', 'id-token': 'write' });
    const runs = job.steps.map((s) => s.run).filter(Boolean);
    assert.deepEqual(runs, ['node scripts/check-npm-trusted-publishers.mjs']);
    assert.ok(job.steps.every((s) => !/pnpm/.test(s.uses ?? '') && !s.with?.cache));
  });

  it('blocks publish-npm on failure and keeps its release conditions', () => {
    assert.deepEqual(publish.needs, ['release-please', 'npm-trust-check']);
    // No status function, so GitHub requires every needed job to succeed.
    assert.doesNotMatch(publish.if, /always\(|failure\(|cancelled\(|success\(/);
    assert.equal(
      publish.if,
      "needs.release-please.outputs.releases_created == 'true' || " +
        "(github.event_name == 'workflow_dispatch' && inputs.force_publish == true)",
    );
  });
});
