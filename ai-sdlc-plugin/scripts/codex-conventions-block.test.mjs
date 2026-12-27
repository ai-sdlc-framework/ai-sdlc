/**
 * AISDLC-1786: the Codex reviewer prompts carry the base branch's conventions.
 * Each case builds a fixture repository, takes the prompt template out of the
 * real agent file and runs the real script over it.
 *
 * Run with: node --test ai-sdlc-plugin/scripts/codex-conventions-block.test.mjs
 */

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'codex-conventions-block.mjs');
const BASE = 'refs/remotes/origin/main';
const POLICY = '.ai-sdlc/review-policy.md';

const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(k),
  ),
);
const tmp = [];
after(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8' });
}

function write(repo, path, content) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

function commit(repo) {
  git(repo, 'add', '-A');
  git(
    repo,
    ...['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'],
    ...['commit', '-q', '--allow-empty', '--no-verify', '-m', 'c'],
  );
}

/** A repository whose `origin/main` holds `files`. */
function fixture(files, prepare = () => {}) {
  const repo = mkdtempSync(join(tmpdir(), 'codex-conventions-'));
  tmp.push(repo);
  git(repo, 'init', '-q', '-b', 'main');
  for (const [path, content] of Object.entries(files)) write(repo, path, content);
  prepare(repo);
  commit(repo);
  git(repo, 'update-ref', BASE, 'HEAD');
  return repo;
}

/** The prompt template of an agent, as the agent would write it. */
function template(agent) {
  const body = readFileSync(join(here, '..', 'agents', `${agent}.md`), 'utf8');
  const match = /^```\n(<SYSTEM_INSTRUCTION>\n[\s\S]*?<\/REVIEW_TASK>\n)```$/m.exec(body);
  assert.ok(match, `${agent}.md must hold the prompt template`);
  return match[1];
}

function run(repo, { agent = 'code-reviewer-codex', base = BASE } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-prompt-'));
  tmp.push(dir);
  const file = join(dir, 'prompt.txt');
  const before = template(agent);
  writeFileSync(file, before);
  const args = [script, '--repo', repo, '--prompt', file, ...(base ? ['--base', base] : [])];
  const res = spawnSync('node', args, { env, encoding: 'utf8' });
  return { ...res, before, prompt: readFileSync(file, 'utf8') };
}

for (const agent of ['code-reviewer-codex', 'test-reviewer-codex']) {
  describe(agent, () => {
    it('receives CLAUDE.md and the review policy in front of REVIEW_INPUT', () => {
      const repo = fixture({ 'CLAUDE.md': 'RULE-CLAUDE\n', [POLICY]: 'RULE-POLICY\n' });
      const { status, prompt, stdout } = run(repo, { agent });
      assert.equal(status, 0);
      const fence = prompt.indexOf('\n<REVIEW_INPUT>\n');
      for (const rule of ['RULE-CLAUDE', 'RULE-POLICY']) {
        const at = prompt.indexOf(rule);
        assert.ok(at > prompt.indexOf('</SYSTEM_INSTRUCTION>') && at < fence, rule);
      }
      assert.match(stdout, /^Included: CLAUDE\.md, \.ai-sdlc\/review-policy\.md\n$/);
    });

    it('runs the script before codex exec and keeps checkout project docs out', () => {
      const body = readFileSync(join(here, '..', 'agents', `${agent}.md`), 'utf8');
      const step = body.indexOf('## Step 3b');
      assert.ok(step > 0 && step < body.indexOf('## Step 4'));
      assert.ok(body.includes('scripts/codex-conventions-block.mjs'));
      assert.ok(body.includes('-c project_doc_max_bytes=0'));
      assert.ok(body.includes('append that whole line to the `summary`'));
    });
  });
}

