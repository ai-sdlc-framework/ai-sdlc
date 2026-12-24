// AISDLC-1253: the MCP envelope step lands via branch + PR with an allowed commitlint scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const release = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');
const { default: commitlint } = await import(
  pathToFileURL(join(root, 'commitlint.config.mjs')).href
);
const scopes = commitlint.rules['scope-enum'][2];

test('every commit subject in release.yml uses a scope in the commitlint enum', () => {
  const subjects = [...release.matchAll(/(?:SUBJECT=|git commit -m )"([a-z]+)\(([^)]+)\)/g)];
  assert.ok(subjects.length > 0);
  for (const m of subjects) assert.ok(scopes.includes(m[2]), `scope ${m[2]} not in scope-enum`);
  assert.match(release, /chore\(ci\): sign .*\(AISDLC-439\)/);
});

test('envelope step opens a PR and never pushes main', () => {
  assert.doesNotMatch(release, /git push origin HEAD:main/);
  assert.match(release, /ai-sdlc\/mcp-envelope-\$\{MCP_VERSION\}/);
  assert.match(release, /gh pr create/);
  assert.match(release, /--force-with-lease/);
  assert.match(release, /gh pr list --head "\$BRANCH"/);
  assert.match(release, /actions\/runs\/\$\{\{ github\.run_id \}\}/);
});

test('PR is armed via the release lane and refusal is only a warning', () => {
  assert.match(release, /cli-merge-if-eligible\.mjs "\$PR_NUMBER" --source-kind release --arm/);
  assert.match(release, /AI_SDLC_CALLER_ROLE: operator/);
  assert.match(release, /::warning::Could not arm envelope PR/);
});

test('publish-npm permissions add only pull-requests: write', () => {
  const job = release.slice(release.indexOf('publish-npm:'), release.indexOf('publish-pypi:'));
  assert.match(job, /contents: write/);
  assert.match(job, /pull-requests: write/);
  assert.match(job, /id-token: write/);
});

test('envelope step bypasses husky hooks on the runner', () => {
  assert.match(release, /HUSKY: '0'/);
  assert.match(release, /git commit --no-verify/);
  assert.match(release, /git push --no-verify --force-with-lease/);
});

// AISDLC-1707: run the step's script against a temporary origin in which main
// gained a workflow change after the runner's (shallow) checkout.
function stepScript() {
  const lines = release.split('\n');
  const start = lines.findIndex((l) =>
    l.includes('- name: Commit signed MCP server tarball envelope'),
  );
  const run = lines.findIndex((l, i) => i > start && l.trim() === 'run: |');
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() && !line.startsWith(' '.repeat(10))) break;
    body.push(line.slice(10));
  }
  const values = {
    'steps.mcp-version.outputs.version': '9.9.9',
    'steps.sign-tarball.outputs.envelope': ENVELOPE,
    'github.ref_name': 'main',
    'github.server_url': 'https://example.invalid',
    'github.repository': 'o/r',
    'github.run_id': '1',
  };
  return body.join('\n').replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_, k) => values[k]);
}

const ENVELOPE = '.ai-sdlc/attestations/mcp-server-9.9.9.dsse.json';
const BRANCH = 'ai-sdlc/mcp-envelope-9.9.9';
const WORKFLOW = '.github/workflows/gate.yml';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-envelope-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
  Object.assign(env, {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
    PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
  });
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const put = (cwd, path, text) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const origin = join(dir, 'origin.git');
  const seed = join(dir, 'seed');
  const commit = (path, text) => {
    put(seed, path, text);
    git(seed, 'add', '--', path);
    git(seed, 'commit', '-qm', path);
    git(seed, 'push', '-q', origin, 'main');
  };
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'init', '-q', '-b', 'main', seed);
  commit(WORKFLOW, 'v1\n');
  commit('npm-shrinkwrap.json', 'v1\n');

  // gh: no open PR until `pr create` ran; node: the arm call is a no-op.
  put(
    dir,
    'bin/gh',
    `#!/bin/sh\nif [ "$2" = create ]; then echo x >> "${dir}/created"; elif [ -f "${dir}/created" ]; then echo 7; fi\n`,
  );
  put(dir, 'bin/node', '#!/bin/sh\nexit 0\n');
  chmodSync(join(dir, 'bin/gh'), 0o755);
  chmodSync(join(dir, 'bin/node'), 0o755);

  // A runner: depth-1 checkout, modified tracked files, and the signed envelope.
  const runStep = (name, envelope) => {
    const runner = join(dir, name);
    git(dir, 'clone', '-q', '--depth', '1', `file://${origin}`, runner);
    return () => {
      put(runner, 'npm-shrinkwrap.json', 'regenerated\n');
      put(runner, WORKFLOW, 'touched on the runner\n');
      put(runner, ENVELOPE, envelope);
      execFileSync('bash', ['-e', '-c', stepScript()], { cwd: runner, env, stdio: 'pipe' });
    };
  };
  return { dir, origin, commit, git, runStep };
}

test('the pushed branch differs from a main that moved by the envelope file only', (t) => {
  const { origin, commit, git, runStep } = fixture(t);
  const run = runStep('runner', '{"signed":1}\n');
  commit(WORKFLOW, 'v2\n'); // merged while the release job ran

  run();

  assert.equal(git(origin, 'diff', '--name-only', 'main', BRANCH), ENVELOPE);
  assert.equal(git(origin, 'rev-parse', `${BRANCH}^`), git(origin, 'rev-parse', 'main'));
  assert.equal(git(origin, 'show', `${BRANCH}:${ENVELOPE}`), '{"signed":1}');
});

test('a rerun lease-pushes the same branch and opens no second PR', (t) => {
  const { dir, origin, git, runStep } = fixture(t);
  runStep('first', '{"signed":1}\n')();
  runStep('second', '{"signed":2}\n')();

  assert.equal(git(origin, 'show', `${BRANCH}:${ENVELOPE}`), '{"signed":2}');
  assert.equal(readFileSync(join(dir, 'created'), 'utf8'), 'x\n');
});
