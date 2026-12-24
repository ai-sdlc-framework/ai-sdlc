// AISDLC-1714: the persisted env lets a fresh shell run a command block.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'write-cli-env.sh');

describe('write-cli-env.sh', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'cli env '));
  const bin = join(cwd, 'my bin');
  const run = spawnSync('bash', [script], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PIPELINE_CLI_BIN: bin, AI_SDLC_DISPATCH_BOARD_DIR: '' },
  });

  it('writes the file and prints its path', () => {
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.stdout.trim().endsWith('.ai-sdlc/dispatch/cli-env.sh'));
  });

  for (const sh of ['bash', 'zsh']) {
    it(`a fresh ${sh} shell reads the values back (spaces survive)`, (t) => {
      if (spawnSync(sh, ['-c', 'true']).status !== 0) return t.skip(`${sh} missing`);
      const out = spawnSync(
        sh,
        [
          '-c',
          '. .ai-sdlc/dispatch/cli-env.sh && printf "%s|%s|%s" "$PIPELINE_CLI_BIN" "$PLUGIN_SCRIPTS_DIR" "$BOARD_DIR"',
        ],
        { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } },
      );
      assert.equal(out.status, 0, out.stderr);
      const [b, p, d] = out.stdout.split('|');
      assert.equal(b, bin);
      assert.ok(p.endsWith('/scripts'));
      assert.ok(d.endsWith('.ai-sdlc/dispatch'));
    });
  }

  it('file holds plain assignments only', () => {
    const body = readFileSync(run.stdout.trim(), 'utf8');
    assert.equal(body.split('\n').filter(Boolean).length, 3);
  });
});
