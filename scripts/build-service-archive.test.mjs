/**
 * AISDLC-1848: the checks of the service archive build, and the launcher it ships.
 *
 * Run with: node --test scripts/build-service-archive.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LAUNCHER,
  WINDOWS_LAUNCHER,
  archiveName,
  escapingLinks,
  verifyChecksum,
} from './build-service-archive.mjs';

const inTmp = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'service-archive-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('service archive build', () => {
  it('names the archive by version and platform', () => {
    assert.equal(archiveName('1.2.3', 'linux-x64'), 'ai-sdlc-service_1.2.3_linux-x64');
  });

  it('the Windows launcher passes the three commands to the archive node, with CRLF lines', () => {
    for (const command of ['install', 'remove', 'status']) {
      assert.ok(WINDOWS_LAUNCHER.includes(`if "%~1"=="${command}" goto run`));
    }
    assert.ok(
      WINDOWS_LAUNCHER.includes(
        '"%~dp0node\\bin\\node.exe" "%~dp0pipeline-cli\\bin\\cli-hierarchy.mjs" service %1',
      ),
    );
    assert.doesNotMatch(WINDOWS_LAUNCHER, /(?<!\r)\n/);
  });

  it('accepts only the published checksum', () => {
    const data = Buffer.from('node');
    const sums = `${createHash('sha256').update(data).digest('hex')}  node.tar.gz\n`;
    assert.doesNotThrow(() => verifyChecksum(data, sums, 'node.tar.gz'));
    assert.throws(() => verifyChecksum(Buffer.from('x'), sums, 'node.tar.gz'), /mismatch/);
    assert.throws(() => verifyChecksum(data, sums, 'other.tar.gz'), /does not list/);
  });

  it('finds links that lead out of the folder or nowhere', () => {
    inTmp((dir) => {
      const root = join(dir, 'root');
      mkdirSync(join(root, 'a'), { recursive: true });
      writeFileSync(join(root, 'a', 'file'), '');
      symlinkSync('a/file', join(root, 'inside'));
      assert.deepEqual(escapingLinks(root), []);
      writeFileSync(join(dir, 'outside'), '');
      symlinkSync('../../outside', join(root, 'a', 'out'));
      symlinkSync('missing', join(root, 'dead'));
      assert.equal(escapingLinks(root).length, 2);
    });
  });

  it('launcher passes install, remove and status to cli-hierarchy service, also through a link', () => {
    inTmp((dir) => {
      const root = join(dir, 'root');
      mkdirSync(join(root, 'node', 'bin'), { recursive: true });
      writeFileSync(join(root, 'node', 'bin', 'node'), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
      writeFileSync(join(root, 'ai-sdlc-service'), LAUNCHER, { mode: 0o755 });
      symlinkSync(join(root, 'ai-sdlc-service'), join(dir, 'link'));
      for (const command of ['install', 'remove', 'status']) {
        const r = spawnSync(join(dir, 'link'), [command], { encoding: 'utf8' });
        assert.match(
          r.stdout,
          new RegExp(`/pipeline-cli/bin/cli-hierarchy\\.mjs service ${command}`),
        );
      }
      assert.equal(spawnSync(join(root, 'ai-sdlc-service'), ['up']).status, 2);
    });
  });
});
