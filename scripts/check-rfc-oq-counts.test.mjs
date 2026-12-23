import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  compareCounts,
  compareRecords,
  COUNTS_FILE,
  RECORD_BASELINE_FILE,
} from './check-rfc-oq-counts.mjs';
import { DOCS_ONLY_PATTERN } from '../pipeline-cli/attestation-core/docs-only-paths.mjs';
import { isTrustChainPath } from '../pipeline-cli/attestation-core/review-scope-core.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'check-rfc-oq-counts.mjs');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const rfc = (n) =>
  '# RFC\n\n## 13. Open Questions\n\n' +
  Array.from({ length: n }, (_, i) => `### OQ-${i + 1}: Title\nQuestion?\n\n`).join('');

const check = (dir, ...extra) =>
  spawnSync(process.execPath, [SCRIPT, '--rfcs-dir', dir, '--work-dir', dir, ...extra], {
    encoding: 'utf8',
    env,
  });

function inTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'oq-counts-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(files, record) {
  return inTempDir((dir) => {
    for (const [f, n] of Object.entries(files)) writeFileSync(join(dir, f), rfc(n));
    writeFileSync(join(dir, COUNTS_FILE), JSON.stringify(record));
    // Every question is baselined, so these cases test the counts alone.
    const baseline = Object.fromEntries(
      Object.entries(files).map(([f, n]) => [
        f.slice(0, 8),
        Array.from({ length: n }, (_, i) => `${i + 1}`),
      ]),
    );
    writeFileSync(join(dir, RECORD_BASELINE_FILE), JSON.stringify(baseline));
    return check(dir);
  });
}

test('passes when the file matches the RFCs', () => {
  assert.equal(run({ 'RFC-9001-a.md': 2, 'RFC-9002-b.md': 0 }, { 'RFC-9001-a.md': 2 }).status, 0);
});

test('fails when a count differs, naming file and both counts', () => {
  const r = run({ 'RFC-9001-a.md': 3 }, { 'RFC-9001-a.md': 2 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /RFC-9001-a\.md: .*records 2, the RFC has 3/);
});

test('fails when an RFC with open questions is missing from the file', () => {
  const r = run({ 'RFC-9001-a.md': 3 }, {});
  assert.equal(r.status, 1);
  assert.match(r.stderr, /RFC-9001-a\.md: .*records 0, the RFC has 3/);
});

test('fails when the file lists an RFC with none', () => {
  const r = run({ 'RFC-9001-a.md': 0 }, { 'RFC-9001-a.md': 4 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /RFC-9001-a\.md: .*records 4, the RFC has 0/);
});

test('compareCounts is empty for equal maps', () => {
  assert.deepEqual(compareCounts({ a: 1 }, { a: 1 }), []);
});

test('the count and baseline files are docs-only and not trust-chain paths', () => {
  for (const file of [COUNTS_FILE, RECORD_BASELINE_FILE]) {
    assert.ok(DOCS_ONLY_PATTERN.test(`spec/rfcs/${file}`));
    assert.equal(isTrustChainPath(`spec/rfcs/${file}`), false);
  }
});

test('fails for a question with no record, naming the RFC, line and command', () => {
  inTempDir((dir) => {
    writeFileSync(join(dir, 'RFC-9001-a.md'), rfc(1));
    writeFileSync(join(dir, COUNTS_FILE), JSON.stringify({ 'RFC-9001-a.md': 1 }));
    const r = check(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /spec\/rfcs\/RFC-9001-a\.md:5: OQ-1 has no decision record/);
    assert.match(r.stderr, /open-rfc-questions RFC-9001/);
  });
});

test('the repository passes, and the #3915 records need no baseline entry', () => {
  const root = resolve(dirname(SCRIPT), '..');
  const baseline = JSON.parse(
    readFileSync(join(root, 'spec', 'rfcs', RECORD_BASELINE_FILE), 'utf8'),
  );
  for (const id of ['0026', '0027', '0032', '0033', '0044', '0045', '0060', '0070']) {
    assert.equal(baseline[`RFC-${id}`], undefined, id);
  }
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
});

test('fails when the baseline grows against the base ref', () => {
  inTempDir((dir) => {
    const git = (...args) =>
      spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env });
    const baseline = (ids) =>
      writeFileSync(join(dir, RECORD_BASELINE_FILE), JSON.stringify({ 'RFC-9001': ids }));
    writeFileSync(join(dir, 'RFC-9001-a.md'), rfc(2));
    writeFileSync(join(dir, COUNTS_FILE), JSON.stringify({ 'RFC-9001-a.md': 2 }));
    baseline(['1']);
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'base');
    baseline(['1', '2']);
    const r = check(dir, '--base-ref', 'HEAD');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /grew by RFC-9001 OQ-2; it may only shrink/);
  });
});

test('a shrinking baseline passes the growth rule', () => {
  assert.deepEqual(compareRecords([], {}, { 'RFC-9001': ['1'] }), []);
});
