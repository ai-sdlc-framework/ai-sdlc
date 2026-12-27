#!/usr/bin/env node
/**
 * check-rfc-docs.test.mjs — node:test coverage for the RFC docs-drift checker.
 *
 * Run with: `node --test scripts/check-rfc-docs.test.mjs`
 *
 * Why node:test (not vitest): same rationale as other node:test scripts —
 * the script lives at workspace root, has no package.json, and node:test ships
 * with Node >=22 which we already require.
 */

import { createHash } from 'node:crypto';
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseFrontmatter,
  validateRfc,
  validateRfcDependencies,
  checkAllRfcs,
  reportAndExit,
  listRfcFiles,
  findReferences,
  findCoverageGaps,
  collectRfcTransitionsFromGit,
  readRfcLifecycle,
  sourceImportsAny,
  checkRequiresImport,
  SURFACE_TO_SUBDIR,
  ENFORCED_STATUSES,
  KNOWN_STATUSES,
  TEMPLATE_FILENAME,
  ASSUMES_OK_LIFECYCLES,
  REQUIRES_OK_LIFECYCLES,
  KNOWN_CAPABILITY_IDS,
  validateRuntimeEvidence,
  validateReviewAuthorities,
  findNewOqResolutionMarkers,
  openQuestionsLines,
  OQ_SECTION_HEADING_REGEX,
  parseApproverIdentities,
  checkOqResolutionMarkers,
  oqEvidenceCitation,
  parseNameStatusZ,
  checkPublishedDocs,
} from './check-rfc-docs.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(__dirname, 'check-rfc-docs.mjs');

// ---------------------------------------------------------- parseFrontmatter

describe('parseFrontmatter', () => {
  it('returns empty when no fence present', () => {
    const { frontmatter, body } = parseFrontmatter('# Title\n\nbody\n');
    assert.deepEqual(frontmatter, {});
    assert.equal(body, '# Title\n\nbody\n');
  });

  it('parses scalar string keys', () => {
    const src = '---\nid: RFC-0042\ntitle: Hello\n---\n# Body\n';
    const { frontmatter } = parseFrontmatter(src);
    assert.equal(frontmatter.id, 'RFC-0042');
    assert.equal(frontmatter.title, 'Hello');
  });

  it('strips single and double quotes from scalar values', () => {
    const src = '---\nid: \'RFC-0001\'\ntitle: "Quoted Title"\n---\nbody\n';
    const { frontmatter } = parseFrontmatter(src);
    assert.equal(frontmatter.id, 'RFC-0001');
    assert.equal(frontmatter.title, 'Quoted Title');
  });

  it('parses block lists', () => {
    const src = '---\nrequiresDocs:\n  - tutorial\n  - api-reference\n---\nbody\n';
    const { frontmatter } = parseFrontmatter(src);
    assert.deepEqual(frontmatter.requiresDocs, ['tutorial', 'api-reference']);
  });

  it('parses inline empty list `[]`', () => {
    const src = '---\nrequiresDocs: []\n---\nbody\n';
    const { frontmatter } = parseFrontmatter(src);
    assert.deepEqual(frontmatter.requiresDocs, []);
  });

  it('parses booleans', () => {
    const src = '---\ndeferredDocs: true\nflag: false\n---\nbody\n';
    const { frontmatter } = parseFrontmatter(src);
    assert.equal(frontmatter.deferredDocs, true);
    assert.equal(frontmatter.flag, false);
  });

  it('ignores comment lines inside frontmatter', () => {
    const src = '---\n# this is a comment\nid: RFC-0001\n# another\ntitle: Hi\n---\nbody\n';
    const { frontmatter } = parseFrontmatter(src);
    assert.equal(frontmatter.id, 'RFC-0001');
    assert.equal(frontmatter.title, 'Hi');
  });

  it('throws when opening fence has no closing fence', () => {
    const src = '---\nid: RFC-0001\ntitle: oops\n# body never starts\n';
    assert.throws(() => parseFrontmatter(src), /malformed frontmatter/);
  });

  it('handles CRLF line endings', () => {
    const src = '---\r\nid: RFC-0001\r\n---\r\nbody\r\n';
    const { frontmatter, body } = parseFrontmatter(src);
    assert.equal(frontmatter.id, 'RFC-0001');
    assert.match(body, /body/);
  });

  it('does not confuse `---` inside body for a closing fence', () => {
    // The `---` inside the body shouldn't terminate frontmatter early because
    // the parser scans for `\n---\n` after the OPENING fence — the body's
    // hr separator includes surrounding blank lines but we still want our
    // `requiresDocs:` to be picked up.
    const src = '---\nid: RFC-0001\ntitle: Hi\n---\n# Body\n\n---\n\nmore body\n';
    const { frontmatter, body } = parseFrontmatter(src);
    assert.equal(frontmatter.id, 'RFC-0001');
    assert.match(body, /more body/);
  });
});

// ---------------------------------------------------------------- validateRfc

describe('validateRfc', () => {
  // We don't need a real docs dir for failures that happen before the surface
  // check; for the lookup-style tests we use a temp dir.
  const NO_DOCS_DIR = '/this/dir/does/not/exist';
  const FIXED_TODAY = new Date('2026-05-01T00:00:00Z');

  it('passes vacuously when requiresDocs is empty (strategic RFC)', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Approved',
      requiresDocs: [],
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.deepEqual(r.failures, []);
    assert.deepEqual(r.warnings, []);
  });

  it('skips Draft RFCs (pre-sign-off)', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Draft',
      requiresDocs: ['tutorial'],
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.deepEqual(r.failures, []);
    assert.ok(r.skipped, 'expected Draft to be skipped');
    assert.match(r.skipped.reason, /pre-sign-off/);
  });

  it('skips Under Review, Rejected, Withdrawn', () => {
    for (const status of ['Under Review', 'Rejected', 'Withdrawn']) {
      const fm = { id: 'RFC-9999', status, requiresDocs: ['tutorial'] };
      const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
      assert.deepEqual(r.failures, [], `status='${status}' should not fail`);
      assert.ok(r.skipped, `status='${status}' should be skipped`);
    }
  });

  it('enforces Approved, Implemented, Final', () => {
    for (const status of ['Approved', 'Implemented', 'Final']) {
      assert.ok(ENFORCED_STATUSES.has(status), `${status} should be in ENFORCED_STATUSES`);
    }
  });

  it('fails on missing docs for an enforced status', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Approved',
      requiresDocs: ['tutorial', 'api-reference'],
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.equal(r.failures.length, 2);
    assert.equal(r.failures[0].rfc, 'RFC-9999');
    assert.equal(r.failures[0].surface, 'tutorial');
    assert.match(r.failures[0].reason, /no \.md file under docs\/tutorials\//);
    assert.match(r.failures[0].reason, /RFC-9999/);
    assert.equal(r.failures[1].surface, 'api-reference');
  });

  it('passes when at least one matching doc references the RFC id', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-check-validate-'));
    mkdirSync(join(root, 'tutorials'), { recursive: true });
    writeFileSync(
      join(root, 'tutorials', 'walkthrough.md'),
      '# Tutorial\n\nThis demonstrates RFC-9999 in action.\n',
    );
    try {
      const fm = { id: 'RFC-9999', status: 'Approved', requiresDocs: ['tutorial'] };
      const r = validateRfc(fm, { docsDir: root, today: FIXED_TODAY });
      assert.deepEqual(r.failures, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('warns and short-circuits when deferredDocs:true with valid deadline', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Final',
      requiresDocs: ['tutorial', 'api-reference'],
      deferredDocs: true,
      deferredDocsDeadline: '2026-12-31',
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.deepEqual(r.failures, []);
    assert.equal(r.warnings.length, 1);
    assert.equal(r.warnings[0].rfc, 'RFC-9999');
    assert.match(r.warnings[0].reason, /deferredDocs=true/);
    assert.match(r.warnings[0].reason, /2026-12-31/);
    assert.match(r.warnings[0].reason, /day\(s\) remaining/);
  });

  it('warns with OVERDUE when deferredDocs deadline has passed', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Final',
      requiresDocs: ['tutorial'],
      deferredDocs: true,
      deferredDocsDeadline: '2025-01-01',
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.deepEqual(r.failures, []);
    assert.match(r.warnings[0].reason, /OVERDUE/);
  });

  it('fails when deferredDocs:true but deadline missing', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Final',
      requiresDocs: ['tutorial'],
      deferredDocs: true,
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /deferredDocsDeadline.*missing/);
  });

  it('fails when deferredDocs:true but deadline is not an ISO date', () => {
    const fm = {
      id: 'RFC-9999',
      status: 'Final',
      requiresDocs: ['tutorial'],
      deferredDocs: true,
      deferredDocsDeadline: 'next quarter',
    };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /not an ISO date/);
  });

  it('fails when id is missing or malformed', () => {
    for (const id of [undefined, '', 'rfc-1', 'RFC-12']) {
      const r = validateRfc(
        { id, status: 'Approved', requiresDocs: [] },
        { docsDir: NO_DOCS_DIR, today: FIXED_TODAY },
      );
      assert.equal(r.failures.length, 1, `id=${JSON.stringify(id)} should fail`);
      assert.match(r.failures[0].reason, /invalid or missing 'id'/);
    }
  });

  it('fails when status is missing or unknown', () => {
    for (const status of [undefined, 'Frozen', '']) {
      const r = validateRfc(
        { id: 'RFC-0001', status, requiresDocs: [] },
        { docsDir: NO_DOCS_DIR, today: FIXED_TODAY },
      );
      assert.equal(r.failures.length, 1, `status=${JSON.stringify(status)} should fail`);
      assert.match(r.failures[0].reason, /invalid or missing 'status'/);
    }
  });

  it('fails when requiresDocs is not an array (and status is enforced)', () => {
    const fm = { id: 'RFC-0001', status: 'Approved', requiresDocs: 'tutorial' };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /invalid or missing 'requiresDocs'/);
  });

  it('fails when requiresDocs contains an unknown surface', () => {
    const fm = { id: 'RFC-0001', status: 'Approved', requiresDocs: ['mystery-surface'] };
    const r = validateRfc(fm, { docsDir: NO_DOCS_DIR, today: FIXED_TODAY });
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /unknown surface 'mystery-surface'/);
  });
});

