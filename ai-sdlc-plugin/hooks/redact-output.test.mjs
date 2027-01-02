/**
 * AISDLC-1975: secrets never reach a session through tool output.
 *
 * Needs a built reference package (`pnpm build`). Every key and secret is generated here.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/redact-output.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const HOOK = join(here, 'redact-output.sh');

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const keyBody = privateKey.split('\n').filter((l) => l && !l.startsWith('-----'));
const hex = (n) => randomBytes(n).toString('hex');

function run(tool, response, { hook = HOOK, raw } = {}) {
  const res = spawnSync('bash', [hook], {
    input:
      raw ??
      JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: tool, tool_response: response }),
    encoding: 'utf-8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: '' },
  });
  assert.equal(res.status, 0);
  assert.equal(res.stderr, '');
  return res.stdout ? JSON.parse(res.stdout) : null;
}

const bash = (stdout, stderr = '') => ({ stdout, stderr, interrupted: false, isImage: false });
const read = (content) => ({
  type: 'text',
  file: {
    filePath: '/tmp/x',
    content,
    numLines: content.split('\n').length,
    startLine: 1,
    totalLines: content.split('\n').length,
  },
});
const replaced = (result) => result.hookSpecificOutput.updatedToolOutput;
const assertNoKey = (text) => {
  for (const line of keyBody) assert.ok(!text.includes(line), 'key body leaked');
};

describe('private key blocks', () => {
  it('Bash output keeps its shape and loses the key body (AC1)', () => {
    const out = replaced(run('Bash', bash(`before\n${privateKey}after\n`, privateKey)));
    assert.deepEqual(Object.keys(out), ['stdout', 'stderr', 'interrupted', 'isImage']);
    assert.equal(out.interrupted, false);
    assertNoKey(out.stdout + out.stderr);
    assert.match(out.stdout, /^before\n\[REDACTED:PRIVATE_KEY_BLOCK\]\nafter\n$/);
  });

  it('Read output keeps its shape and loses the key body (AC2)', () => {
    const input = read(privateKey);
    const out = replaced(run('Read', input));
    assert.equal(out.type, 'text');
    assert.deepEqual(Object.keys(out.file), Object.keys(input.file));
    assert.equal(out.file.numLines, input.file.numLines);
    assertNoKey(out.file.content);
    assert.match(out.file.content, /REDACTED:PRIVATE_KEY_BLOCK/);
  });

  it('a key cut before its END line is redacted', () => {
    const cut = privateKey.split('\n').slice(0, 6).join('\n');
    assertNoKey(replaced(run('Bash', bash(cut))).stdout);
  });
});

describe('secret assignments', () => {
  it('env output keeps the name and loses the value (AC3)', () => {
    const secret = hex(32);
    const env = spawnSync('env', [], {
      encoding: 'utf-8',
      env: { PATH: process.env.PATH, HOME: '/home/x', AI_SDLC_WEBHOOK_SECRET: secret },
    }).stdout;
    const out = replaced(run('Bash', bash(env))).stdout;
    assert.ok(!out.includes(secret));
    assert.match(out, /^AI_SDLC_WEBHOOK_SECRET=\[REDACTED:ENV_SECRET\]$/m);
    assert.match(out, /^HOME=\/home\/x$/m);
  });

  it('JSON and YAML values are redacted', () => {
    const secret = hex(16);
    const content = `{"apiToken": "${secret}"}\npassword: ${secret}\n`;
    assert.ok(!replaced(run('Read', read(content))).file.content.includes(secret));
  });
});

describe('secret names in colon form (AISDLC-1980)', () => {
  it('YAML and JSON keep the name and lose the value', () => {
    const plain = hex(32);
    const quoted = hex(32);
    const content = `WEBHOOK_SECRET: ${plain}\n{"env": {"AI_SDLC_WEBHOOK_SECRET": "${quoted}"}}\n`;
    for (const out of [
      replaced(run('Read', read(content))).file.content,
      replaced(run('Bash', bash(content))).stdout,
    ]) {
      assert.ok(!out.includes(plain) && !out.includes(quoted));
      assert.match(out, /^WEBHOOK_SECRET: \[REDACTED:COLON_SECRET\]$/m);
      assert.match(out, /"AI_SDLC_WEBHOOK_SECRET": "\[REDACTED:COLON_SECRET\]"\}\}/);
    }
  });
});

describe('tokens with a dot (AISDLC-1980)', () => {
  it('Authorization and password lines lose the value', () => {
    const bearer = `ya29.${randomBytes(32).toString('base64url')}`;
    const password = `Ab1.${hex(24)}`;
    const content = `Authorization: Bearer ${bearer}\npassword: ${password}\n`;
    const out = replaced(run('Bash', bash(content))).stdout;
    assert.ok(!out.includes(bearer) && !out.includes(password));
    assert.match(out, /^Authorization: Bearer \[REDACTED:AUTH_HEADER\]$/m);
    assert.match(out, /^password: \[REDACTED:COLON_SECRET\]$/m);
  });
});

describe('installed plugin layouts (AISDLC-1980)', () => {
  const { findRedactor } = createRequire(import.meta.url)('./lib/output-redaction');
  const { runtimeDependencies } = JSON.parse(
    readFileSync(join(here, '..', 'plugin.json'), 'utf-8'),
  );
  const reference = join('@ai-sdlc', 'reference');
  const packages = [
    reference,
    ...Object.keys(runtimeDependencies).map((dep) => join(dep, 'node_modules', reference)),
  ];
  for (const pkg of packages) {
    it(`finds the redactor in node_modules/${pkg}`, () => {
      const dir = mkdtempSync(join(tmpdir(), 'layout-'));
      const plugin = join(dir, 'plugin');
      const file = join(plugin, 'node_modules', pkg, 'dist', 'security', 'secret-redact.js');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'export const SECRET_PATTERNS = [];\n');
      assert.equal(findRedactor({}, plugin), file);
      assert.equal(findRedactor({ CLAUDE_PLUGIN_ROOT: plugin }, join(dir, 'other')), file);
      rmSync(dir, { recursive: true, force: true });
    });
  }
});

describe('output without a secret is returned unchanged (AC4)', () => {
  const contentHash = createHash('sha256').update('content').digest('hex');
  const shas = Array.from({ length: 5 }, () => `${hex(20)} fix: a commit`).join('\n');
  const cases = {
    'git sha list': shas,
    'public key': publicKey,
    'content hash': `sha256:${contentHash}\n"integrity": "sha512-${randomBytes(64).toString('base64')}"`,
    'code and variable references': [
      'password: config.password',
      'clientSecret: options.clientSecret',
      'Authorization: Bearer $TOKEN',
      'Authorization: Bearer <token>',
      'Authorization: Bearer {token}',
    ].join('\n'),
    'source code': [
      'password: string;',
      'const tokens = text.split(" ");',
      'const token = process.env.GITHUB_TOKEN;',
      'MAX_TOKENS=4096',
      'PWD=/home/x',
      'TOKEN=$OTHER',
      'headers: { Authorization: `Bearer ${token}` }',
      "const header = '-----BEGIN PRIVATE KEY-----';",
    ].join('\n'),
  };
  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      assert.equal(run('Bash', bash(text)), null);
      assert.equal(run('Read', read(text)), null);
    });
  }

  it('image bytes are not rewritten', () => {
    assert.equal(run('Read', { type: 'image', file: { base64: privateKey } }), null);
  });
});

describe('failures never print the secret', () => {
  it('unreadable input', () => {
    const result = run('Bash', null, { raw: `{"tool_response": "${privateKey}` });
    assert.match(result.systemMessage, /NOT checked/);
    assertNoKey(JSON.stringify(result));
  });

  it('redactor not installed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'redact-'));
    const hooks = join(dir, 'plugin', 'hooks');
    mkdirSync(join(hooks, 'lib'), { recursive: true });
    for (const f of [
      'redact-output.sh',
      'redact-output.js',
      'lib/read-stdin.js',
      'lib/output-redaction.js',
    ]) {
      copyFileSync(join(here, f), join(hooks, f));
    }
    const result = run('Bash', bash(privateKey), { hook: join(hooks, 'redact-output.sh') });
    assert.match(result.systemMessage, /redactor was not found/);
    assertNoKey(JSON.stringify(result));
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('registration', () => {
  for (const manifest of ['plugin.json', '.claude-plugin/plugin.json']) {
    it(`${manifest} runs the hook on Bash and Read, synchronously`, () => {
      const { hooks } = JSON.parse(readFileSync(join(root, 'ai-sdlc-plugin', manifest), 'utf-8'));
      const entry = hooks.PostToolUse.find((e) =>
        e.hooks.some((h) => h.command.includes('redact-output.sh')),
      );
      assert.equal(entry.matcher, 'Bash|Read');
      assert.ok(!entry.hooks[0].async);
      assert.ok(hooks.PreToolUse.some((e) => e.matcher === 'Read|Grep'));
    });
  }
});
