/**
 * AISDLC-1799: the `gh pr create` guard, run through the real hook against a temp repository with a
 * stand-in `gh` on PATH.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/pr-create-guard.test.mjs
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const hookScript = join(here, 'enforce-blocked-actions.js');
const require = createRequire(import.meta.url);
const { evaluatePrCreate, loadLandingNames } = require('./lib/pr-create-guard.js');

let root;
let repo;
let binDir;
let prsFile;
let openSha;

const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim();
const commit = (message) =>
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', message);
const branch = (name, from) => git('checkout', '-q', '-B', name, from);

before(() => {
  root = mkdtempSync(join(tmpdir(), 'pr-create-guard-'));
  repo = join(root, 'repo');
  binDir = join(root, 'bin');
  prsFile = join(root, 'prs.json');
  mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
  mkdirSync(binDir);
  // Fails when the fixture file is absent, which stands for a failed GitHub read.
  writeFileSync(join(binDir, 'gh'), `#!/bin/sh\nexec cat '${prsFile}'\n`);
  chmodSync(join(binDir, 'gh'), 0o755);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/own/repo.git');
  commit('base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  branch('docs/first', 'main');
  commit('open work');
  openSha = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/docs/first', openSha);
});

after(() => rmSync(root, { recursive: true, force: true }));

function openPrs(list) {
  if (list === null) rmSync(prsFile, { force: true });
  else writeFileSync(prsFile, JSON.stringify(list));
}

const OPEN = () => [
  { number: 4097, headRefName: 'docs/first', headRefOid: openSha, baseRefName: 'main' },
];

function hook(command, cwd = repo) {
  const r = spawnSync('node', [hookScript], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
    encoding: 'utf-8',
    env: {
      ...process.env,
      PATH: `${binDir}${delimiter}${process.env.PATH}`,
      CLAUDE_PROJECT_DIR: repo,
      CLAUDE_PLUGIN_ROOT: '',
    },
  });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  return { reason: out?.permissionDecisionReason ?? null, stderr: r.stderr };
}

describe('head branch name', () => {
  it('refuses an ai-sdlc/ name no lane accepts and names the accepted forms', () => {
    openPrs([]);
    branch('ai-sdlc/rfc-text-0026-0032', 'main');
    commit('rfc text');
    const { reason } = hook('gh pr create --draft --title "docs: rfc text" --body x');
    assert.match(reason, /no merge lane accepts/);
    for (const form of [
      'ai-sdlc/<AISDLC-n>-<slug>',
      'ai-sdlc/file-*',
      'ai-sdlc/update-*',
      'ai-sdlc/close-*',
      'docs/*',
    ]) {
      assert.ok(reason.includes(form), `message should name ${form}: ${reason}`);
    }
  });

  it('reads --head, and accepts a title that carries the task id as the merge gate does', () => {
    openPrs([]);
    branch('main', 'main');
    assert.match(hook('gh pr create --head ai-sdlc/rfc-text-1').reason, /no merge lane/);
    assert.equal(hook('gh pr create -H ai-sdlc/notes -t "fix: x (AISDLC-7)"').reason, null);
  });

  it('passes a task branch, a filing branch and a docs branch', () => {
    openPrs(OPEN());
    for (const name of ['ai-sdlc/aisdlc-12-fix-x', 'ai-sdlc/file-aisdlc-13', 'docs/notes']) {
      branch(name, 'main');
      commit(name);
      const r = hook(
        `gh pr create --draft --title "chore: x" --body "$(cat <<'EOF'\nbody\nEOF\n)"`,
      );
      assert.equal(r.reason, null, `${name}: ${r.reason}`);
      assert.doesNotMatch(r.stderr, /not checked/);
    }
  });
});

describe('work already in an open pull request', () => {
  it('refuses a docs/* branch whose head commit is in an open pull request', () => {
    openPrs(OPEN());
    branch('docs/second', openSha);
    assert.match(hook('gh pr create --fill').reason, /open pull request #4097/);
    assert.match(hook(`cd ${repo} && gh pr create --fill`, root).reason, /#4097/);
  });

  it('refuses commits on top of an open pull request', () => {
    openPrs(OPEN());
    branch('docs/stacked', openSha);
    commit('more');
    assert.match(hook('gh pr create --base main --fill').reason, /#4097/);
  });

  it('allows the stack when --base names that pull request branch', () => {
    openPrs(OPEN());
    branch('docs/stacked', openSha);
    commit('more');
    assert.equal(hook('gh pr create --base docs/first --fill').reason, null);
    assert.equal(hook('gh pr create -Bdocs/first --fill').reason, null);
  });

  it('lets a failed GitHub read through with one line', () => {
    openPrs(null);
    branch('docs/second', openSha);
    const r = hook('gh pr create --fill');
    assert.equal(r.reason, null);
    const lines = r.stderr.split('\n').filter((l) => l.includes('AISDLC-1799'));
    assert.equal(lines.length, 1, r.stderr);
    assert.match(lines[0], /could not be read from GitHub/);
  });
});

describe('scope', () => {
  it('ignores other commands, other repositories and repositories without .ai-sdlc', () => {
    for (const command of [
      'gh pr view 1',
      'echo "gh pr create"',
      'gh pr create --help',
      'gh pr create -R other/repo --head ai-sdlc/x',
      'gh pr create --head someone:ai-sdlc/x',
    ]) {
      assert.equal(evaluatePrCreate(command, { cwd: repo }).decision, 'none', command);
    }
    assert.equal(evaluatePrCreate('gh pr create --head ai-sdlc/x', { cwd: root }).decision, 'none');
  });

  it('reads the accepted names from the pipeline-cli definition', () => {
    const file = join(here, '../../pipeline-cli/shared/landing-branches.json');
    assert.deepEqual(loadLandingNames({}), JSON.parse(readFileSync(file, 'utf-8')));
  });
});
