/** AISDLC-1855: which views are captured, what the prompt holds, and a capture that fails. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExecOptions, Runner } from '../runtime/exec.js';
import { FakeRunner, ok } from '../__test-helpers/fake-runner.js';
import type { TaskSpec } from '../types.js';
import { buildReviewPrompts } from './07-build-review-prompts.js';
import { aggregateVerdicts } from './08-aggregate-verdicts.js';
import {
  affectedViews,
  captureScreenshots,
  reviewScreenshots,
  screenshotSection,
} from './review-screenshots.js';

const REPO = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

let tmp: string;

function file(path: string, text = ''): void {
  mkdirSync(dirname(join(tmp, path)), { recursive: true });
  writeFileSync(join(tmp, path), text);
}

/** A small app: two views, one file they share, a design file and the shell. */
function app(): void {
  file(
    'desktop-app/src/views/index.tsx',
    [
      "import { PlansView } from './PlansView.js';",
      "import { TasksView, BoardView } from './TasksView.js';",
      "case 'Plans':\n      return <PlansView />;",
      "case 'Tasks':\n      return <TasksView />;",
      "case 'Board':\n      return <BoardView />;",
    ].join('\n'),
  );
  file(
    'desktop-app/src/views/PlansView.tsx',
    "import { x } from './shared.js';\nimport './PlansView.module.css';\nimport { B } from '../design/index.js';",
  );
  file('desktop-app/src/views/PlansView.module.css');
  file('desktop-app/src/views/TasksView.tsx', "import { x } from './shared.js';");
  file('desktop-app/src/views/shared.ts');
  file('desktop-app/src/design/index.ts');
  file('desktop-app/src/App.tsx');
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'shots-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('affectedViews', () => {
  beforeEach(app);

  it('gives only the view that alone uses a changed file', () => {
    expect(affectedViews(tmp, ['desktop-app/src/views/PlansView.module.css'])).toEqual(['Plans']);
    expect(affectedViews(tmp, ['desktop-app/src/views/TasksView.tsx'])).toEqual(['Tasks', 'Board']);
    expect(affectedViews(tmp, ['desktop-app/src/views/shared.ts'])).toEqual([
      'Plans',
      'Tasks',
      'Board',
    ]);
  });

  it('gives all views for a design file, the shell, a deleted file or an unreadable view list', () => {
    expect(affectedViews(tmp, ['desktop-app/src/design/index.ts'])).toBe('all');
    expect(affectedViews(tmp, ['desktop-app/src/App.tsx'])).toBe('all');
    expect(affectedViews(tmp, ['desktop-app/src/views/Gone.tsx'])).toBe('all');
    rmSync(join(tmp, 'desktop-app/src/views/index.tsx'));
    expect(affectedViews(tmp, ['desktop-app/src/views/PlansView.tsx'])).toBe('all');
  });

  it('gives no view for a change that the app does not draw', () => {
    expect(
      affectedViews(tmp, [
        'pipeline-cli/src/a.ts',
        'desktop-app/README.md',
        'desktop-app/e2e/layout.e2e.test.ts',
        'desktop-app/src/App.test.tsx',
        'desktop-app/src/__test-helpers/fake-service.ts',
        'desktop-app/src/gallery/Gallery.tsx',
      ]),
    ).toEqual([]);
  });

  it('reads the views of the real app', () => {
    expect(affectedViews(REPO, ['desktop-app/src/views/MemoriesView.tsx'])).toEqual(['Memories']);
    expect(affectedViews(REPO, ['desktop-app/src/design/tokens.css'])).toBe('all');
  });
});

const shot = (name: string) => join(tmp, 'desktop-app/e2e-screenshots', name);

/** A capture command that saves the named screenshots and exits with `code`. */
function capturing(names: string[], code = 0, calls: ExecOptions[] = []): Runner {
  return async (_command, _args, opts = {}) => {
    calls.push(opts);
    for (const n of names) file(join('desktop-app/e2e-screenshots', n));
    return { stdout: 'layout output', stderr: '', code };
  };
}

describe('captureScreenshots', () => {
  it('lists the narrow and wide screenshots of the project with content', async () => {
    file('desktop-app/e2e-screenshots/p-Plans-old-1920x1080.png');
    const calls: ExecOptions[] = [];
    const capture = await captureScreenshots({
      worktreePath: tmp,
      views: ['Plans'],
      runner: capturing(
        [
          'p-Plans-view-1200x800.png',
          'p-Plans-view-1440x900.png',
          'p-Plans-view-1920x1080.png',
          'empty-project-Plans-view-1920x1080.png',
        ],
        0,
        calls,
      ),
    });
    expect(capture).toEqual({
      paths: [shot('p-Plans-view-1200x800.png'), shot('p-Plans-view-1920x1080.png')],
    });
    expect(calls[0]!.env).toEqual({ AI_SDLC_LAYOUT_VIEWS: 'Plans' });
    expect(existsSync(shot('p-Plans-old-1920x1080.png'))).toBe(false);
  });

  it('asks for every view with an empty filter and keeps the output of a failed check', async () => {
    const calls: ExecOptions[] = [];
    const capture = await captureScreenshots({
      worktreePath: tmp,
      views: 'all',
      runner: capturing(['p-Plans-view-1200x800.png'], 1, calls),
    });
    expect(calls[0]!.env).toEqual({ AI_SDLC_LAYOUT_VIEWS: '' });
    expect(capture.failure).toBeUndefined();
    expect(capture.output).toBe('layout output');
  });

  it('states the views with no screenshot, and a command that saved none or did not start', async () => {
    const partial = await captureScreenshots({
      worktreePath: tmp,
      views: ['Plans', 'Tasks'],
      runner: capturing(['p-Plans-view-1200x800.png'], 1),
    });
    expect(partial.failure).toBe('no screenshot of Tasks, the capture command exited 1');

    const none = await captureScreenshots({
      worktreePath: tmp,
      views: 'all',
      runner: async () => ({ stdout: '', stderr: '', code: 1, signal: 'SIGTERM' }),
    });
    expect(none).toEqual({
      paths: [],
      failure: 'no screenshot was saved, the capture command exited 1 (SIGTERM)',
    });

    const thrown = await captureScreenshots({
      worktreePath: tmp,
      views: 'all',
      runner: async () => {
        throw new Error('spawn pnpm ENOENT');
      },
    });
    expect(thrown.failure).toBe('the capture could not run: spawn pnpm ENOENT');
  });
});

