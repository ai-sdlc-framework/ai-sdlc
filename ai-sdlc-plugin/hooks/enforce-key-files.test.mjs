/**
 * AISDLC-1975: no command or file tool prints `~/.ai-sdlc/*.pem`. No key file is read
 * or created: the guard judges paths only.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/enforce-key-files.test.mjs
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { evaluateKeyFileCommand } = require('./lib/key-file-guard');

const home = mkdtempSync(join(tmpdir(), 'keys-'));
after(() => rmSync(home, { recursive: true, force: true }));

/** The deny reason of the real hook, or null. */
function hook(tool_name, tool_input) {
  const res = spawnSync('bash', [join(here, 'enforce-blocked-actions.sh')], {
    input: JSON.stringify({ tool_name, tool_input, cwd: home }),
    encoding: 'utf-8',
    env: { PATH: process.env.PATH, HOME: home, CLAUDE_PROJECT_DIR: home },
  });
  assert.equal(res.status, 0);
  if (!res.stdout) return null;
  const out = JSON.parse(res.stdout).hookSpecificOutput;
  return out.permissionDecision === 'deny' ? out.permissionDecisionReason : null;
}

describe('the hook (AC5)', () => {
  for (const command of ['cat ~/.ai-sdlc/signing-key.pem', 'cat ~/.ai-sdlc/*']) {
    it(`refuses ${command} and names the safe form`, () => {
      assert.match(hook('Bash', { command }), /openssl pkey -in <file> -pubout/);
    });
  }

  for (const command of [
    'openssl pkey -in ~/.ai-sdlc/signing-key.pem -pubout',
    'node sign.mjs --key ~/.ai-sdlc/signing-key.pem',
  ]) {
    it(`allows ${command}`, () => {
      assert.equal(hook('Bash', { command }), null);
    });
  }

  const key = '~/.ai-sdlc/signing-key.pem';
  for (const command of [
    `if true; then cat ${key}; fi`,
    `for i in 1; do cat ${key}; done`,
    `timeout 5 cat ${key}`,
    `sudo -u bob cat ${key}`,
  ]) {
    it(`refuses ${command} (AISDLC-1980)`, () => {
      assert.match(hook('Bash', { command }), /private signing key/);
    });
  }

  it('refuses a Read and a content Grep of a key', () => {
    const file = join(home, '.ai-sdlc', 'signing-key.pem');
    assert.match(hook('Read', { file_path: file }), /private signing key/);
    assert.match(
      hook('Grep', { pattern: '.', path: join(home, '.ai-sdlc'), output_mode: 'content' }),
      /private signing key/,
    );
    assert.equal(hook('Read', { file_path: join(home, '.ai-sdlc', 'usage-config.yaml') }), null);
    assert.equal(hook('Grep', { pattern: '.', path: join(home, '.ai-sdlc') }), null);
  });
});

describe('command forms', () => {
  const verdict = (command, cwd = '/repo') =>
    evaluateKeyFileCommand(command, { cwd, home: '/home/x' }).decision;

  for (const command of [
    'head -5 $HOME/.ai-sdlc/signing-key.pem',
    'base64 "${HOME}/.ai-sdlc/signing-key.pem"',
    'cat /home/x/.ai-sdlc/*.pem',
    'cd ~/.ai-sdlc && cat signing-key.pem',
    'echo "$(cat ~/.ai-sdlc/signing-key.pem)"',
    'echo $(< ~/.ai-sdlc/signing-key.pem)',
    'sudo cat < ~/.ai-sdlc/signing-key.pem',
    'grep -r BEGIN ~/.ai-sdlc',
    'grep -e BEGIN ~/.ai-sdlc/signing-key.pem',
    'find ~/.ai-sdlc -type f -exec cat {} +',
    'openssl pkey -in ~/.ai-sdlc/signing-key.pem',
    'openssl pkey -in ~/.ai-sdlc/signing-key.pem -pubout -text',
    'ls; cat ~/.ai-sdlc/s*',
    'while ! cat ~/.ai-sdlc/signing-key.pem; do :; done',
    'if false; then :; else cat ~/.ai-sdlc/signing-key.pem; fi',
    'if true; then cd ~/.ai-sdlc; cat signing-key.pem; fi',
    'timeout -s KILL --kill-after 1 5 cat ~/.ai-sdlc/signing-key.pem',
    'sudo -nu bob timeout 5 cat ~/.ai-sdlc/signing-key.pem',
    'sudo --user bob env A=1 cat ~/.ai-sdlc/signing-key.pem',
    'sudo -ubob /usr/bin/timeout 5 cat ~/.ai-sdlc/signing-key.pem',
  ]) {
    it(`refuses ${command}`, () => assert.equal(verdict(command), 'deny'));
  }

  for (const command of [
    'ls -l ~/.ai-sdlc/*',
    'timeout 5 openssl pkey -in ~/.ai-sdlc/signing-key.pem -pubout',
    'if true; then node sign.mjs --key ~/.ai-sdlc/signing-key.pem; fi',
    'sudo -u bob ls -l ~/.ai-sdlc/signing-key.pem',
    'cat ~/.ai-sdlc/*.json',
    'cat .ai-sdlc/*',
    'cat ~/.ai-sdlc/signing-key.pub',
    'grep "~/.ai-sdlc/signing-key.pem" docs/x.md',
    'echo "cat ~/.ai-sdlc/signing-key.pem"',
    'openssl pkeyutl -sign -inkey ~/.ai-sdlc/signing-key.pem -in msg',
    'find ~/.ai-sdlc -name "*.pem"',
    'cat cert.pem > ~/.ai-sdlc/copy.pem',
    "cat <<'EOF'\ncat ~/.ai-sdlc/signing-key.pem\nEOF",
  ]) {
    it(`allows ${command}`, () => assert.equal(verdict(command), 'none'));
  }
});