describe('base-branch text', () => {
  for (const path of ['CLAUDE.md', 'AGENTS.md', POLICY]) {
    it(`ignores the pull request's edit of ${path}, committed or not`, () => {
      const repo = fixture({ [path]: 'BASE-RULE\n' });
      git(repo, 'checkout', '-q', '-b', 'feature');
      write(repo, path, 'PR-RULE\n');
      commit(repo);
      write(repo, path, 'DIRTY-RULE\n');
      const { prompt } = run(repo);
      assert.ok(prompt.includes('BASE-RULE'));
      assert.ok(!prompt.includes('PR-RULE') && !prompt.includes('DIRTY-RULE'));
    });
  }

  it('refuses a base that is not a remote-tracking ref', () => {
    const repo = fixture({ 'CLAUDE.md': 'RULE\n' });
    const { status, prompt, before } = run(repo, { base: 'HEAD' });
    assert.equal(status, 2);
    assert.equal(prompt, before);
  });

  it('defaults to origin/main without --base', () => {
    const repo = fixture({ 'CLAUDE.md': 'RULE-DEFAULT\n' });
    assert.ok(run(repo, { base: null }).prompt.includes('RULE-DEFAULT'));
  });
});

describe('file selection', () => {
  it('does not use AGENTS.md when CLAUDE.md exists', () => {
    const repo = fixture({ 'CLAUDE.md': 'FROM-CLAUDE\n', 'AGENTS.md': 'FROM-AGENTS\n' });
    const { prompt } = run(repo);
    assert.ok(prompt.includes('FROM-CLAUDE') && !prompt.includes('FROM-AGENTS'));
  });

  it('uses AGENTS.md when there is no CLAUDE.md', () => {
    const repo = fixture({ 'AGENTS.md': 'FROM-AGENTS\n' });
    assert.ok(run(repo).prompt.includes('FROM-AGENTS'));
  });

  it('leaves the prompt unchanged when the project has none of the files', () => {
    const { prompt, before, stdout } = run(fixture({ 'README.md': 'x\n' }));
    assert.equal(prompt, before);
    assert.equal(stdout, 'Included: none\n');
  });

  it('follows a CLAUDE.md symlink inside the base tree', () => {
    const repo = fixture({ 'docs/rules.md': 'LINKED-RULE\n' }, (r) =>
      symlinkSync('docs/rules.md', join(r, 'CLAUDE.md')),
    );
    assert.ok(run(repo).prompt.includes('LINKED-RULE'));
  });
});

describe('a file that cannot be read is named', () => {
  it('names a CLAUDE.md whose object is missing, without falling back to AGENTS.md', () => {
    const repo = fixture({
      'CLAUDE.md': 'GONE\n',
      'AGENTS.md': 'FROM-AGENTS\n',
      [POLICY]: 'RULE-POLICY\n',
    });
    const oid = git(repo, 'rev-parse', `${BASE}:CLAUDE.md`).trim();
    unlinkSync(join(repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2)));
    const { status, stdout, prompt } = run(repo);
    assert.equal(status, 0);
    assert.match(stdout, /^Conventions not read: CLAUDE\.md \(.+\)\.$/m);
    assert.ok(prompt.includes('RULE-POLICY') && !prompt.includes('FROM-AGENTS'));
  });

  it('names a symlink that leaves the repository', () => {
    const repo = fixture({}, (r) => symlinkSync('../outside.md', join(r, 'CLAUDE.md')));
    assert.match(
      run(repo).stdout,
      /Conventions not read: CLAUDE\.md \(symlink cannot be followed\)/,
    );
  });

  it('names a dangling symlink', () => {
    const repo = fixture({}, (r) => symlinkSync('missing.md', join(r, 'CLAUDE.md')));
    assert.match(run(repo).stdout, /Conventions not read: CLAUDE\.md \(symlink target/);
  });

  it('names a directory in place of the file', () => {
    const repo = fixture({ 'CLAUDE.md/inner.md': 'x\n' });
    assert.match(run(repo).stdout, /Conventions not read: CLAUDE\.md \(not a file\)/);
  });

  it('names all files when the base ref does not resolve', () => {
    const repo = fixture({ 'CLAUDE.md': 'RULE\n' });
    const { stdout, prompt, before } = run(repo, { base: 'refs/remotes/origin/absent' });
    assert.match(stdout, /Conventions not read: CLAUDE\.md, AGENTS\.md, .+cannot be resolved/);
    assert.equal(prompt, before);
  });
});