describe('reviewScreenshots', () => {
  beforeEach(app);

  it('does not run the code of untrusted work, and says so', async () => {
    const calls: ExecOptions[] = [];
    const res = await reviewScreenshots({
      worktreePath: tmp,
      changedFiles: ['desktop-app/src/App.tsx'],
      runner: capturing([], 0, calls),
      trusted: false,
    });
    expect(calls).toEqual([]);
    expect(res?.note).toContain('not trusted backlog work');
    expect(res?.section).toContain('Screenshots are incomplete');
  });

  it('puts the output of a failed check in the section', () => {
    expect(screenshotSection({ paths: ['/a.png'], output: 'boom' })).toContain('boom');
  });
});

const task: TaskSpec = {
  id: 'AISDLC-1',
  title: 'demo',
  status: 'In Progress',
  acceptanceCriteria: ['a'],
  acceptanceCriteriaChecked: [false],
  description: 'd',
  rawBody: '',
  filePath: '',
};

/** Step 7 over a diff of `files`, with the capture command handled by `capture`. */
function build(files: string, capture: Runner, more: { screenshots?: boolean } = {}) {
  const git = new FakeRunner()
    .on(/diff --text/, ok('d\n'))
    .on(/diff --name-only/, ok(files))
    .toRunner();
  return buildReviewPrompts({
    taskId: 'AISDLC-1',
    task,
    branch: 'b',
    worktreePath: tmp,
    workDir: tmp,
    codexAvailable: true,
    sourceKind: 'backlog',
    artifactsDir: join(tmp, 'arts'),
    reviewers: ['code-reviewer', 'test-reviewer', 'security-reviewer'],
    runner: (command, args, opts) =>
      command === 'pnpm' ? capture(command, args, opts) : git(command, args, opts),
    ...more,
  });
}

/** The prompt text without the per-build nonce. */
const stable = (prompt: string) => prompt.replace(/\n[^\n]*nonce[^\n]*\n$/i, '\n');

describe('Step 7 with a desktop app diff', () => {
  beforeEach(app);

  it('names the screenshots in the prompt of the reviewer that judges the look', async () => {
    const r = await build(
      'desktop-app/src/views/PlansView.tsx\0',
      capturing(['p-Plans-view-1920x1080.png']),
    );
    const prompt = (name: string) => r.prompts.find((p) => p.reviewer === name)!.prompt;
    expect(prompt('code-reviewer')).toContain(shot('p-Plans-view-1920x1080.png'));
    expect(prompt('test-reviewer')).not.toContain('Screenshots');
    expect(prompt('security-reviewer')).not.toContain('Screenshots');
    expect(r.screenshotNote).toBeUndefined();
  });

  it('leaves the prompt of any other diff unchanged and captures nothing', async () => {
    const calls: ExecOptions[] = [];
    const capture = capturing(['p-Plans-view-1920x1080.png'], 0, calls);
    const withStep = await build('pipeline-cli/src/a.ts\0', capture);
    const without = await build('pipeline-cli/src/a.ts\0', capture, { screenshots: false });
    expect(calls).toEqual([]);
    expect(withStep.prompts.map((p) => stable(p.prompt))).toEqual(
      without.prompts.map((p) => stable(p.prompt)),
    );
    expect(withStep.harnessNote).toBe(without.harnessNote);
  });

  it('states a failed capture in the verdict and still builds every prompt', async () => {
    const r = await build('desktop-app/src/views/PlansView.tsx\0', capturing([], 1));
    expect(r.prompts).toHaveLength(3);
    expect(r.prompts[0]!.prompt).toContain('State this in your `summary`');
    const verdict = await aggregateVerdicts({
      verdicts: r.prompts.map((p) => ({
        agentId: p.reviewer,
        harness: 'claude-code',
        approved: true,
        findings: [],
      })),
      harnessNote: r.harnessNote,
    });
    expect(verdict.decision).toBe('APPROVED');
    expect(verdict.summary).toContain(
      'desktop app screenshots: no screenshot was saved, the capture command exited 1',
    );
  });
});