// ------------------------------------------------------------ docsCoverage
// AISDLC-550: the citation check ("some doc mentions RFC-0006") is what let
// RFC-0006 Addendum A ship ~800 spec lines and five implemented modules with
// no documentation. `docsCoverage` upgrades it to a coverage check for RFCs
// that opt in.

describe('validateRfc — Draft status with Implemented lifecycle (AISDLC-856)', () => {
  const NO_DOCS_DIR = '/this/dir/does/not/exist';
  const FIXED_TODAY = new Date('2026-05-01T00:00:00Z');
  const base = { status: 'Draft', lifecycle: 'Implemented', requiresDocs: [] };
  it('fails an RFC outside the known set', () => {
    const r = validateRfc(
      { ...base, id: 'RFC-0999' },
      { docsDir: NO_DOCS_DIR, today: FIXED_TODAY },
    );
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /contradicts lifecycle/);
  });
});

describe('findCoverageGaps', () => {
  const withDocs = (files) => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-check-coverage-'));
    mkdirSync(join(root, 'concepts'), { recursive: true });
    for (const [name, body] of Object.entries(files)) {
      writeFileSync(join(root, 'concepts', name), body);
    }
    return root;
  };

  it('returns [] when every term appears in an RFC-citing doc', () => {
    const root = withDocs({
      'arch.md': '# Arch\n\nRFC-0006 defines Design CI and the exemplar bank.\n',
    });
    try {
      assert.deepEqual(findCoverageGaps(root, 'RFC-0006', ['Design CI', 'exemplar bank']), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('is case-insensitive on the term', () => {
    const root = withDocs({ 'arch.md': '# Arch\n\nRFC-0006: design ci boundary.\n' });
    try {
      assert.deepEqual(findCoverageGaps(root, 'RFC-0006', ['Design CI']), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports terms that appear in NO citing doc', () => {
    const root = withDocs({ 'arch.md': '# Arch\n\nRFC-0006 mentions Design CI only.\n' });
    try {
      assert.deepEqual(findCoverageGaps(root, 'RFC-0006', ['Design CI', 'exemplar bank']), [
        'exemplar bank',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does NOT credit coverage from a doc that never cites the RFC', () => {
    // The regression this whole mechanism exists for: prose about the concept
    // living somewhere unrelated must not satisfy the RFC's coverage.
    const root = withDocs({
      'cites.md': '# A\n\nRFC-0006 overview.\n',
      'unrelated.md': '# B\n\nThis page discusses the exemplar bank at length.\n',
    });
    try {
      assert.deepEqual(findCoverageGaps(root, 'RFC-0006', ['exemplar bank']), ['exemplar bank']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns [] for absent/empty coverage lists (backward compatible)', () => {
    const root = withDocs({ 'arch.md': '# Arch\n\nRFC-0006.\n' });
    try {
      assert.deepEqual(findCoverageGaps(root, 'RFC-0006', []), []);
      assert.deepEqual(findCoverageGaps(root, 'RFC-0006', undefined), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('validateRfc — docsCoverage', () => {
  const FIXED_TODAY = new Date('2026-05-01T00:00:00Z');
  const fixture = (docBody) => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-check-covval-'));
    mkdirSync(join(root, 'tutorials'), { recursive: true });
    writeFileSync(join(root, 'tutorials', 'walkthrough.md'), docBody);
    return root;
  };

  it('passes when declared terms are covered', () => {
    const root = fixture('# T\n\nRFC-9999 ships Design CI and an exemplar bank.\n');
    try {
      const fm = {
        id: 'RFC-9999',
        status: 'Approved',
        requiresDocs: ['tutorial'],
        docsCoverage: ['Design CI', 'exemplar bank'],
      };
      assert.deepEqual(validateRfc(fm, { docsDir: root, today: FIXED_TODAY }).failures, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails per uncovered term with an actionable reason', () => {
    const root = fixture('# T\n\nRFC-9999 ships Design CI.\n');
    try {
      const fm = {
        id: 'RFC-9999',
        status: 'Approved',
        requiresDocs: ['tutorial'],
        docsCoverage: ['Design CI', 'exemplar bank'],
      };
      const r = validateRfc(fm, { docsDir: root, today: FIXED_TODAY });
      assert.equal(r.failures.length, 1);
      assert.equal(r.failures[0].rfc, 'RFC-9999');
      assert.match(r.failures[0].reason, /exemplar bank/);
      assert.match(r.failures[0].reason, /document it/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when docsCoverage is present but not an array', () => {
    const root = fixture('# T\n\nRFC-9999.\n');
    try {
      const fm = {
        id: 'RFC-9999',
        status: 'Approved',
        requiresDocs: ['tutorial'],
        docsCoverage: 'Design CI',
      };
      const r = validateRfc(fm, { docsDir: root, today: FIXED_TODAY });
      assert.equal(r.failures.length, 1);
      assert.match(r.failures[0].reason, /invalid 'docsCoverage'/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('enforces coverage even when requiresDocs is empty (AISDLC-550 security review)', () => {
    // Regression guard: placed after the `requiresDocs.length === 0` early
    // return, an RFC could silently void a declared coverage promise by
    // emptying requiresDocs.
    const root = fixture('# T\n\nRFC-9999 exists.\n');
    try {
      const fm = {
        id: 'RFC-9999',
        status: 'Approved',
        requiresDocs: [],
        docsCoverage: ['exemplar bank'],
      };
      const r = validateRfc(fm, { docsDir: root, today: FIXED_TODAY });
      assert.equal(r.failures.length, 1);
      assert.match(r.failures[0].reason, /exemplar bank/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('skips coverage under deferredDocs but says so in the warning', () => {
    const root = fixture('# T\n\nRFC-9999 exists.\n');
    try {
      const fm = {
        id: 'RFC-9999',
        status: 'Final',
        requiresDocs: ['tutorial'],
        docsCoverage: ['exemplar bank'],
        deferredDocs: true,
        deferredDocsDeadline: '2026-12-31',
      };
      const r = validateRfc(fm, { docsDir: root, today: FIXED_TODAY });
      assert.deepEqual(r.failures, []);
      assert.equal(r.warnings.length, 1);
      assert.match(r.warnings[0].reason, /docsCoverage is also deferred and NOT enforced/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('leaves RFCs without docsCoverage behaving exactly as before', () => {
    const root = fixture('# T\n\nRFC-9999 in action.\n');
    try {
      const fm = { id: 'RFC-9999', status: 'Approved', requiresDocs: ['tutorial'] };
      assert.deepEqual(validateRfc(fm, { docsDir: root, today: FIXED_TODAY }).failures, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ----------------------------------------------------------- findReferences

describe('findReferences', () => {
  const tempDirs = [];
  after(() => {
    for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
  });

  it('returns true when at least one .md file mentions the RFC id', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-find-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'a.md'), '# A\n\nNo refs here.\n');
    writeFileSync(join(root, 'b.md'), '# B\n\nThis covers RFC-1234.\n');
    assert.equal(findReferences(root, 'RFC-1234'), true);
  });

  it('returns false when no file mentions the RFC id', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-find-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'a.md'), '# A\n\nNo refs.\n');
    assert.equal(findReferences(root, 'RFC-9999'), false);
  });

  it('returns false when surface dir does not exist (graceful)', () => {
    assert.equal(findReferences('/no/such/dir', 'RFC-0001'), false);
  });

  it('searches recursively into subdirectories', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-find-'));
    tempDirs.push(root);
    mkdirSync(join(root, 'sub'), { recursive: true });
    writeFileSync(join(root, 'sub', 'deep.md'), 'mentions RFC-7777.\n');
    assert.equal(findReferences(root, 'RFC-7777'), true);
  });

  it('skips non-.md files', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-find-'));
    tempDirs.push(root);
    writeFileSync(join(root, 'config.yaml'), 'mentions RFC-7777 but is yaml not md\n');
    assert.equal(findReferences(root, 'RFC-7777'), false);
  });
});

// ------------------------------------------------------------- listRfcFiles

describe('listRfcFiles', () => {
  it('skips the template and sorts deterministically', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-list-'));
    try {
      writeFileSync(join(root, 'RFC-0002-foo.md'), 'x');
      writeFileSync(join(root, 'RFC-0001-template.md'), 'x');
      writeFileSync(join(root, 'RFC-0003-bar.md'), 'x');
      writeFileSync(join(root, 'README.md'), 'x'); // not RFC-prefixed
      const files = listRfcFiles(root);
      assert.equal(files.length, 2);
      assert.match(files[0], /RFC-0002-foo\.md$/);
      assert.match(files[1], /RFC-0003-bar\.md$/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('throws on missing directory', () => {
    assert.throws(() => listRfcFiles('/no/such/dir'), /not found/);
  });

  it('exports the template filename so callers can override gracefully', () => {
    assert.equal(TEMPLATE_FILENAME, 'RFC-0001-template.md');
  });
});

// ----------------------------------------------- checkAllRfcs (integration)

function makeTempProject(rfcs, docs) {
  const root = mkdtempSync(join(tmpdir(), 'rfc-check-'));
  const rfcsDir = join(root, 'spec', 'rfcs');
  const docsDir = join(root, 'docs');
  mkdirSync(rfcsDir, { recursive: true });
  mkdirSync(docsDir, { recursive: true });
  for (const subdir of Object.values(SURFACE_TO_SUBDIR)) {
    mkdirSync(join(docsDir, subdir), { recursive: true });
  }
  for (const [name, content] of Object.entries(rfcs)) {
    writeFileSync(join(rfcsDir, name), content);
  }
  for (const [relPath, content] of Object.entries(docs)) {
    const full = join(docsDir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return { root, rfcsDir, docsDir };
}

function rfcFile(id, opts = {}) {
  const status = opts.status ?? 'Approved';
  const surfacesYaml = (opts.requiresDocs ?? []).map((s) => `  - ${s}`).join('\n');
  const requiresDocsBlock =
    opts.requiresDocs && opts.requiresDocs.length === 0
      ? 'requiresDocs: []'
      : `requiresDocs:\n${surfacesYaml}`;
  const deferredBlock = opts.deferredDocs
    ? `deferredDocs: true\ndeferredDocsDeadline: ${opts.deferredDocsDeadline ?? '2026-12-31'}\n`
    : '';
  return [
    '---',
    `id: ${id}`,
    `title: Synthetic ${id}`,
    `status: ${status}`,
    'author: Test',
    'created: 2026-01-01',
    'updated: 2026-01-01',
    requiresDocsBlock,
    deferredBlock.trim(),
    '---',
    `# ${id}`,
    '',
    'body',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n')
    .concat('\n');
}

describe('checkAllRfcs (integration)', () => {
  const tempRoots = [];
  after(() => {
    for (const r of tempRoots) rmSync(r, { recursive: true, force: true });
  });

  it('passes on a clean project: enforced + skipped + deferred all coexist', () => {
    const { root, rfcsDir, docsDir } = makeTempProject(
      {
        // Enforced and satisfied.
        'RFC-0100-clean.md': rfcFile('RFC-0100', {
          status: 'Approved',
          requiresDocs: ['tutorial', 'api-reference'],
        }),
        // Pre-sign-off — skipped, missing docs OK.
        'RFC-0101-draft.md': rfcFile('RFC-0101', {
          status: 'Draft',
          requiresDocs: ['tutorial'],
        }),
        // Strategic — passes vacuously.
        'RFC-0102-strategy.md': rfcFile('RFC-0102', {
          status: 'Approved',
          requiresDocs: [],
        }),
        // Deferred — warning.
        'RFC-0103-deferred.md': rfcFile('RFC-0103', {
          status: 'Final',
          requiresDocs: ['tutorial'],
          deferredDocs: true,
          deferredDocsDeadline: '2026-12-31',
        }),
      },
      {
        'tutorials/walk.md': '# Walk\n\nCovers RFC-0100 in detail.\n',
        'api-reference/api.md': '# API\n\nSee RFC-0100 reference.\n',
      },
    );
    tempRoots.push(root);
    const report = checkAllRfcs({ rfcsDir, docsDir });
    assert.deepEqual(report.failures, []);
    assert.equal(report.files.length, 4);
    // RFC-0101 is skipped (Draft); 0100, 0102, 0103 are enforced (last one defers).
    assert.equal(report.skippedCount, 1);
    assert.equal(report.enforcedCount, 3);
    assert.equal(report.warnings.length, 1);
    assert.equal(report.warnings[0].rfc, 'RFC-0103');
  });

  it('fails on a missing surface with named RFC + surface', () => {
    const { root, rfcsDir, docsDir } = makeTempProject(
      {
        'RFC-0200-missing.md': rfcFile('RFC-0200', {
          status: 'Approved',
          requiresDocs: ['tutorial', 'api-reference'],
        }),
      },
      {
        // Only the tutorial mentions it; api-reference does not.
        'tutorials/walk.md': '# Walk\n\nCovers RFC-0200.\n',
        'api-reference/other.md': '# Other\n\nNothing relevant.\n',
      },
    );
    tempRoots.push(root);
    const report = checkAllRfcs({ rfcsDir, docsDir });
    assert.equal(report.failures.length, 1);
    assert.equal(report.failures[0].rfc, 'RFC-0200');
    assert.equal(report.failures[0].surface, 'api-reference');
    assert.match(report.failures[0].reason, /docs\/api-reference\//);
  });

  it('does NOT fail on Draft RFCs with no docs (status: Draft is skipped)', () => {
    const { root, rfcsDir, docsDir } = makeTempProject(
      {
        'RFC-0300-draft.md': rfcFile('RFC-0300', {
          status: 'Draft',
          requiresDocs: ['tutorial', 'api-reference', 'operator-runbook'],
        }),
      },
      {},
    );
    tempRoots.push(root);
    const report = checkAllRfcs({ rfcsDir, docsDir });
    assert.deepEqual(report.failures, []);
    assert.equal(report.skippedCount, 1);
  });

  it('passes vacuously when requiresDocs is []', () => {
    const { root, rfcsDir, docsDir } = makeTempProject(
      {
        'RFC-0400-vacuous.md': rfcFile('RFC-0400', {
          status: 'Approved',
          requiresDocs: [],
        }),
      },
      {},
    );
    tempRoots.push(root);
    const report = checkAllRfcs({ rfcsDir, docsDir });
    assert.deepEqual(report.failures, []);
    assert.equal(report.enforcedCount, 1);
  });

  it('rejects malformed frontmatter with a clear error', () => {
    const { root, rfcsDir, docsDir } = makeTempProject(
      {
        // Opens fence but never closes it.
        'RFC-0500-broken.md': '---\nid: RFC-0500\ntitle: Broken\n# closing fence missing\n',
      },
      {},
    );
    tempRoots.push(root);
    const report = checkAllRfcs({ rfcsDir, docsDir });
    assert.equal(report.failures.length, 1);
    assert.match(report.failures[0].reason, /malformed frontmatter/);
  });

  it('skips the template even if it would fail (placeholder values)', () => {
    const { root, rfcsDir, docsDir } = makeTempProject(
      {
        // The template carries placeholder `id: RFC-NNNN` and `created: YYYY-MM-DD`
        // which would fail the schema. The script must skip it by filename.
        'RFC-0001-template.md': '---\nid: RFC-NNNN\nstatus: Draft\nrequiresDocs: []\n---\n',
        'RFC-0600-real.md': rfcFile('RFC-0600', {
          status: 'Approved',
          requiresDocs: [],
        }),
      },
      {},
    );
    tempRoots.push(root);
    const report = checkAllRfcs({ rfcsDir, docsDir });
    assert.deepEqual(report.failures, []);
    assert.equal(report.files.length, 1);
  });
});

// --------------------------------------- collectRfcTransitionsFromGit

describe('collectRfcTransitionsFromGit', () => {
  it('returns [] when baseRef is falsy/not provided', () => {
    assert.deepEqual(
      collectRfcTransitionsFromGit({ rfcsDir: '/any', repoRoot: '/any', baseRef: '' }),
      [],
    );
    assert.deepEqual(
      collectRfcTransitionsFromGit({ rfcsDir: '/any', repoRoot: '/any', baseRef: null }),
      [],
    );
    assert.deepEqual(
      collectRfcTransitionsFromGit({ rfcsDir: '/any', repoRoot: '/any', baseRef: undefined }),
      [],
    );
  });

  it('returns [] gracefully when git is unavailable (bad repoRoot)', () => {
    // /tmp is not a git repo — execSync will throw; function should not propagate the error.
    const result = collectRfcTransitionsFromGit({
      rfcsDir: '/tmp/no-such-rfcs',
      repoRoot: '/tmp',
      baseRef: 'HEAD~1',
    });
    assert.deepEqual(result, []);
  });

  it('returns [] when baseRef points to no RFC changes in actual repo', () => {
    // Use the real repo but diff a range known to have no RFC changes: HEAD..HEAD (empty diff).
    const result = collectRfcTransitionsFromGit({
      rfcsDir: join(__dirname, '..', 'spec', 'rfcs'),
      repoRoot: join(__dirname, '..'),
      baseRef: 'HEAD',
    });
    // HEAD..HEAD → no changed files → empty array.
    assert.deepEqual(result, []);
  });

  it('is exported (API contract)', () => {
    assert.equal(typeof collectRfcTransitionsFromGit, 'function');
  });
});

// ------------------------------------------------------- reportAndExit + CLI

describe('reportAndExit', () => {
  it('returns 0 on a clean report', () => {
    const code = reportAndExit({
      files: ['x'],
      failures: [],
      warnings: [],
      enforcedCount: 1,
      skippedCount: 0,
    });
    assert.equal(code, 0);
  });

  it('returns 1 when failures present', () => {
    const code = reportAndExit({
      files: ['x'],
      failures: [{ rfc: 'RFC-0001', surface: 'tutorial', reason: 'no doc' }],
      warnings: [],
      enforcedCount: 1,
      skippedCount: 0,
    });
    assert.equal(code, 1);
  });
});

describe('CLI', () => {
  it('exits 0 against the real workspace (regression safety net for this repo)', () => {
    // Run without args; defaults to the repo's spec/rfcs and docs/. Per
    // AISDLC-69.3 task spec this should pass (RFC-0006 deferred, RFC-0008
    // covered, all others Draft and skipped).
    // GITHUB_BASE_REF is dropped so the lifecycle check (owned by the RFC
    // Lifecycle Gate job, which has the PR body) does not run here.
    const env = { ...process.env };
    delete env.GITHUB_BASE_REF;
    const r = spawnSync('node', [SCRIPT], { encoding: 'utf-8', env });
    assert.equal(
      r.status,
      0,
      `expected current workspace to pass; stdout=${r.stdout} stderr=${r.stderr}`,
    );
    assert.match(r.stdout, /\[rfc-check\] OK:/);
  });

  it('exits 1 against a project with a missing surface', () => {
    const root = mkdtempSync(join(tmpdir(), 'rfc-check-cli-'));
    const rfcsDir = join(root, 'spec', 'rfcs');
    const docsDir = join(root, 'docs');
    mkdirSync(rfcsDir, { recursive: true });
    mkdirSync(join(docsDir, 'tutorials'), { recursive: true });
    writeFileSync(
      join(rfcsDir, 'RFC-0700-missing.md'),
      rfcFile('RFC-0700', { status: 'Approved', requiresDocs: ['tutorial'] }),
    );
    writeFileSync(join(docsDir, 'tutorials', 'unrelated.md'), '# Unrelated\n');
    const r = spawnSync('node', [SCRIPT, '--rfcs-dir', rfcsDir, '--docs-dir', docsDir], {
      encoding: 'utf-8',
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\[rfc-check\] FAIL/);
    assert.match(r.stderr, /RFC-0700/);
    rmSync(root, { recursive: true, force: true });
  });

  it('exits 2 on unknown argument', () => {
    const r = spawnSync('node', [SCRIPT, '--bogus'], { encoding: 'utf-8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Unknown argument/);
  });

  it('--help prints usage and exits 0', () => {
    const r = spawnSync('node', [SCRIPT, '--help'], { encoding: 'utf-8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Usage:/);
  });

  it('--base-ref HEAD produces no lifecycle violations (HEAD..HEAD = empty diff)', () => {
    // When diffing HEAD against itself there are no changed RFC files, so the
    // lifecycle check short-circuits cleanly. This verifies the wiring works
    // end-to-end without needing a fabricated diff.
    const r = spawnSync('node', [SCRIPT, '--base-ref', 'HEAD'], { encoding: 'utf-8' });
    assert.equal(
      r.status,
      0,
      `expected exit 0 with --base-ref HEAD; stdout=${r.stdout} stderr=${r.stderr}`,
    );
    // Both phases should report OK.
    assert.match(r.stdout, /\[rfc-check\] OK:/);
    assert.match(r.stdout, /\[rfc-lifecycle\] OK:/);
  });

  it('--base-ref with --pr-body override propagates the PR body to lifecycle check', () => {
    // No RFC files changed in HEAD..HEAD, so override marker has nothing to override —
    // the test verifies the flag is accepted without error.
    const marker = '<!-- ai-sdlc:lifecycle-jump-approved-by:test reason:unit-test -->';
    const r = spawnSync('node', [SCRIPT, '--base-ref', 'HEAD', '--pr-body', marker], {
      encoding: 'utf-8',
    });
    assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
  });

  it('GITHUB_BASE_REF env var triggers lifecycle check when --base-ref is absent', () => {
    // Simulate what GitHub Actions sets for pull_request events.
    // origin/nonexistent-branch will not resolve, so collectRfcTransitionsFromGit
    // degrades gracefully (returns []) and the lifecycle check reports 0 clean transitions.
    // The key assertion: the [rfc-lifecycle] OK line IS printed, proving the check fired.
    const r = spawnSync('node', [SCRIPT], {
      encoding: 'utf-8',
      env: { ...process.env, GITHUB_BASE_REF: 'nonexistent-branch-for-test' },
    });
    assert.equal(r.status, 0, `stdout=${r.stdout} stderr=${r.stderr}`);
    assert.match(r.stdout, /\[rfc-check\] OK:/);
    // Lifecycle check code path was entered — report line is present even with empty diff.
    assert.match(r.stdout, /\[rfc-lifecycle\] OK:/);
  });
});

// ------------------------------------------- checkPublishedDocs (AISDLC-1316)

describe('checkPublishedDocs', () => {
  const impl = (id, requiresDocs, extra = {}) => ({
    id,
    lifecycle: 'Implemented',
    requiresDocs,
    ...extra,
  });
  const empty = { gaps: [], exempt: [] };

  it('fails naming the RFC when requiresDocs is []', () => {
    const f = checkPublishedDocs([impl('RFC-0100', [])], empty);
    assert.equal(f.length, 1);
    assert.equal(f[0].rfc, 'RFC-0100');
  });

  it('fails when only operator-runbook is declared', () => {
    const f = checkPublishedDocs([impl('RFC-0101', ['operator-runbook'])], empty);
    assert.equal(f[0].rfc, 'RFC-0101');
  });

  it('fails when deferredDocs is true without a published surface', () => {
    const fm = impl('RFC-0102', [], { deferredDocs: true, deferredDocsDeadline: '2026-01-01' });
    assert.equal(checkPublishedDocs([fm], empty)[0].rfc, 'RFC-0102');
  });

  it('passes with a published surface, incl. concept', () => {
    assert.deepEqual(checkPublishedDocs([impl('RFC-0103', ['concept'])], empty), []);
    assert.deepEqual(checkPublishedDocs([impl('RFC-0104', ['tutorial'])], empty), []);
  });

  it('ignores non-Implemented lifecycles', () => {
    assert.deepEqual(
      checkPublishedDocs([{ id: 'RFC-0105', lifecycle: 'Signed Off', requiresDocs: [] }], empty),
      [],
    );
  });

  it('passes a gaps entry that is still needed and on the base baseline', () => {
    const b = { gaps: ['RFC-0100'], exempt: [] };
    assert.deepEqual(checkPublishedDocs([impl('RFC-0100', [])], b, b), []);
  });

  it('fails a gaps entry that no longer needs to be there', () => {
    const b = { gaps: ['RFC-0100'], exempt: [] };
    const f = checkPublishedDocs([impl('RFC-0100', ['concept'])], b, b);
    assert.match(f[0].reason, /no longer needed/);
  });

  it('fails a gaps entry absent from the base-ref baseline', () => {
    const b = { gaps: ['RFC-0100'], exempt: [] };
    const f = checkPublishedDocs([impl('RFC-0100', [])], b, empty);
    assert.match(f[0].reason, /absent from the baseline on the base ref/);
  });

  it('exempt with a reason passes; without a reason fails', () => {
    const ok = { gaps: [], exempt: [{ id: 'RFC-0100', reason: 'internal only' }] };
    assert.deepEqual(checkPublishedDocs([impl('RFC-0100', [])], ok), []);
    const bad = { gaps: [], exempt: [{ id: 'RFC-0100', reason: '  ' }, { id: 'RFC-0101' }, 'x'] };
    const f = checkPublishedDocs([impl('RFC-0100', [])], bad);
    assert.equal(f.length, 3);
    assert.match(f[0].reason, /non-empty 'reason'/);
  });
});

// ---------------------------------------------------------- Module hygiene

describe('module exports', () => {
  it('exports the surface→subdir map matching the schema enum', () => {
    assert.deepEqual(Object.keys(SURFACE_TO_SUBDIR).sort(), [
      'api-reference',
      'concept',
      'example',
      'getting-started',
      'operator-runbook',
      'tutorial',
    ]);
  });

  it('exports the known statuses set matching the RFC schema enum and lifecycle', () => {
    assert.deepEqual([...KNOWN_STATUSES].sort(), [
      'Approved',
      'Draft',
      'Final',
      'Implemented',
      'Ready for Review',
      'Rejected',
      'Signed Off',
      'Superseded',
      'Under Review',
      'Withdrawn',
    ]);
  });

  it('every status value under spec/rfcs is a known status', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'spec', 'rfcs');
    const bad = [];
    for (const f of readdirSync(dir)) {
      if (!/^RFC-\d+.*\.md$/.test(f) || f === TEMPLATE_FILENAME) continue;
      const fm = readFileSync(join(dir, f), 'utf8').match(/^---\n([\s\S]*?)\n---/);
      const m = fm && fm[1].match(/^status:\s*['"]?([^'"\n]+?)['"]?\s*$/m);
      if (m && !KNOWN_STATUSES.has(m[1])) bad.push(`${f}: ${m[1]}`);
    }
    assert.deepEqual(bad, []);
  });

  it('exports the assumes-ok lifecycle set matching the AISDLC-311 contract', () => {
    assert.deepEqual([...ASSUMES_OK_LIFECYCLES].sort(), [
      'Implemented',
      'Ready for Review',
      'Signed Off',
      'Superseded',
    ]);
  });

  it('exports the requires-ok lifecycle set (Implemented only)', () => {
    assert.deepEqual([...REQUIRES_OK_LIFECYCLES], ['Implemented']);
  });
});

// ----------------------------------------------- AISDLC-311 dep semantics

describe('sourceImportsAny (import scanner)', () => {
  it('returns false for empty input', () => {
    assert.equal(sourceImportsAny('', ['path/to/file.ts']), false);
    assert.equal(sourceImportsAny('import foo from "bar";', []), false);
    assert.equal(sourceImportsAny(null, ['path/to/file.ts']), false);
  });

  it('detects a relative ESM import matching the basename', () => {
    const src = `import { foo } from '../sa-scoring/revision-proposal';\n`;
    assert.equal(sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']), true);
  });

  it('detects a package ESM import containing the last two path segments', () => {
    const src = `import { foo } from '@ai-sdlc/orchestrator/sa-scoring/revision-proposal';\n`;
    assert.equal(sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']), true);
  });

  it('detects a side-effect ESM import', () => {
    const src = `import '@ai-sdlc/orchestrator/sa-scoring/revision-proposal';\n`;
    assert.equal(sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']), true);
  });

  it('detects a dynamic import()', () => {
    const src = `const m = await import('../sa-scoring/revision-proposal.js');\n`;
    assert.equal(sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']), true);
  });

  it('detects a CommonJS require()', () => {
    const src = `const { foo } = require('../sa-scoring/revision-proposal');\n`;
    assert.equal(sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']), true);
  });

  it('returns false when no module specifier matches', () => {
    const src = `import { foo } from '../something-else';\n`;
    assert.equal(
      sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']),
      false,
    );
  });

  it('returns false when source has no import / require at all', () => {
    const src = `function add(a, b) { return a + b; }\n`;
    assert.equal(
      sourceImportsAny(src, ['orchestrator/src/sa-scoring/revision-proposal.ts']),
      false,
    );
  });
});

describe('checkRequiresImport', () => {
  let tmpDir;
  after(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns null when implementedBy is missing on either side', () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'rfc-check-imp-'));
    assert.equal(checkRequiresImport(tmpDir, [], ['x.ts']), null);
    assert.equal(checkRequiresImport(tmpDir, ['y.ts'], []), null);
    assert.equal(checkRequiresImport(tmpDir, [], []), null);
  });

  it('returns null when none of the rfc files exist on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-check-imp-'));
    try {
      assert.equal(checkRequiresImport(dir, ['does/not/exist.ts'], ['also/missing.ts']), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns true when an rfc file imports the dep', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-check-imp-'));
    try {
      mkdirSync(join(dir, 'src'), { recursive: true });
      writeFileSync(join(dir, 'src/consumer.ts'), `import { foo } from '../dep/module';\n`);
      assert.equal(checkRequiresImport(dir, ['src/consumer.ts'], ['dep/module.ts']), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns false when rfc files exist but none import the dep', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-check-imp-'));
    try {
      mkdirSync(join(dir, 'src'), { recursive: true });
      writeFileSync(join(dir, 'src/consumer.ts'), `import { something } from 'unrelated';\n`);
      assert.equal(
        checkRequiresImport(dir, ['src/consumer.ts'], ['dep/specific-module.ts']),
        false,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('readRfcLifecycle', () => {
  it('returns null for an invalid RFC id', () => {
    assert.equal(readRfcLifecycle('/tmp', 'not-an-rfc-id'), null);
  });

  it('returns null when rfcsDir does not exist', () => {
    assert.equal(readRfcLifecycle('/does/not/exist/at/all', 'RFC-9999'), null);
  });

  it('reads explicit lifecycle from frontmatter', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-lifecycle-'));
    try {
      writeFileSync(
        join(dir, 'RFC-0042-foo.md'),
        '---\nid: RFC-0042\nlifecycle: Signed Off\n---\nbody\n',
      );
      assert.equal(readRfcLifecycle(dir, 'RFC-0042'), 'Signed Off');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to status:Implemented when lifecycle is absent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-lifecycle-'));
    try {
      writeFileSync(
        join(dir, 'RFC-0042-foo.md'),
        '---\nid: RFC-0042\nstatus: Implemented\n---\nbody\n',
      );
      assert.equal(readRfcLifecycle(dir, 'RFC-0042'), 'Implemented');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maps legacy status:Approved → Signed Off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-lifecycle-'));
    try {
      writeFileSync(
        join(dir, 'RFC-0042-foo.md'),
        '---\nid: RFC-0042\nstatus: Approved\n---\nbody\n',
      );
      assert.equal(readRfcLifecycle(dir, 'RFC-0042'), 'Signed Off');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maps legacy status:Under Review → Ready for Review', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-lifecycle-'));
    try {
      writeFileSync(
        join(dir, 'RFC-0042-foo.md'),
        '---\nid: RFC-0042\nstatus: Under Review\n---\nbody\n',
      );
      assert.equal(readRfcLifecycle(dir, 'RFC-0042'), 'Ready for Review');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null when no matching file is found', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-lifecycle-'));
    try {
      writeFileSync(join(dir, 'RFC-0042-foo.md'), '---\nid: RFC-0042\nlifecycle: Draft\n---\n');
      assert.equal(readRfcLifecycle(dir, 'RFC-9999'), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('validateRfcDependencies', () => {
  let dir;
  after(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function setupRfcs(entries) {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(join(tmpdir(), 'rfc-deps-'));
    for (const [filename, content] of Object.entries(entries)) {
      writeFileSync(join(dir, filename), content);
    }
    return dir;
  }

  it('passes when requires and assumes are both empty', () => {
    const rfcsDir = setupRfcs({});
    const { failures, warnings } = validateRfcDependencies({ id: 'RFC-0042' }, { rfcsDir });
    assert.deepEqual(failures, []);
    assert.deepEqual(warnings, []);
  });

  it('hard-fails when the same RFC is in both requires and assumes', () => {
    const rfcsDir = setupRfcs({
      'RFC-0001-x.md': '---\nid: RFC-0001\nlifecycle: Implemented\n---\n',
    });
    const { failures } = validateRfcDependencies(
      { id: 'RFC-0042', requires: ['RFC-0001'], assumes: ['RFC-0001'] },
      { rfcsDir },
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0].reason, /BOTH 'requires:' and 'assumes:'/);
  });

  it('hard-fails when a requires entry is not a valid RFC id', () => {
    const rfcsDir = setupRfcs({});
    const { failures } = validateRfcDependencies(
      { id: 'RFC-0042', requires: ['not-an-rfc'] },
      { rfcsDir },
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0].reason, /not a valid RFC id/);
  });

  it('hard-fails when a requires entry references a missing file', () => {
    const rfcsDir = setupRfcs({});
    const { failures } = validateRfcDependencies(
      { id: 'RFC-0042', requires: ['RFC-9876'] },
      { rfcsDir },
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0].reason, /does not resolve to a file/);
  });

  it('hard-fails when an assumes entry references a missing file', () => {
    const rfcsDir = setupRfcs({});
    const { failures } = validateRfcDependencies(
      { id: 'RFC-0042', assumes: ['RFC-9876'] },
      { rfcsDir },
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0].reason, /does not resolve to a file/);
  });

  it('warns when assumes references a Draft RFC (design surface not yet stable)', () => {
    const rfcsDir = setupRfcs({
      'RFC-0001-x.md': '---\nid: RFC-0001\nlifecycle: Draft\n---\n',
    });
    const { failures, warnings } = validateRfcDependencies(
      { id: 'RFC-0042', assumes: ['RFC-0001'] },
      { rfcsDir },
    );
    assert.deepEqual(failures, []);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].reason, /lifecycle 'Draft'/);
  });

  it('passes when assumes references a Ready-for-Review RFC', () => {
    const rfcsDir = setupRfcs({
      'RFC-0001-x.md': '---\nid: RFC-0001\nlifecycle: Ready for Review\n---\n',
    });
    const { failures, warnings } = validateRfcDependencies(
      { id: 'RFC-0042', assumes: ['RFC-0001'] },
      { rfcsDir },
    );
    assert.deepEqual(failures, []);
    assert.deepEqual(warnings, []);
  });

  it('passes when requires references an RFC and no implementedBy is declared', () => {
    const rfcsDir = setupRfcs({
      'RFC-0001-x.md': '---\nid: RFC-0001\nlifecycle: Implemented\n---\n',
    });
    const { failures, warnings } = validateRfcDependencies(
      { id: 'RFC-0042', requires: ['RFC-0001'] },
      { rfcsDir },
    );
    assert.deepEqual(failures, []);
    assert.deepEqual(warnings, []);
  });

  it('warns "suggests assumes:" when requires declared but no actual import found', () => {
    // Build a temporary repo tree where consumer.ts does NOT import dep.ts.
    const repoRoot = mkdtempSync(join(tmpdir(), 'rfc-deps-repo-'));
    try {
      mkdirSync(join(repoRoot, 'src'), { recursive: true });
      writeFileSync(join(repoRoot, 'src/consumer.ts'), `// no imports here\n`);
      writeFileSync(join(repoRoot, 'src/dep.ts'), `export const x = 1;\n`);
      const rfcsDir = join(repoRoot, 'spec/rfcs');
      mkdirSync(rfcsDir, { recursive: true });
      writeFileSync(
        join(rfcsDir, 'RFC-0001-dep.md'),
        '---\nid: RFC-0001\nlifecycle: Implemented\nimplementedBy:\n  - src/dep.ts\n---\n',
      );
      const { failures, warnings } = validateRfcDependencies(
        {
          id: 'RFC-0042',
          requires: ['RFC-0001'],
          implementedBy: ['src/consumer.ts'],
        },
        { rfcsDir, repoRoot },
      );
      assert.deepEqual(failures, []);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0].reason, /no actual import detected/);
      assert.match(warnings[0].reason, /move 'RFC-0001' to 'assumes:'/);
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it('does not warn when an actual import IS detected', () => {
    const repoRoot = mkdtempSync(join(tmpdir(), 'rfc-deps-repo-'));
    try {
      mkdirSync(join(repoRoot, 'src'), { recursive: true });
      writeFileSync(join(repoRoot, 'src/consumer.ts'), `import { x } from './dep';\n`);
      writeFileSync(join(repoRoot, 'src/dep.ts'), `export const x = 1;\n`);
      const rfcsDir = join(repoRoot, 'spec/rfcs');
      mkdirSync(rfcsDir, { recursive: true });
      writeFileSync(
        join(rfcsDir, 'RFC-0001-dep.md'),
        '---\nid: RFC-0001\nlifecycle: Implemented\nimplementedBy:\n  - src/dep.ts\n---\n',
      );
      const { failures, warnings } = validateRfcDependencies(
        {
          id: 'RFC-0042',
          requires: ['RFC-0001'],
          implementedBy: ['src/consumer.ts'],
        },
        { rfcsDir, repoRoot },
      );
      assert.deepEqual(failures, []);
      assert.deepEqual(warnings, []);
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it('returns empty when rfcsDir is omitted (semantic-conflict only)', () => {
    const { failures, warnings } = validateRfcDependencies(
      { id: 'RFC-0042', requires: ['RFC-0001'] },
      {},
    );
    assert.deepEqual(failures, []);
    assert.deepEqual(warnings, []);
  });
});

// ------------------------------------------------------ runtimeEvidence

const evidenceRfc = (lifecycle, entries) =>
  `---\nid: RFC-9999\nlifecycle: ${lifecycle}\nstatus: Implemented\nruntimeEvidence:\n${entries}\n---\n# Body\n`;
const evEntry = (cap, status, owner) =>
  `  - capability: ${cap}\n    status: ${status}\n    evidence: e\n    date: '2026-09-30'` +
  (owner ? `\n    owner: ${owner}` : '');

describe('validateRuntimeEvidence', () => {
  it('returns nothing when the block is absent', () => {
    const r = validateRuntimeEvidence('---\nid: RFC-9999\n---\n', 'RFC-9999');
    assert.deepEqual(r, { failures: [], warnings: [] });
  });

  it('warns once per degraded or shadow entry on an Implemented RFC, naming RFC, capability, owner', () => {
    const src = evidenceRfc(
      'Implemented',
      [
        evEntry('dor.stage-b', 'degraded', 'OWN-1'),
        evEntry('sa.layer3', 'shadow'),
        evEntry('estimation.stage-b', 'live'),
      ].join('\n'),
    );
    const r = validateRuntimeEvidence(src, 'RFC-9999');
    assert.deepEqual(r.failures, []);
    assert.equal(r.warnings.length, 2);
    assert.equal(r.warnings[0].rfc, 'RFC-9999');
    assert.match(r.warnings[0].reason, /dor\.stage-b.*degraded.*OWN-1/);
    assert.match(r.warnings[1].reason, /sa\.layer3.*shadow.*owner: none/);
  });

  it('does not warn on a non-Implemented RFC', () => {
    const r = validateRuntimeEvidence(
      evidenceRfc('Signed Off', evEntry('dor.stage-b', 'degraded')),
      'RFC-9999',
    );
    assert.deepEqual(r.warnings, []);
  });

  it('fails on an unknown capability id, but accepts one declared via extraCapabilityIds', () => {
    const src = evidenceRfc('Implemented', evEntry('made.up', 'live'));
    const bad = validateRuntimeEvidence(src, 'RFC-9999');
    assert.equal(bad.failures.length, 1);
    assert.match(bad.failures[0].reason, /unknown capability 'made\.up'/);
    assert.deepEqual(
      validateRuntimeEvidence(src, 'RFC-9999', { extraCapabilityIds: ['made.up'] }).failures,
      [],
    );
  });

  it('does not warn on a not-applicable entry', () => {
    const r = validateRuntimeEvidence(
      evidenceRfc('Implemented', evEntry('dor.stage-b', 'not-applicable')),
      'RFC-9999',
    );
    assert.deepEqual(r, { failures: [], warnings: [] });
  });

  it('fails on missing/empty evidence, a bad date, and duplicate runtimeEvidence keys', () => {
    const noEvidence = "  - capability: dor.stage-b\n    status: live\n    date: '2026-09-30'";
    const badDate =
      '  - capability: dor.stage-b\n    status: live\n    evidence: e\n    date: soon';
    for (const entries of [noEvidence, badDate]) {
      const r = validateRuntimeEvidence(evidenceRfc('Implemented', entries), 'RFC-9999');
      assert.equal(r.failures.length, 1);
      assert.match(r.failures[0].reason, /malformed/);
    }
    const dup = `---\nlifecycle: Implemented\nruntimeEvidence: []\nruntimeEvidence:\n${evEntry('dor.stage-b', 'live')}\n---\n`;
    const d = validateRuntimeEvidence(dup, 'RFC-9999');
    assert.equal(d.failures.length, 1);
    assert.match(d.failures[0].reason, /could not be parsed/);
  });

  it('fails on a non-list, non-mapping entry, missing capability, and unknown status', () => {
    assert.equal(
      validateRuntimeEvidence('---\nlifecycle: Implemented\nruntimeEvidence: nope\n---\n', 'R')
        .failures.length,
      1,
    );
    assert.equal(
      validateRuntimeEvidence(evidenceRfc('Implemented', '  - just-a-string'), 'R').failures.length,
      1,
    );
    assert.equal(
      validateRuntimeEvidence(evidenceRfc('Implemented', '  - status: live'), 'R').failures.length,
      1,
    );
    const r = validateRuntimeEvidence(
      evidenceRfc('Implemented', evEntry('dor.stage-b', 'bogus')),
      'R',
    );
    assert.match(r.failures[0].reason, /unknown status 'bogus'/);
  });
});

describe('checkAllRfcs — runtimeEvidence', () => {
  it('fails the check for an unknown capability and exits zero for warnings only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-evidence-'));
    try {
      const rfcs = join(dir, 'rfcs');
      mkdirSync(rfcs);
      const write = (name, body) => writeFileSync(join(rfcs, name), body);
      mkdirSync(join(dir, 'concepts'));
      writeFileSync(join(dir, 'concepts', 'c.md'), 'RFC-9001 RFC-9002\n');
      const fm = (id, entries) =>
        `---\nid: ${id}\ntitle: Test RFC\nstatus: Approved\nlifecycle: Implemented\nauthor: a\ncreated: 2026-01-01\nupdated: 2026-01-01\nrequiresDocs:\n  - concept\nruntimeEvidence:\n${entries}\n---\n# ${id}\n`;
      write('RFC-9001-warn.md', fm('RFC-9001', evEntry('dor.stage-b', 'degraded', 'OWN-1')));
      let run = spawnSync(
        process.execPath,
        [SCRIPT, '--rfcs-dir', rfcs, '--docs-dir', dir, '--baseline', join(dir, 'none.json')],
        {
          encoding: 'utf-8',
        },
      );
      assert.equal(run.status, 0);
      assert.match(run.stdout, /WARN RFC-9001: capability 'dor\.stage-b' is degraded/);
      write('RFC-9002-bad.md', fm('RFC-9002', evEntry('nope.cap', 'live')));
      run = spawnSync(
        process.execPath,
        [SCRIPT, '--rfcs-dir', rfcs, '--docs-dir', dir, '--baseline', join(dir, 'none.json')],
        {
          encoding: 'utf-8',
        },
      );
      assert.equal(run.status, 1);
      assert.match(run.stderr, /unknown capability 'nope\.cap'/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('KNOWN_CAPABILITY_IDS', () => {
  it('matches the built-in capability registry exactly', () => {
    const src = readFileSync(
      join(__dirname, '..', 'reference', 'src', 'capabilities', 'registry.ts'),
      'utf-8',
    );
    const start = src.indexOf('BUILT_IN_CAPABILITIES');
    const ids = [...src.slice(start).matchAll(/(?:judgment\(\s*|id:\s*)'([a-z0-9.-]+)'/g)].map(
      (m) => m[1],
    );
    assert.deepEqual([...KNOWN_CAPABILITY_IDS].sort(), [...new Set(ids)].sort());
  });
});

describe('rfc.schema.json runtimeEvidence', () => {
  const req = createRequire(join(__dirname, '..', 'reference', 'package.json'));
  const Ajv2020 = req('ajv/dist/2020.js').default ?? req('ajv/dist/2020.js');
  const addFormats = req('ajv-formats').default ?? req('ajv-formats');
  const schema = JSON.parse(
    readFileSync(join(__dirname, '..', 'spec', 'schemas', 'rfc.schema.json'), 'utf-8'),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const base = {
    id: 'RFC-9999',
    title: 'Test RFC',
    status: 'Draft',
    author: 'a',
    created: '2026-01-01',
    updated: '2026-01-01',
    requiresDocs: [],
  };
  const good = { capability: 'dor.stage-b', status: 'degraded', evidence: 'e', date: '2026-09-30' };

  it('accepts a well-formed list, an empty list, and an owner', () => {
    assert.ok(validate({ ...base, runtimeEvidence: [good, { ...good, owner: 'OWN-1' }] }));
    assert.ok(validate({ ...base, runtimeEvidence: [] }));
    assert.ok(validate(base));
  });

  it('rejects an unknown status and a missing capability', () => {
    assert.equal(validate({ ...base, runtimeEvidence: [{ ...good, status: 'bogus' }] }), false);
    const { capability: _c, ...noCap } = good;
    assert.equal(validate({ ...base, runtimeEvidence: [noCap] }), false);
  });
});

describe('AISDLC-764: OQ-resolution marker scan', () => {
  const rfc = (oq) =>
    `---\nid: RFC-9999\n---\n# T\n\n## Summary\n**Resolution:** not an OQ\n\n## Open Questions\n${oq}\n\n## Next\nRESOLVED: elsewhere\n`;

  it('openQuestionsLines returns only the OQ section', () => {
    assert.deepEqual(
      openQuestionsLines(rfc('- OQ-1 a')).filter((l) => l.trim()),
      ['- OQ-1 a'],
    );
    assert.deepEqual(openQuestionsLines(null), []);
  });

  it('flags each marker form added in Open Questions and ignores other sections', () => {
    for (const marker of ['**Resolution:** use A', 'RESOLVED: use A', '\u2705 RESOLVED use A']) {
      const added = findNewOqResolutionMarkers(rfc('- OQ-1 a'), rfc(`- OQ-1 a\n  ${marker}`));
      assert.equal(added.length, 1, marker);
    }
    assert.deepEqual(findNewOqResolutionMarkers(rfc('- OQ-1 a'), rfc('- OQ-1 a')), []);
  });

  it('does not flag a pre-existing marker, but flags a new RFC with one', () => {
    const withMarker = rfc('- OQ-1\n  **Resolution:** done');
    assert.deepEqual(findNewOqResolutionMarkers(withMarker, withMarker), []);
    assert.equal(findNewOqResolutionMarkers(null, withMarker).length, 1);
  });

  it('detects a marker under each numbered / lettered / suffixed heading form', () => {
    const forms = [
      '## 8. Open Questions',
      '## 13. Open Questions',
      '## B.12 Open Questions \u2014 Final Dispositions',
      '## Open Questions (Remaining)',
      '### Open Questions',
    ];
    for (const heading of forms) {
      const doc = (oq) => `# T\n\n## Summary\n\n${heading}\n${oq}\n\n## Next\nx\n`;
      const added = findNewOqResolutionMarkers(
        doc('- OQ-1 a'),
        doc('- OQ-1 a\n  **Resolution:** A'),
      );
      assert.equal(added.length, 1, heading);
    }
  });

  it('section end: ### inside a ## section stays in; next ## ends; ### section ends at ### or ##', () => {
    const inner = '## Open Questions\nq1\n### Sub\nq2\n## After\nout\n';
    assert.deepEqual(openQuestionsLines(inner), ['q1', '### Sub', 'q2']);
    const h3 = '### Open Questions\nq1\n#### Deep\nq2\n### Sibling\nout\n';
    assert.deepEqual(openQuestionsLines(h3), ['q1', '#### Deep', 'q2']);
    assert.deepEqual(openQuestionsLines('### Open Questions\nq1\n## Top\nout\n'), ['q1']);
  });

  it('corpus: every level-2/3 "Open Questions" heading in spec/rfcs matches the scan regex', () => {
    const dir = join(__dirname, '..', 'spec', 'rfcs');
    const missed = [];
    for (const f of listRfcFiles(dir)) {
      for (const line of readFileSync(f, 'utf-8').split('\n')) {
        if (/^#{2,3}\s/.test(line) && /Open Questions/i.test(line)) {
          if (!OQ_SECTION_HEADING_REGEX.test(line)) missed.push(`${f}: ${line}`);
        }
      }
    }
    assert.deepEqual(missed, []);
  });

  it('does not scan non-spec/rfcs paths', () => {
    const d = mkdtempSync(join(tmpdir(), 'oq-neg-'));
    try {
      const git = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf-8' });
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 't@t');
      git('config', 'user.name', 't');
      mkdirSync(join(d, 'docs'), { recursive: true });
      writeFileSync(join(d, 'docs', 'policy.md'), '# P\n\n## Open Questions Policy\nx\n');
      git('add', '-A');
      git('commit', '-qm', 'base');
      git('checkout', '-qb', 'feat');
      writeFileSync(
        join(d, 'docs', 'policy.md'),
        '# P\n\n## Open Questions Policy\nx\n**Resolution:** y\n',
      );
      git('commit', '-qam', 'edit');
      const r = checkOqResolutionMarkers({ repoRoot: d, baseRef: 'main', headRef: 'feat' });
      assert.deepEqual(r.failures, []);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('parses approver identities', () => {
    assert.deepEqual(
      [...parseApproverIdentities("operators:\n  - identity: deefactorial\n    addedAt: 'x'\n")],
      ['deefactorial'],
    );
  });

  describe('against a real git repo', () => {
    const dirs = [];
    after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
    const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf-8' });
    const LEDGER_REL = '.ai-sdlc/decisions/evidence/DEC-0001.json';
    const ledger = (quote = 'OQ-1 a') =>
      JSON.stringify({
        schemaVersion: 1,
        ref: 'rfc:RFC-9999#OQ-1',
        draftSha256: 'b'.repeat(64),
        researchedBy: 'research-agent',
        researchedAt: '2026-11-27T10:00:00Z',
        entries: [
          {
            id: 'f1',
            kind: 'fact',
            claim: 'the RFC names OQ-1',
            status: 'checked',
            source: { file: 'spec/rfcs/RFC-9999-x.md', line: 9, quote },
          },
        ],
      });
    const EVIDENCED = `- OQ-1 a\n  **Resolution:** pick A\n  Evidence: \`${LEDGER_REL}\``;
    /** A feat branch adding `oq` to the RFC, and the ledger when given. */
    function mkResolution(oq, ledgerText, { ledgerOnMain = false } = {}) {
      const d = mkRepo({ resolve: false });
      const putLedger = () => {
        mkdirSync(join(d, '.ai-sdlc', 'decisions', 'evidence'), { recursive: true });
        writeFileSync(join(d, LEDGER_REL), ledgerText);
      };
      if (ledgerOnMain) {
        git(d, 'checkout', '-q', 'main');
        putLedger();
        git(d, 'add', '-A');
        git(d, 'commit', '-qm', 'ledger on main');
        git(d, 'checkout', '-q', 'feat');
        git(d, 'rebase', '-q', 'main');
      } else if (ledgerText !== undefined) {
        putLedger();
      }
      writeFileSync(join(d, 'spec', 'rfcs', 'RFC-9999-x.md'), rfc(oq));
      git(d, 'add', '-A');
      git(d, 'commit', '-qm', 'resolve');
      return d;
    }
    const scanOk = (d, extra = {}) =>
      checkOqResolutionMarkers({
        repoRoot: d,
        baseRef: 'main',
        headRef: 'feat',
        approvingLogins: ['opr'],
        prAuthor: 'dev',
        ...extra,
      });

    function mkRepo({ resolve = true } = {}) {
      const d = mkdtempSync(join(tmpdir(), 'oq-scan-'));
      dirs.push(d);
      git(d, 'init', '-q', '-b', 'main');
      git(d, 'config', 'user.email', 't@t');
      git(d, 'config', 'user.name', 't');
      mkdirSync(join(d, 'spec', 'rfcs'), { recursive: true });
      mkdirSync(join(d, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(d, '.ai-sdlc', 'lifecycle-approvers.yaml'),
        'operators:\n  - identity: opr\n',
      );
      writeFileSync(join(d, 'spec', 'rfcs', 'RFC-9999-x.md'), rfc('- OQ-1 a'));
      git(d, 'add', '-A');
      git(d, 'commit', '-qm', 'base');
      git(d, 'checkout', '-qb', 'feat');
      if (!resolve) return d;
      writeFileSync(
        join(d, 'spec', 'rfcs', 'RFC-9999-x.md'),
        rfc('- OQ-1 a\n  **Resolution:** pick A'),
      );
      git(d, 'commit', '-qam', 'resolve');
      return d;
    }

    describe('AISDLC-1452: evidence ledger on a new resolution marker', () => {
      it('passes a cited ledger with a links-only structure block (AISDLC-1804)', () => {
        const draft = 'OQ-1 a';
        const d = mkResolution(
          EVIDENCED,
          JSON.stringify({
            ...JSON.parse(ledger()),
            draft,
            draftSha256: createHash('sha256').update(draft).digest('hex'),
            structure: { links: [] },
          }),
        );
        assert.deepEqual(scanOk(d).failures, []);
      });

      it('passes an approved marker whose cited ledger is in the diff and passes', () => {
        const d = mkResolution(EVIDENCED, ledger());
        const r = scanOk(d);
        assert.deepEqual(r.failures, []);
        assert.equal(r.approvedBy, 'opr');
      });

      it('accepts the citation on the marker line itself, and a ledger already on main', () => {
        const d = mkResolution(
          `- OQ-1 a\n  **Resolution:** pick A. Evidence: ${LEDGER_REL}`,
          ledger(),
          { ledgerOnMain: true },
        );
        assert.deepEqual(scanOk(d).failures, []);
      });

      it('fails an approved marker with no Evidence citation, naming the re-check command', () => {
        const d = mkResolution('- OQ-1 a\n  **Resolution:** pick A', undefined);
        const r = scanOk(d);
        assert.equal(r.failures.length, 1);
        assert.match(r.failures[0], /cites no evidence ledger/);
        assert.match(r.failures[0], /cli-decisions\.mjs evidence check/);
      });

      it('fails a cited ledger that is missing', () => {
        const d = mkResolution(EVIDENCED, undefined);
        assert.match(scanOk(d).failures[0], /does not exist at feat/);
      });

      it('fails a ledger that is neither in the diff nor on the base', () => {
        const d = mkResolution(EVIDENCED, ledger());
        // compare against the feat commit's parent with an unrelated base: diff empty, base lacks it
        const r = checkOqResolutionMarkers({
          repoRoot: d,
          baseRef: 'main',
          headRef: 'feat',
          approvingLogins: ['opr'],
          prAuthor: 'dev',
          gitFn: (args) => {
            if (args[0] === 'diff' && args[1] === '--name-only') return '';
            if (args[0] === 'cat-file') throw new Error('missing');
            return spawnSync('git', args, { cwd: d, encoding: 'utf-8' }).stdout;
          },
        });
        assert.match(r.failures[0], /neither part of this diff nor on main/);
      });

      it('fails a ledger that does not pass, naming the failing entry and the re-check command', () => {
        const d = mkResolution(EVIDENCED, ledger('a quote that is not there'));
        const r = scanOk(d);
        assert.equal(r.failures.length, 1);
        assert.match(r.failures[0], /f1: quote not found in spec\/rfcs\/RFC-9999-x\.md/);
        assert.match(
          r.failures[0],
          /re-check: node pipeline-cli\/bin\/cli-decisions\.mjs evidence check \.ai-sdlc\/decisions\/evidence\/DEC-0001\.json/,
        );
      });

      it('fails a ledger that is not JSON', () => {
        const d = mkResolution(EVIDENCED, '{nope');
        assert.match(scanOk(d).failures[0], /ledger: not valid JSON/);
      });

      it('an evidenced marker still needs the approval', () => {
        const d = mkResolution(EVIDENCED, ledger());
        const r = scanOk(d, { approvingLogins: [] });
        assert.equal(r.failures.length, 1);
        assert.match(r.failures[0], /APPROVED/);
      });

      it('oqEvidenceCitation reads either line and only the evidence dir', () => {
        assert.equal(
          oqEvidenceCitation({ line: 'x', next: `Evidence: ${LEDGER_REL}` }),
          LEDGER_REL,
        );
        assert.equal(oqEvidenceCitation({ line: 'Evidence: other/x.json', next: '' }), null);
        assert.equal(oqEvidenceCitation({ line: 'x' }), null);
      });
    });

    it('fails a PR that adds a marker with no approval', () => {
      const d = mkRepo();
      const r = checkOqResolutionMarkers({
        repoRoot: d,
        baseRef: 'main',
        headRef: 'feat',
        prBody: '',
      });
      assert.equal(r.failures.length, 2);
      assert.match(r.failures[0], /cites no evidence ledger/);
      assert.match(r.failures[1], /adds an Open Questions resolution marker/);
    });

    it('passes only with an approving login on the allowlist who is not the PR author', () => {
      const d = mkRepo();
      const d2 = mkResolution(EVIDENCED, ledger());
      const scan = (extra) =>
        checkOqResolutionMarkers({ repoRoot: d2, baseRef: 'main', headRef: 'feat', ...extra });
      const ok = scan({ approvingLogins: ['opr'], prAuthor: 'dev' });
      assert.deepEqual(ok.failures, []);
      assert.equal(ok.approvedBy, 'opr');
      // stranger, self-approval (case-insensitive), and no approvals all fail
      assert.equal(scan({ approvingLogins: ['evil'], prAuthor: 'dev' }).failures.length, 1);
      assert.equal(scan({ approvingLogins: ['opr'], prAuthor: 'OPR' }).failures.length, 1);
      assert.equal(scan({ prAuthor: 'dev' }).failures.length, 1);
    });

    it('ignores a forged PR-body approval marker', () => {
      const d = mkResolution(EVIDENCED, ledger());
      const r = checkOqResolutionMarkers({
        repoRoot: d,
        baseRef: 'main',
        headRef: 'feat',
        prBody: '<!-- ai-sdlc:oq-resolution-approved-by:opr reason:x -->',
      });
      assert.equal(r.failures.length, 1);
    });

    it('follows renames: a pure rename adds no marker, a rename that adds one fails', () => {
      const d = mkRepo();
      git(d, 'checkout', '-q', 'main');
      git(d, 'checkout', '-qb', 'ren');
      git(d, 'mv', 'spec/rfcs/RFC-9999-x.md', 'spec/rfcs/RFC-9999-y.md');
      git(d, 'commit', '-qm', 'rename');
      const pure = checkOqResolutionMarkers({ repoRoot: d, baseRef: 'main', headRef: 'ren' });
      assert.deepEqual(pure.failures, []);
      writeFileSync(
        join(d, 'spec', 'rfcs', 'RFC-9999-y.md'),
        rfc('- OQ-1 a\n  **Resolution:** pick A'),
      );
      git(d, 'commit', '-qam', 'resolve after rename');
      const bad = checkOqResolutionMarkers({ repoRoot: d, baseRef: 'main', headRef: 'ren' });
      assert.equal(bad.failures.length, 2);
      assert.match(bad.failures[1], /RFC-9999-y\.md: adds an Open Questions resolution marker/);
    });

    it('parseNameStatusZ reads plain and rename entries', () => {
      assert.deepEqual(parseNameStatusZ('A\0a.md\0R090\0o.md\0n.md\0'), [
        { status: 'A', path: 'a.md' },
        { status: 'R', oldPath: 'o.md', path: 'n.md' },
      ]);
      assert.deepEqual(parseNameStatusZ(''), []);
    });

    it('passes when no marker is added and fails closed on a bad ref or missing base', () => {
      const d = mkRepo();
      assert.deepEqual(
        checkOqResolutionMarkers({ repoRoot: d, baseRef: 'main', headRef: 'main' }).failures,
        [],
      );
      assert.match(
        checkOqResolutionMarkers({ repoRoot: d, baseRef: 'nope', headRef: 'feat' }).failures[0],
        /cannot diff/,
      );
      assert.match(checkOqResolutionMarkers({ repoRoot: d }).failures[0], /no base ref/);
    });

    it('CLI --oq-scan fails closed on a missing base or an unreadable logins file', () => {
      const script = join(__dirname, 'check-rfc-docs.mjs');
      const clean = spawnSync('node', [script, '--oq-scan', '--base-ref', 'HEAD'], {
        encoding: 'utf-8',
      });
      assert.equal(clean.status, 0, clean.stderr);
      const noBase = spawnSync('node', [script, '--oq-scan'], { encoding: 'utf-8' });
      assert.equal(noBase.status, 1);
      const d = mkdtempSync(join(tmpdir(), 'oq-logins-'));
      dirs.push(d);
      writeFileSync(join(d, 'bad.json'), '{"not":"an array"}');
      for (const f of [join(d, 'missing.json'), join(d, 'bad.json')]) {
        const r = spawnSync(
          'node',
          [script, '--oq-scan', '--base-ref', 'HEAD', '--approving-logins-file', f],
          { encoding: 'utf-8' },
        );
        assert.equal(r.status, 1, f);
        assert.match(r.stderr, /cannot read approving logins/);
      }
      const ok = join(d, 'ok.json');
      writeFileSync(ok, '["opr"]');
      const good = spawnSync(
        'node',
        [script, '--oq-scan', '--base-ref', 'HEAD', '--approving-logins-file', ok],
        { encoding: 'utf-8' },
      );
      assert.equal(good.status, 0, good.stderr);
    });
  });
});

describe('validateReviewAuthorities (AISDLC-1449)', () => {
  const fm = (body) => `---\nid: RFC-9999\nstatus: Draft\n${body}---\n# RFC\n`;

  it('passes an RFC with no declaration and one with a valid entry', () => {
    assert.deepEqual(validateReviewAuthorities(fm(''), 'RFC-9999').failures, []);
    assert.deepEqual(validateReviewAuthorities('# no frontmatter', 'RFC-9999').failures, []);
    const ok = fm(
      'reviewAuthorities:\n  - role: design\n    login: mohirt\n  - { role: product }\n',
    );
    assert.deepEqual(validateReviewAuthorities(ok, 'RFC-9999').failures, []);
  });

  it('fails an entry missing role', () => {
    const r = validateReviewAuthorities(fm('reviewAuthorities:\n  - login: mohirt\n'), 'RFC-9999');
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /missing 'role'/);
  });

  it('fails a value that is not a list', () => {
    const r = validateReviewAuthorities(fm('reviewAuthorities: design\n'), 'RFC-9999');
    assert.equal(r.failures.length, 1);
    assert.match(r.failures[0].reason, /must be a list/);
  });

  it('fails a non-mapping entry, an invalid login and unparseable YAML', () => {
    assert.match(
      validateReviewAuthorities(fm('reviewAuthorities:\n  - design\n'), 'RFC-9999').failures[0]
        .reason,
      /must be a mapping/,
    );
    assert.match(
      validateReviewAuthorities(
        fm('reviewAuthorities:\n  - { role: design, login: "not a login" }\n'),
        'RFC-9999',
      ).failures[0].reason,
      /invalid 'login'/,
    );
    assert.match(
      validateReviewAuthorities(fm('reviewAuthorities: [\n'), 'RFC-9999').failures[0].reason,
      /could not be parsed/,
    );
  });

  it('checkAllRfcs reports a malformed declaration', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rfc-ra-'));
    try {
      const rfcs = join(dir, 'rfcs');
      mkdirSync(rfcs);
      mkdirSync(join(dir, 'docs'));
      writeFileSync(
        join(rfcs, 'RFC-9999-x.md'),
        fm('requiresDocs: []\nreviewAuthorities:\n  - login: mohirt\n'),
      );
      const r = checkAllRfcs({ rfcsDir: rfcs, docsDir: join(dir, 'docs'), repoRoot: dir });
      assert.ok(r.failures.some((f) => /reviewAuthorities/.test(f.reason)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
