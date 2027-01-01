/**
 * Long text for every view (AISDLC-1854), written into the sandbox of `scripts/typing-sandbox.mjs`,
 * plus a second project with nothing in it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT } from '../../scripts/typing-sandbox.mjs';

export const EMPTY_PROJECT = 'empty-project';

/** 150 characters of words, and 150 that offer no place to break. */
const TITLE = 'a very long title that goes on and on '.repeat(5).slice(0, 150);
const UNBROKEN = 'unbroken'.repeat(19).slice(0, 150);
const PARAGRAPH = 'This paragraph is long enough to need several lines. '.repeat(8);
const COLUMNS = Array.from({ length: 10 }, (_, i) => `column number ${i + 1}`);
const BODY = [
  '## Summary',
  '',
  PARAGRAPH,
  '',
  UNBROKEN,
  '',
  `| ${COLUMNS.join(' | ')} |`,
  `| ${COLUMNS.map(() => '---').join(' | ')} |`,
  `| ${COLUMNS.map(() => 'a value of some length').join(' | ')} |`,
  '',
  '```',
  `const line = '${'0123456789'.repeat(30)}';`,
  '```',
  '',
].join('\n');

const REPO = fileURLToPath(new URL('../../..', import.meta.url));

async function file(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** Git with none of the caller's `GIT_*` settings. */
function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

async function repository(root: string): Promise<void> {
  await file(join(root, 'README.md'), 'a project\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', 'README.md');
  git(root, 'commit', '-q', '-m', 'init');
}

async function plansAndTasks(root: string): Promise<void> {
  await file(
    join(root, 'spec', 'rfcs', 'RFC-0001-layout.md'),
    `---\nid: RFC-0001\ntitle: ${TITLE}\nlifecycle: Draft\n---\n\n# RFC-0001\n\n${BODY}\n## Open Questions\n\n1. ${TITLE}?\n2. ${UNBROKEN}?\n`,
  );
  for (const [i, title] of [TITLE, UNBROKEN, TITLE, UNBROKEN].entries()) {
    const id = `AISDLC-${i + 1}`;
    await file(
      join(root, 'backlog', 'tasks', `${id} - long.md`),
      `---\nid: ${id}\ntitle: 'feat(${'scope-'.repeat(5)}x): ${title}'\nstatus: To Do\npriority: high\nlabels:\n  - rfc-0001\ndependencies: []\n---\n\n## Description\n\n${BODY}\n## Acceptance Criteria\n\n- [ ] #1 ${TITLE}\n- [ ] #2 ${UNBROKEN}\n`,
    );
  }
}

/** One task in each group of the board: queued, held, in flight, failed and done. */
async function board(root: string): Promise<void> {
  const dir = join(root, '.ai-sdlc', 'dispatch');
  const manifest = (n: number, more: object = {}) =>
    JSON.stringify({
      schemaVersion: 'v1',
      taskId: `AISDLC-${n}`,
      branch: `ai-sdlc/aisdlc-${n}`,
      worktree: `.worktrees/aisdlc-${n}`,
      baseSha: 'a'.repeat(40),
      workerKind: 'claude-p-shell',
      dispatchedAt: new Date().toISOString(),
      dispatchedBy: 'layout-check',
      workerId: `ai-sdlc-executor-${UNBROKEN.slice(0, 60)}`,
      spec: { taskFile: `backlog/tasks/AISDLC-${n} - long.md`, verifyCommands: [] },
      ...more,
    });
  const verdict = (n: number, outcome: string) =>
    JSON.stringify({
      schemaVersion: 'v1',
      taskId: `AISDLC-${n}`,
      outcome,
      notes: `${PARAGRAPH}${UNBROKEN}`,
      prUrl: `https://github.com/example/${UNBROKEN.slice(0, 60)}/pull/12`,
      completedAt: new Date().toISOString(),
    });
  await file(join(dir, 'queue', 'AISDLC-1.dispatch.json'), manifest(1));
  await file(
    join(dir, 'queue', 'AISDLC-2.dispatch.json'),
    manifest(2, { blockedBy: 'DEC-0001', after: ['AISDLC-1', 'AISDLC-3'] }),
  );
  await file(join(dir, 'inflight', 'AISDLC-3.dispatch.json'), manifest(3));
  await file(join(dir, 'failed', 'AISDLC-4.verdict.json'), verdict(4, 'failed'));
  await file(join(dir, 'done', 'AISDLC-5.verdict.json'), verdict(5, 'success'));
}

async function decisions(root: string): Promise<void> {
  const events = [TITLE, UNBROKEN, `${PARAGRAPH}`].map((summary, i) =>
    JSON.stringify({
      eventVersion: 'v1',
      type: 'decision-opened',
      ts: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
      by: 'layout-check',
      decisionId: `DEC-000${i + 1}`,
      source: 'ad-hoc',
      scope: `task:${UNBROKEN.slice(0, 60)}`,
      summary,
      body: BODY,
      options: [
        { id: `opt-${'long-'.repeat(10)}a`, description: `${TITLE} ${UNBROKEN}` },
        { id: 'opt-b', description: PARAGRAPH },
      ],
      recommendedOptionId: 'opt-b',
      recommendationReason: `${PARAGRAPH}${UNBROKEN}`,
      reversible: true,
    }),
  );
  await file(join(root, '.ai-sdlc', '_decisions', 'events.jsonl'), `${events.join('\n')}\n`);
}

async function knowledge(root: string): Promise<void> {
  const ids = ['n1', `n2-${'long-'.repeat(12)}id`, 'n3'];
  for (const [i, id] of ids.entries()) {
    const value = [TITLE, UNBROKEN, PARAGRAPH.trim()][i]!;
    const fields = {
      id,
      trunk: 'systems',
      type: 'fact',
      value,
      confidence: 0.7,
      authority: 'inferred',
      scope: 'internal',
      source: `src/${UNBROKEN}.ts`,
      observed: '2026-10-09',
      decay: 'durable',
      reverify: PARAGRAPH,
      relations: i < 2 ? [{ type: 'depends_on', target: ids[i + 1] }] : [],
      contentHash: createHash('sha256').update(value).digest('hex'),
    };
    await file(
      join(root, '.ai-sdlc', 'knowledge', 'systems', `${id}.md`),
      `---\n${JSON.stringify(fields)}\n---\n\n`,
    );
  }
  const built = spawnSync('node', [join(REPO, 'pipeline-cli/bin/cli-context.mjs'), 'index'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (built.status !== 0) throw new Error(`knowledge index: ${built.stdout}${built.stderr}`);
}

async function memories(root: string): Promise<void> {
  const dir = join(root, 'memory');
  await file(join(root, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: dir }));
  for (const [i, name] of [TITLE, UNBROKEN].entries()) {
    await file(
      join(dir, `note-${i + 1}.md`),
      `---\nname: ${name}\ndescription: ${TITLE} ${UNBROKEN}\ntype: reference\n---\n\n${BODY}`,
    );
  }
}

/** An agent and a rule of the project, with long names, descriptions and text. */
async function extensions(root: string): Promise<void> {
  await file(
    join(root, '.claude', 'agents', `${UNBROKEN.slice(0, 100)}.md`),
    `---\nname: ${UNBROKEN.slice(0, 100)}\ndescription: ${TITLE}\nmodel: sonnet\n---\n\n${BODY}`,
  );
  await file(join(root, '.claude', 'rules', 'long.md'), BODY);
}

/** A linked worktree with one committed file that has a long name and a long line. */
async function worktree(root: string, parent: string): Promise<void> {
  const path = join(parent, 'aisdlc-1');
  git(root, 'worktree', 'add', '-q', '-b', `ai-sdlc/aisdlc-1-${'long-'.repeat(20)}`, path);
  await file(join(path, `${UNBROKEN}.txt`), `${'0123456789'.repeat(30)}\nshort line\n`);
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'change');
}

/** Fills the sandbox project and registers the empty one. */
export async function seed(sandbox: { dir: string; config: string }): Promise<void> {
  const root = join(sandbox.dir, PROJECT);
  const empty = join(sandbox.dir, EMPTY_PROJECT);
  await repository(root);
  await plansAndTasks(root);
  await board(root);
  await decisions(root);
  await knowledge(root);
  await memories(root);
  await extensions(root);
  await worktree(root, join(sandbox.dir, 'worktrees'));
  await file(join(root, '.ai-sdlc', 'pipeline.yaml'), `# ${UNBROKEN}${UNBROKEN}\nname: layout\n`);
  await repository(empty);
  await mkdir(join(empty, '.ai-sdlc'), { recursive: true });
  await file(
    join(sandbox.config, 'projects.json'),
    JSON.stringify({ schemaVersion: 'v1', projects: [{ root: empty }] }),
  );
}
