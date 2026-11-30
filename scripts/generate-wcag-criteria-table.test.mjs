/**
 * Tests for the WCAG success criteria table generator (AISDLC-1402).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  WCAG_JSON_URL,
  buildWcagCriteriaTable,
  renderWcagCriteriaModule,
} from './generate-wcag-criteria-table.mjs';

const sc = (num, level, versions, handle = `SC ${num}`) => ({ num, level, versions, handle });

const FIXTURE = {
  principles: [
    {
      guidelines: [
        { successcriteria: [sc('1.4.10', 'AA', ['2.1', '2.2']), sc('1.4.9', 'AAA', ['2.0'])] },
      ],
    },
    { guidelines: [{ successcriteria: [sc('4.1.1', '', ['2.0', '2.1'], 'Parsing')] }] },
  ],
};

test('extracts number, level, versions and handle, sorted numerically', () => {
  assert.deepEqual(buildWcagCriteriaTable(FIXTURE), [
    { num: '1.4.9', level: 'AAA', versions: ['2.0'], handle: 'SC 1.4.9' },
    { num: '1.4.10', level: 'AA', versions: ['2.1', '2.2'], handle: 'SC 1.4.10' },
    { num: '4.1.1', level: '', versions: ['2.0', '2.1'], handle: 'Parsing' },
  ]);
});

test('rejects shapes it does not understand', () => {
  assert.throws(() => buildWcagCriteriaTable({}), /principles/);
  assert.throws(() => buildWcagCriteriaTable({ principles: [] }), /no success criteria/);
  const bad = (c) => ({ principles: [{ guidelines: [{ successcriteria: [c] }] }] });
  assert.throws(() => buildWcagCriteriaTable(bad(sc('1.1', 'A', ['2.0']))), /invalid num/);
  assert.throws(() => buildWcagCriteriaTable(bad(sc('1.1.1', 'AAAA', ['2.0']))), /unknown level/);
  assert.throws(() => buildWcagCriteriaTable(bad(sc('1.1.1', 'A', '2.0'))), /no versions/);
});

test('renders a module naming the source URL and fetch date', () => {
  const src = renderWcagCriteriaModule(buildWcagCriteriaTable(FIXTURE), {
    sourceUrl: WCAG_JSON_URL,
    fetchedAt: '2026-11-30',
  });
  assert.match(src, /WCAG_CRITERIA_SOURCE_URL = "https:\/\/www\.w3\.org\/WAI\/WCAG22\/wcag\.json"/);
  assert.match(src, /WCAG_CRITERIA_FETCHED_AT = "2026-11-30"/);
  assert.match(src, /\{ num: "4\.1\.1", level: "", versions: \["2\.0","2\.1"\]/);
  assert.throws(
    () => renderWcagCriteriaModule([], { sourceUrl: WCAG_JSON_URL, fetchedAt: 'today' }),
    /YYYY-MM-DD/,
  );
});
