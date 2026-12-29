import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { check, EXCEPTIONS_PATH } from './check-work-item-id-patterns.mjs';

const SCRIPT = fileURLToPath(new URL('./check-work-item-id-patterns.mjs', import.meta.url));
const LINE = 'const ID = /^[A-Z]+-\\d+$/;';
let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'work-item-id-'));
  mkdirSync(join(root, 'pipeline-cli/src'), { recursive: true });
  mkdirSync(join(root, 'scripts'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const fixture = (text) => writeFileSync(join(root, 'pipeline-cli/src/new.ts'), `${text}\n`);
const exceptions = (map) => writeFileSync(join(root, EXCEPTIONS_PATH), JSON.stringify(map));
const run = () => spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });

test('fails on a fixture file with a new pattern', () => {
  fixture(LINE);
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pipeline-cli\/src\/new\.ts/);
});

test('passes on a listed pattern and on a comment', () => {
  fixture(`// ${LINE}\n${LINE}`);
  exceptions({ 'pipeline-cli/src/new.ts': [LINE] });
  assert.equal(run().status, 0);
});

test('fails on a stale or a grown list', () => {
  fixture('export {};');
  exceptions({ 'pipeline-cli/src/new.ts': [LINE] });
  assert.equal(check(root).stale.length, 1);
  assert.equal(check(root, {}).grown.length, 1);
  assert.equal(run().status, 1);
});

// Run by `pnpm test` through run-gate-tests, which makes this the live check.
test('this repository has no unlisted pattern', () => {
  const repo = fileURLToPath(new URL('..', import.meta.url));
  assert.deepEqual(check(repo), { added: [], stale: [], grown: [] });
});
