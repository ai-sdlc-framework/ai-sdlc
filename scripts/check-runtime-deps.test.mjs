/** Tests for scripts/check-runtime-deps.mjs (AISDLC-1559). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkPackage,
  extractImportedPackages,
  isTestFile,
  packageNameOf,
} from './check-runtime-deps.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-runtime-deps.mjs');

function fixture(pkgJson, files) {
  const root = mkdtempSync(join(tmpdir(), 'runtime-deps-'));
  mkdirSync(join(root, 'pkg'), { recursive: true });
  writeFileSync(join(root, 'pkg', 'package.json'), JSON.stringify({ name: '@x/pkg', ...pkgJson }));
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, 'pkg', rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return root;
}

describe('packageNameOf', () => {
  it('maps specifiers to package names', () => {
    assert.equal(packageNameOf('ajv/dist/2020.js'), 'ajv');
    assert.equal(packageNameOf('@scope/p/sub'), '@scope/p');
    assert.equal(packageNameOf('node:fs'), null);
    assert.equal(packageNameOf('fs/promises'), null);
    assert.equal(packageNameOf('./x.js'), null);
    assert.equal(packageNameOf('https://cdn/x.mjs'), null);
  });
});

describe('extractImportedPackages', () => {
  it('finds static, side-effect, dynamic and require imports; skips type-only and comments', () => {
    const src = `
      import A from 'a';
      import { b } from "b/sub";
      import 'c';
      export * from 'd';
      import type { T } from 'type-only';
      // import x from 'commented';
      const e = await import('e');
      const f = require('f');
      const s = 'we import from here';
    `;
    assert.deepEqual([...extractImportedPackages(src)].sort(), ['a', 'b', 'c', 'd', 'e', 'f']);
  });
});

describe('isTestFile', () => {
  it('recognises test and helper files', () => {
    assert.ok(isTestFile('src/a.test.ts'));
    assert.ok(isTestFile('src/__test-helpers/x.ts'));
    assert.ok(isTestFile('src/x-fixtures.ts'));
    assert.ok(!isTestFile('src/x.ts'));
  });
});

describe('checkPackage', () => {
  it('flags an import missing from runtime dependency fields (devDependencies only)', () => {
    const root = fixture(
      { devDependencies: { ajv: '^8' } },
      { 'src/a.ts': "import Ajv from 'ajv/dist/2020.js';\n" },
    );
    try {
      const v = checkPackage(root, 'pkg');
      assert.equal(v.length, 1);
      assert.match(v[0], /src\/a\.ts: imports "ajv"/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('passes when declared, in test files, type-only, builtin or self', () => {
    const root = fixture(
      {
        dependencies: { ajv: '^8' },
        peerDependencies: { p: '1' },
        optionalDependencies: { o: '1' },
      },
      {
        'src/a.ts':
          "import Ajv from 'ajv';\nimport p from 'p';\nimport o from 'o';\nimport fs from 'node:fs';\nimport type { T } from 'dev-only';\nimport self from '@x/pkg';\n",
        'src/a.test.ts': "import { it } from 'vitest';\n",
      },
    );
    try {
      assert.deepEqual(checkPackage(root, 'pkg'), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('CLI exits 1 on violation and 0 on clean', () => {
    const bad = fixture({}, { 'src/a.ts': "import x from 'nope';\n" });
    const good = fixture({}, { 'src/a.ts': "import x from './b.js';\n" });
    try {
      assert.equal(spawnSync('node', [SCRIPT, '--root', bad, 'pkg']).status, 1);
      assert.equal(spawnSync('node', [SCRIPT, '--root', good, 'pkg']).status, 0);
      assert.equal(spawnSync('node', [SCRIPT, '--bogus']).status, 2);
    } finally {
      rmSync(bad, { recursive: true, force: true });
      rmSync(good, { recursive: true, force: true });
    }
  });

  it('passes on the real repository', () => {
    assert.equal(spawnSync('node', [SCRIPT]).status, 0);
  });
});
