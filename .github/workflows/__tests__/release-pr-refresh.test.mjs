// AISDLC-1963: release.yml rewrites a release PR with wrong files once, then fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const release = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');
const job = release.slice(
  release.indexOf('\n  release-pr-content:'),
  release.indexOf('\n  npm-trust-check:'),
);
const steps = job.split('\n      - ');
const named = (name) => steps.find((s) => s.startsWith(`name: ${name}`));

test('the check runs after release-please and may request a refresh', () => {
  assert.match(job, /needs: release-please\n/);
  assert.match(named('Check the release PR'), /--open-release-pr --request-refresh/);
});

test('the PR is rewritten only after a failed check, without creating releases', () => {
  const rewrite = named('Rewrite the release PR');
  assert.match(rewrite, /if: steps\.content\.outputs\.refresh == 'true'/);
  assert.match(rewrite, /googleapis\/release-please-action@/);
  assert.match(rewrite, /skip-github-release: true/);
  assert.equal(release.match(/skip-github-release: true/g).length, 1);
});

test('the second check fails the job: no refresh request and no soft fail', () => {
  const second = named('Check the rewritten release PR');
  assert.match(second, /if: steps\.content\.outputs\.refresh == 'true'/);
  assert.match(second, /--open-release-pr --repository/);
  assert.doesNotMatch(second, /--request-refresh|\|\|/);
  assert.doesNotMatch(job, /continue-on-error/);
});

test('publishing does not depend on the release PR check', () => {
  assert.doesNotMatch(release, /needs:.*release-pr-content/);
});
