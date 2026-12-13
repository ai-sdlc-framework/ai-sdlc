import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compareCounts, COUNTS_FILE } from './check-rfc-oq-counts.mjs';
import { DOCS_ONLY_PATTERN } from '../pipeline-cli/attestation-core/docs-only-paths.mjs';
import { isTrustChainPath } from '../pipeline-cli/attestation-core/review-scope-core.mjs';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), 'check-rfc-oq-counts.mjs');
const rfc = (n) =>
  '# RFC\n\n## 13. Open Questions\n\n' +
  Array.from({ length: n }, (_, i) => `### OQ-${i + 1}: Title\nQuestion?\n\n`).join('');

function run(files, record) {
  const dir = mkdtempSync(join(tmpdir(), 'oq-counts-'));
  try {
    for (const [f, n] of Object.entries(files)) writeFileSync(join(dir, f), rfc(n));
    writeFileSync(join(dir, COUNTS_FILE), JSON.stringify(record));
    return spawnSync(process.execPath, [SCRIPT, '--rfcs-dir', dir], { encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test('the count file is docs-only and not a trust-chain path', () => {
  const p = `spec/rfcs/${COUNTS_FILE}`;
  assert.ok(DOCS_ONLY_PATTERN.test(p));
  assert.equal(isTrustChainPath(p), false);
});
