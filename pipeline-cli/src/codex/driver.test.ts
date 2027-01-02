/**
 * The Codex driver (AISDLC-1920) with a stub `codex` and a stub `claude`: the
 * real `next-step`, review finalize, ship and commit step, against a real git
 * repository with a worktree. No model is called.
 */

import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import { isRunning } from '../__test-helpers/is-running.js';
import { codexProofDirs, type CodexReviewTrial } from '../attestation/codex-review-proof.js';
import {
  makeHarness,
  makeTask,
  writeDemoTaskFile,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import { readState, rollbackStatus, type NextStepDeps } from '../next-step/next-step.js';
import { bootstrapPromptFor } from '../next-step/review-prepare.js';
import type { ReviewRoundState, SpawnedReviewer } from '../next-step/types.js';
import { blockedChanges, commitDeveloperWork, outsidePaths, readGitPointer } from './commit.js';
import {
  codexRunStatePath,
  insideCodexSandbox,
  mainInstructionsOf,
  removeApiKeys,
  runCodexTask,
  type CodexDriverOptions,
} from './driver.js';
import { codexExecArgs, runProcess, sessionModels, userMcpServers } from './exec.js';
import { defaultRunner } from '../runtime/exec.js';
import { WORKFLOW_PATH } from '../workflow/digest.js';
import { buildExecuteGraph, renderYaml } from '../workflow/graph.js';

// The real function, which one test makes fail.
vi.mock('../next-step/next-step.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../next-step/next-step.js')>();
  return { ...actual, rollbackStatus: vi.fn(actual.rollbackStatus) };
});

const REPO = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const TABLE = readFileSync(join(REPO, '.ai-sdlc', 'model-routing.yaml'), 'utf-8');
const PR = 'https://github.com/o/r/pull/9';
const ROLES = ['code-reviewer', 'test-reviewer', 'security-reviewer'] as const;
const HEAD_SHA = 'a'.repeat(40);
const TREE_SHA = 'b'.repeat(40);
const BASE_SHA = 'c'.repeat(40);

/** A stand-in for both CLIs; `$STUB_DIR/cfg.json` sets the answers, `calls.jsonl` records them. */
const STUB = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.STUB_DIR;
const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'cfg.json'), 'utf8'));
const args = process.argv.slice(2);
const bin = path.basename(process.argv[1]);
const exec = bin === 'codex' && args[0] === 'exec';
const prompt = exec || args[0] === '-p' ? fs.readFileSync(0, 'utf8') : '';
const after = (flag) => args[args.indexOf(flag) + 1];
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({
  bin, args, prompt, cwd: process.cwd(), role: process.env.AI_SDLC_ROLE,
  tmpdir: process.env.TMPDIR,
  keys: Object.keys(process.env).filter((k) => /API_KEY|AUTH_TOKEN|CODEX_SPAWN/.test(k)),
}) + '\\n');
const out = (v) => process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v));

if (bin === 'claude') {
  if (args[0] === 'auth') out(cfg.auth);
  else if (args[0] === 'plugin') out(cfg.plugins);
  else {
    const reports = cfg.reports.filter((r) => prompt.includes('ai-sdlc:' + r.agent) || args.includes('--resume'));
    const bad = cfg.badReportOnce && !args.includes('--resume');
    out({ result: bad ? 'LGTM' : JSON.stringify({ reviewers: cfg.badReportOnce ? cfg.reports : reports }),
      session_id: 'sess-1', is_error: !!cfg.claudeError });
  }
} else if (args[0] === 'mcp') {
  out(cfg.mcp ?? []);
  process.stderr.write(cfg.mcpStderr || '');
  process.exitCode = cfg.mcpExit || 0;
} else if (args[0] === '--version') out('codex-cli 0.177.3\\n');
else if (args[0] === 'login') {
  process.stderr.write(cfg.login);
  process.exitCode = cfg.login.startsWith('Logged in') ? 0 : 1;
} else if (args[0] === 'app-server') {
  const root = '/plugins/ai-sdlc/hooks';
  const hooks = ['enforce-blocked-actions.sh', 'enforce-role-tools.sh', 'parent-on-main.sh', 'codex-session-start.sh'].map((g) => ({
    source: 'plugin', pluginId: 'ai-sdlc@ai-sdlc-codex', eventName: g.startsWith('codex-') ? 'sessionStart' : 'preToolUse', handlerType: 'command',
    command: 'bash "' + root + '/' + g + '"', sourcePath: root + '/hooks.json', matcher: null,
    enabled: !cfg.guardsOff, trustStatus: 'trusted',
  }));
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    const data = method === 'hooks/list' ? [{ hooks, warnings: [] }]
      : ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'].map((m) => ({ id: m }));
    if (method !== 'initialized') out(JSON.stringify({ id, result: method === 'initialize' ? {} : { data } }) + '\\n');
  });
} else if (args.at(-1).includes('touch ')) {
  process.stderr.write('Command blocked by PreToolUse hook: preflight canary refused\\n');
} else {
  const developer = after('-s') === 'workspace-write';
  const id = require('node:crypto').randomUUID();
  const sessions = path.join(process.env.CODEX_HOME, 'sessions', '2026', '01', '01');
  fs.mkdirSync(sessions, { recursive: true });
  const model = (developer ? cfg.developerModel : cfg.reviewerModel) || after('-m');
  const file = path.join(sessions, 'rollout-2026-' + id + '.jsonl');
  fs.writeFileSync(file, 'noise\\n' + (cfg.noModel ? '' : JSON.stringify({ type: 'turn_context', payload: { model } }) + '\\n'));
  if (cfg.provableReviews && !developer) {
    const verdict = JSON.stringify({ approved: false, findings: [] });
    const lines = [
      ['session_meta', { id, originator: 'codex_exec', source: 'exec', timestamp: new Date().toISOString() }],
      ['event_msg', { type: 'task_started' }],
      ['response_item', { type: 'additional_tools', tools: [{ name: 'exec' }] }],
      ['response_item', { type: 'message', role: 'user', content: [{ text: prompt }],
        internal_chat_message_metadata_passthrough: { content_item_kinds: ['user.text'] } }],
      ['turn_context', { model, sandbox_policy: { type: 'read-only' }, permission_profile: {
        type: 'managed', network: 'restricted',
        file_system: { type: 'restricted', entries: [{ access: 'read' }] } } }],
      ['event_msg', { type: 'task_complete', last_agent_message: verdict }],
    ];
    fs.writeFileSync(file, lines.map(([type, payload]) => JSON.stringify({ type, payload })).join('\\n'));
    const markers = path.join(process.env.CODEX_HOME, 'ai-sdlc-codex-review', 'markers');
    fs.mkdirSync(markers, { recursive: true });
    fs.writeFileSync(path.join(markers, id + '.json'),
      JSON.stringify({ sessionId: id, source: 'startup', firedAt: new Date().toISOString() }));
  }
  out(JSON.stringify({ type: 'thread.started', thread_id: id }) + '\\n');
  if (developer) {
    if (process.env.TMPDIR) fs.writeFileSync(path.join(process.env.TMPDIR, 'scratch'), 'x');
    for (const [file, text] of Object.entries(cfg.files)) {
      const to = path.join(after('-C'), file);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, text + '// pass ' + require('node:crypto').randomUUID() + '\\n');
    }
  }
  fs.writeFileSync(after('-o'), JSON.stringify(developer
    ? { summary: 'did it', filesChanged: cfg.claimed ?? Object.keys(cfg.files), commitSha: null,
        acceptanceCriteriaMet: [1, 2], notes: '' }
    : { approved: true, findings: [], summary: 'codex says fine' }));
  process.exitCode = (developer ? cfg.developerExit : cfg.reviewerExit) || 0;
}
`;

interface Call {
  bin: 'codex' | 'claude';
  args: string[];
  prompt: string;
  cwd: string;
  role?: string;
  tmpdir?: string;
  keys: string[];
}

// The CLI stubs and git hooks are written to the temp directory (AISDLC-1760).
const itStub = it.skipIf(!CAN_EXEC_TMP);

let h: Harness;
let repo: string;
let worktree: string;
let stubDir: string;
let cfg: Record<string, unknown>;
let env: NodeJS.ProcessEnv;
/** The workflow document on the base ref; none means the built-in graph. */
let baseWorkflow: string | undefined;
/** The files of each verdict commit: the record, then its leaves. */
let blobs: string[];

const git = (args: string[], cwd = repo): string =>
  execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const executable = (path: string, text: string): void => {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
};

const report = (agent: string, approved: boolean) => ({
  agent,
  agentId: `claude-${agent}`,
  approved,
  findings: approved ? [] : [{ severity: 'major', file: 'src/a.ts', line: 1, message: 'fix me' }],
  summary: 'claude',
});

function setUp(): void {
  h = makeHarness();
  repo = join(h.root, 'repo');
  stubDir = join(h.root, 'stub');
  const hooks = join(h.root, 'hooks');
  for (const dir of [repo, stubDir, hooks]) mkdirSync(dir, { recursive: true });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 't@example.com']);
  git(['config', 'user.name', 't']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'core.hooksPath', hooks]);
  executable(join(hooks, 'pre-commit'), `#!/bin/sh\necho ran >> "${stubDir}/pre-commit.log"\n`);
  writeDemoTaskFile(repo);
  // CodeQL runs on pull requests here, so a task PR opens as a draft.
  mkdirSync(join(repo, '.github', 'workflows'), { recursive: true });
  writeFileSync(
    join(repo, '.github', 'workflows', 'codeql.yml'),
    'on: [pull_request]\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n',
  );
  writeFileSync(join(repo, '.gitignore'), '.active-task\n.worktrees/\n');
  git(['add', '-A']);
  git(['commit', '-m', 'init']);
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  rmSync(join(stubDir, 'pre-commit.log'), { force: true });
  worktree = join(repo, '.worktrees', 'aisdlc-900');
  git(['worktree', 'add', worktree, '-b', 'ai-sdlc/aisdlc-900-demo-task']);

  executable(join(stubDir, 'codex'), STUB);
  executable(join(stubDir, 'claude'), STUB);
  cfg = {
    files: { 'src/a.ts': 'export const a = 1;\n' },
    login: 'Logged in using ChatGPT\n',
    auth: { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' },
    plugins: [{ id: 'ai-sdlc@ai-sdlc-local', enabled: true }],
    reports: ROLES.map((r) => report(r, true)),
  };
  env = {
    PATH: process.env.PATH,
    HOME: join(h.root, 'home'),
    CODEX_HOME: join(h.root, 'codex-home'),
    STUB_DIR: stubDir,
  };

  // No workflow file and no config on the base ref: the built-in graph of the engine runs.
  baseWorkflow = undefined;
  h.runner.on(/^git show \S*:\.ai-sdlc\/workflow\.yaml/, () =>
    baseWorkflow ? ok(baseWorkflow) : fail('none'),
  );
  h.runner.on(/^git show /, fail('none'));
  h.runner.on(/gh pr list --head/, ok('[]'));
  h.runner.on(/gh pr create/, ok(`${PR}\n`));
  h.runner.on(/^git diff --cached --quiet/, { code: 1, stdout: '', stderr: '' });
  // What a verdict record needs, so that an approved run really builds one.
  h.runner.on(/rev-parse HEAD\^\{tree\}/, ok(`${TREE_SHA}\n`));
  h.runner.on(/rev-parse HEAD/, ok(`${HEAD_SHA}\n`));
  h.runner.on(/^git merge-base/, ok(`${BASE_SHA}\n`));
  h.runner.on(/config --get remote.origin.url/, ok('https://github.com/o/r.git\n'));
  blobs = [];
  h.runner.on(/^git hash-object/, (args) => {
    blobs.push(readFileSync(args.at(-1)!, 'utf-8'));
    return ok(`${'d'.repeat(40)}\n`);
  });
  h.runner.on(/^git commit-tree/, ok(`${'e'.repeat(40)}\n`));
  h.runner.on(/issues\/\d+\/comments/, ok('[]'));
  const wtAiSdlc = join(worktree, '.ai-sdlc');
  for (const role of ROLES) {
    h.present.add(join(wtAiSdlc, 'transcripts', 'aisdlc-900', `${role}.jsonl`));
    h.present.add(join(wtAiSdlc, 'verdicts', `${role}-aisdlc-900.json`));
  }
}
beforeEach(setUp);
afterEach(() => h.cleanup());

function reviewRound(round: number): ReviewRoundState {
  const spawned = ROLES.map((role): SpawnedReviewer => {
    const promptFile = join(h.ctx.filesDir, `review-r${round}-${role}.md`);
    mkdirSync(h.ctx.filesDir, { recursive: true });
    writeFileSync(promptFile, `review as ${role}`);
    return { reviewer: role, agent: role, harness: 'claude-code', leafModel: 'm', promptFile };
  });
  return {
    round,
    spawned,
    autoApproved: [],
    headSha: HEAD_SHA,
    nonce: 'n',
    harnessNote: '',
    classifier: { reviewers: ['testing', 'critic', 'security'], confidence: 1, fellOpen: false },
    incremental: {
      reason: 'no-marker',
      skip: false,
      deltaOnly: false,
      deltaSize: 0,
      lastReviewedSha: null,
      contentHash: 'c',
    },
    reviewedPaths: { headSha: '', paths: ['src/a.ts'], requireThree: true },
  };
}

const deps = (): Partial<NextStepDeps> => ({
  initTask: async () => {
    mkdirSync(h.ctx.filesDir, { recursive: true });
    const promptFile = join(h.ctx.filesDir, 'developer-prompt-1.md');
    writeFileSync(promptFile, 'TASK PROMPT');
    return {
      ok: true,
      branch: 'ai-sdlc/aisdlc-900-demo-task',
      worktreePath: worktree,
      task: makeTask({ title: 'feat(x): demo task' }),
      fromStatus: 'To Do',
      promptFile,
    };
  },
  prepareReview: async (_c, _s, round) => ({
    kind: 'spawn',
    review: reviewRound(round),
    classifierLine: '',
  }),
  leasePreflight: () => ({ status: 'skipped' }) as never,
  preSignRebase: async () => ({ kind: 'skipped', reason: 'up to date' }),
  runVerify: async () => ({
    ok: true,
    results: [],
    verifications: { build: 'passed', test: 'passed', lint: 'passed', format: 'passed' },
  }),
  buildDeveloperPrompt: async (o) => ({ prompt: `iteration ${o.iteration}`, task: o.task }),
});

function run(over: Partial<CodexDriverOptions> = {}) {
  writeFileSync(join(stubDir, 'cfg.json'), JSON.stringify(cfg));
  const statePath = codexRunStatePath(env, 'AISDLC-900', repo);
  Object.assign(h.ctx, {
    workDir: repo,
    env,
    statePath,
    filesDir: `${statePath}.files`,
    pluginScriptsDir: join(REPO, 'ai-sdlc-plugin', 'scripts'),
  });
  return runCodexTask({
    task: 'AISDLC-900',
    ctx: h.ctx,
    codexBin: join(stubDir, 'codex'),
    claudeBin: join(stubDir, 'claude'),
    deps: deps(),
    readBaseTable: () => TABLE,
    ...over,
  });
}

const calls = (): Call[] =>
  existsSync(join(stubDir, 'calls.jsonl'))
    ? readFileSync(join(stubDir, 'calls.jsonl'), 'utf-8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Call)
    : [];

/** The `codex exec` calls of agents; the preflight call has no output schema. */
const agents = (): Call[] => calls().filter((c) => c.args.includes('--output-schema'));
const after = (c: Call, flag: string): string => c.args[c.args.indexOf(flag) + 1]!;
const developers = (): Call[] => agents().filter((c) => c.role === 'developer');
const reviewers = (): Call[] => agents().filter((c) => c.role !== 'developer');
const reason = (i: Awaited<ReturnType<typeof run>>): string =>
  i.action === 'stop' ? i.reason : `not stopped: ${i.action}`;

describe('one task from start to a draft pull request', () => {
  itStub('goes from spawn-developer to a draft PR call through next-step (AC-1)', async () => {
    const out = await run();
    expect(out).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });

    const create = h.runner.calls.find((c) => c.command === 'gh' && c.args[1] === 'create');
    expect(create!.args).toContain('--draft');
    expect(git(['log', '-1', '--format=%s'], worktree)).toBe('feat(x): demo task (AISDLC-900)');
    expect(git(['show', '--name-only', '--format=', 'HEAD'], worktree)).toBe('src/a.ts');
    expect(out.action === 'done' && out.developer?.commitSha).toBe(
      git(['rev-parse', 'HEAD'], worktree),
    );
    expect(readFileSync(join(stubDir, 'pre-commit.log'), 'utf-8')).toBe('ran\n');
  });

  itStub(
    'starts each agent with its sandbox, the model of the table and no bypass flag (AC-2)',
    async () => {
      await run();
      const [developer] = developers();
      expect(developers()).toHaveLength(1);
      expect(after(developer!, '-s')).toBe('workspace-write');
      expect(after(developer!, '-C')).toBe(worktree);
      expect(after(developer!, '-m')).toBe('gpt-6.2-sol');
      expect(developer!.args).toContain('sandbox_workspace_write.network_access=false');
      expect(developer!.args).toContain('sandbox_workspace_write.exclude_slash_tmp=true');
      expect(developer!.args).toContain('sandbox_workspace_write.exclude_tmpdir_env_var=true');
      // A private TMPDIR inside the worktree, gone after the run and never committed.
      expect(developer!.tmpdir!.startsWith(join(worktree, '.codex-tmp-'))).toBe(true);
      expect(existsSync(developer!.tmpdir!)).toBe(false);
      for (const agent of agents()) expect(agent.args).toContain('web_search="disabled"');
      expect(developer!.prompt).toContain('TASK PROMPT');
      expect(developer!.prompt).toContain('Do not commit, push or open a pull request');
      expect(developer!.prompt).not.toMatch(/^---$\n^name:/m);

      expect(
        reviewers()
          .map((c) => c.role)
          .sort(),
      ).toEqual([...ROLES].sort());
      for (const reviewer of reviewers()) {
        expect(after(reviewer, '-s')).toBe('read-only');
        expect(after(reviewer, '-m')).toBe(
          reviewer.role === 'security-reviewer' ? 'gpt-6.3-astra' : 'gpt-6.2-sol',
        );
        expect(reviewer.args).toContain('--ignore-user-config');
        expect(reviewer.args.join(' ')).toContain('--disable plugins');
        expect(reviewer.prompt).toContain(`review as ${reviewer.role}`);
      }
      for (const call of calls().filter((c) => c.bin === 'codex')) {
        expect(call.args.join(' ')).not.toMatch(
          /dangerously|danger-full-access|approve-for-me|--trust|--add-dir/,
        );
      }
    },
  );

  itStub('sends the reviews to Claude Code with the registered agents', async () => {
    await run();
    const [coordinator] = calls().filter((c) => c.bin === 'claude' && c.args[0] === '-p');
    expect(coordinator!.cwd.endsWith('repo')).toBe(true);
    expect(coordinator!.args.join(' ')).not.toContain('dangerously');
    for (const role of ROLES) expect(coordinator!.prompt).toContain(`ai-sdlc:${role}`);
    expect(coordinator!.prompt).toContain(
      bootstrapPromptFor(join(h.ctx.filesDir, 'review-r1-code-reviewer.md')),
    );
  });

  itStub('asks the same Claude Code session to correct a report it cannot use', async () => {
    cfg.badReportOnce = true;
    expect((await run()).action).toBe('done');
    const claude = calls().filter((c) => c.bin === 'claude' && c.args[0] === '-p');
    expect(claude).toHaveLength(2);
    expect(after(claude[1]!, '--resume')).toBe('sess-1');
  });

  itStub('runs no Codex review when they are switched off', async () => {
    expect((await run({ codexReviews: false })).action).toBe('done');
    expect(reviewers()).toEqual([]);
  });

  const trialsOf = (): CodexReviewTrial[] => {
    const dir = codexProofDirs(env.CODEX_HOME!).trials;
    return existsSync(dir)
      ? readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf-8')))
      : [];
  };
  /** A verdict record without the times of its run. */
  const records = (): string[] =>
    blobs.map((b) => b.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME')).sort();

  itStub(
    'stores a passing trial that changes neither the round nor the verdict record',
    async () => {
      const without = await run({ codexReviews: false });
      const before = records();
      expect(before.length).toBeGreaterThan(0);
      h.cleanup();
      setUp();

      // Every Codex reviewer says "not approved"; the round stays approved.
      cfg.provableReviews = true;
      const withTrial = await run({ writableRoots: () => [worktree] });

      const trials = trialsOf();
      expect(trials).toHaveLength(ROLES.length);
      for (const trial of trials) {
        expect(trial.checks.filter((c) => !c.ok)).toEqual([]);
        expect(trial).toMatchObject({ trial: true, passed: true, verdict: { approved: false } });
      }
      expect(withTrial).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
      expect(without).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
      expect(records()).toEqual(before);
    },
  );

  itStub('records the failed checks when the session-start hook did not run', async () => {
    await run();
    const [trial] = trialsOf();
    expect(trial!.passed).toBe(false);
    expect(trial!.verdict).toBeNull();
    expect(trial!.checks.find((c) => c.name === 'hook-marker')!.ok).toBe(false);
    expect(h.logs.join('\n')).toContain('Codex review trial (does not count)');
  });

  itStub('keeps going when a trial cannot be stored', async () => {
    mkdirSync(env.CODEX_HOME!, { recursive: true });
    writeFileSync(join(env.CODEX_HOME!, 'ai-sdlc-codex-review'), 'a file, not a folder');
    expect((await run()).action).toBe('done');
    expect(h.logs.join('\n')).toContain('Codex review trial not stored');
    expect(reviewers()).toHaveLength(ROLES.length);
  });

  itStub('keeps going when a stored Codex review fails', async () => {
    cfg.reviewerExit = 1;
    expect((await run()).action).toBe('done');
    expect(h.logs.join('\n')).toContain('Codex review not stored');
  });

  itStub('keeps going when a stored Codex review throws', async () => {
    const base = deps();
    const out = await run({
      deps: {
        ...base,
        prepareReview: async (_c, _s, round) => {
          const review = reviewRound(round);
          // Reading a prompt file that is not there throws.
          review.spawned[0]!.promptFile = join(h.root, 'no-prompt.md');
          return { kind: 'spawn', review, classifierLine: '' };
        },
      },
    });
    expect(h.logs.join('\n')).toContain('Codex review not stored: code-reviewer: ENOENT');
    expect(out.action).toBe('done');
  });

  it.each(['gh:12', '#12', '12', 'not a task'])('refuses the argument %s', async (task) => {
    expect(reason(await run({ task }))).toContain('backlog task id only');
    expect(calls()).toEqual([]);
  });

  itStub(
    'reaches the pull request on a rerun after an abort that followed the commit',
    async () => {
      cfg.claudeError = true;
      expect(reason(await run())).toContain('Claude Code did not run the review');
      expect(git(['log', '-1', '--format=%s'], worktree)).toBe('feat(x): demo task (AISDLC-900)');

      cfg.claudeError = false;
      cfg.files = {};
      expect(await run()).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
      expect(h.runner.calls.some((c) => c.command === 'gh' && c.args[1] === 'create')).toBe(true);
    },
  );

  itStub('refuses an empty first round beside a stale run folder', async () => {
    const files = `${codexRunStatePath(env, 'AISDLC-900', repo)}.files`;
    mkdirSync(files, { recursive: true });
    writeFileSync(join(files, 'run-base'), BASE_SHA);
    cfg.files = {};
    expect(reason(await run())).toContain('the change is empty');
  });

  itStub('stops before the developer when an MCP server cannot be named', async () => {
    mkdirSync(env.CODEX_HOME!, { recursive: true });
    writeFileSync(join(env.CODEX_HOME!, 'config.toml'), '[mcp_servers."my server"]\n');
    expect(reason(await run())).toContain('mcp_servers entry this run cannot switch off');
    expect(agents()).toEqual([]);
  });

  itStub('stops the run when the developer process fails', async () => {
    cfg.developerExit = 1;
    expect(reason(await run())).toContain('codex exec for the developer failed (1)');
    expect(git(['log', '-1', '--format=%s'], worktree)).toBe('init');
  });
});

describe('stops before an agent starts (AC-3)', () => {
  itStub('on a failed preflight', async () => {
    cfg.guardsOff = true;
    expect(reason(await run())).toMatch(/preflight failed: guards not active.*Next step/);
    expect(agents()).toEqual([]);
  });

  it('when started inside a Codex sandbox', async () => {
    env.CODEX_SANDBOX = 'seatbelt';
    const out = reason(await run());
    expect(out).toContain('from a terminal');
    expect(out).toContain('approve this one command');
    expect(calls()).toEqual([]);
  });

  it('when CODEX_HOME cannot be written', () => {
    const file = join(h.root, 'a-file');
    writeFileSync(file, '');
    expect(insideCodexSandbox({ CODEX_HOME: file })).toBe(true);
    expect(insideCodexSandbox({ CODEX_HOME: join(h.root, 'fine') })).toBe(false);
    expect(insideCodexSandbox({ CODEX_SANDBOX_NETWORK_DISABLED: '1' })).toBe(true);
  });

  itStub.each([
    ['is not installed', { claudeBin: '/nonexistent/claude' }, {}, 'not available'],
    ['is signed out', {}, { auth: { loggedIn: false } }, 'no signed-in subscription'],
    [
      'uses an API key',
      {},
      { auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' } },
      'no signed-in subscription',
    ],
    ['lacks the plugin', {}, { plugins: [] }, 'no enabled ai-sdlc plugin'],
  ])('when Claude Code %s', async (_name, options, over, expected) => {
    Object.assign(cfg, over);
    expect(reason(await run(options))).toContain(expected);
    expect(agents()).toEqual([]);
  });

  it('on a broken model table', async () => {
    expect(reason(await run({ readBaseTable: () => null }))).toContain('no-table');
    expect(calls()).toEqual([]);
  });
});

describe('the commit step (AC-4)', () => {
  const commit = (
    claimed: string[] = [],
    pointer = readGitPointer(worktree),
    title = 'demo task',
    runBase?: string,
    blockedBefore?: ReadonlyMap<string, string>,
  ) =>
    commitDeveloperWork({
      runner: defaultRunner,
      env: {},
      workDir: repo,
      worktreePath: worktree,
      taskId: 'AISDLC-900',
      title,
      claimed,
      gitPointer: pointer,
      ...(runBase ? { runBase } : {}),
      ...(blockedBefore ? { blockedBefore } : {}),
      messageFile: join(h.root, 'message.txt'),
      writeMessage: (p, t) => writeFileSync(p, t),
    });

  itStub('runs the git hooks and returns the real commit id', async () => {
    writeFileSync(join(worktree, 'new.txt'), 'x');
    const out = await commit(['new.txt']);
    expect(out).toEqual({
      ok: true,
      sha: git(['rev-parse', 'HEAD'], worktree),
      files: ['new.txt'],
    });
    expect(git(['log', '-1', '--format=%s'], worktree)).toBe('feat: demo task (AISDLC-900)');
    expect(readFileSync(join(stubDir, 'pre-commit.log'), 'utf-8')).toBe('ran\n');
  });

  it('keeps the commit header within 100 characters', async () => {
    writeFileSync(join(worktree, 'new.txt'), 'x');
    expect(await commit([], readGitPointer(worktree), `fix: ${'a'.repeat(200)}`)).toMatchObject({
      ok: true,
    });
    const header = git(['log', '-1', '--format=%s'], worktree);
    expect(header).toHaveLength(100);
    expect(header.endsWith(' (AISDLC-900)')).toBe(true);
  });

  itStub('refuses when a hook refuses', async () => {
    executable(join(h.root, 'hooks', 'pre-commit'), '#!/bin/sh\necho "lint broke" >&2\nexit 1\n');
    writeFileSync(join(worktree, 'new.txt'), 'x');
    expect(await commit()).toMatchObject({
      ok: false,
      reason: expect.stringContaining('lint broke'),
    });
  });

  itStub('commits a deletion and a rename after a hook refused them once', async () => {
    writeFileSync(join(worktree, 'gone.txt'), 'gone\n');
    writeFileSync(join(worktree, 'old.txt'), 'renamed\n');
    git(['add', 'gone.txt', 'old.txt'], worktree);
    git(['commit', '-m', 'files'], worktree);
    rmSync(join(worktree, 'gone.txt'));
    renameSync(join(worktree, 'old.txt'), join(worktree, 'new.txt'));
    const hook = join(h.root, 'hooks', 'pre-commit');
    executable(hook, '#!/bin/sh\nexit 1\n');
    expect(await commit()).toMatchObject({ ok: false, refusedCommit: true });
    executable(hook, '#!/bin/sh\n');
    expect(await commit()).toMatchObject({ ok: true });
    const names = git(['show', '--name-status', '--no-renames', '--format=', 'HEAD'], worktree);
    expect(names.split('\n').sort()).toEqual(['A\tnew.txt', 'D\tgone.txt', 'D\told.txt']);
  });

  it('refuses an empty change, the task file alone included', async () => {
    writeFileSync(join(worktree, 'backlog', 'tasks', 'aisdlc-900 - demo-task.md'), 'status flip');
    expect(await commit()).toEqual({ ok: false, reason: 'commit: the change is empty' });
  });

  it('refuses a claimed path outside the worktree', async () => {
    writeFileSync(join(worktree, 'new.txt'), 'x');
    expect(await commit(['../../escape.ts'])).toMatchObject({
      ok: false,
      reason: expect.stringContaining('outside the worktree: ../../escape.ts'),
    });
  });

  it('refuses a new symlink that leads outside the worktree', async () => {
    symlinkSync(join(h.root, 'stub'), join(worktree, 'link'));
    expect(await commit()).toMatchObject({
      ok: false,
      reason: expect.stringContaining('outside the worktree: link'),
    });
  });

  itStub('refuses a changed .git pointer and a missing hook', async () => {
    writeFileSync(join(worktree, 'new.txt'), 'x');
    expect(await commit([], 'gitdir: /elsewhere\n')).toMatchObject({ ok: false });
    git(['config', 'core.hooksPath', '.hooks']);
    mkdirSync(join(repo, '.hooks'));
    executable(join(repo, '.hooks', 'pre-commit'), '#!/bin/sh\n');
    expect(await commit()).toMatchObject({
      ok: false,
      reason: expect.stringContaining('no pre-commit hook'),
    });
  });

  it('returns HEAD for an unchanged round after a commit of this run', async () => {
    const runBase = git(['rev-parse', 'HEAD'], worktree);
    writeFileSync(join(worktree, 'new.txt'), 'x');
    await commit();
    const sha = git(['rev-parse', 'HEAD'], worktree);
    expect(await commit([], readGitPointer(worktree), 'demo task', runBase)).toEqual({
      ok: true,
      sha,
      files: [],
    });
    expect(await commit([], readGitPointer(worktree), 'demo task', sha)).toMatchObject({
      ok: false,
    });
  });

  itStub('keeps the commit when a later developer round changes nothing', async () => {
    let verifyRuns = 0;
    const green = deps().runVerify!;
    const out = await run({
      deps: {
        ...deps(),
        runVerify: async (o) => {
          if (verifyRuns++ > 0) return green(o);
          // A flaky failure: the fix round finds nothing to change.
          cfg.files = {};
          writeFileSync(join(stubDir, 'cfg.json'), JSON.stringify(cfg));
          return {
            ok: false,
            results: [],
            verifications: { build: 'passed', test: 'failed', lint: 'passed', format: 'passed' },
          };
        },
      },
    });
    expect(developers()).toHaveLength(2);
    expect(out).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
    expect(out.action === 'done' && out.developer?.commitSha).toBe(
      git(['rev-parse', 'HEAD'], worktree),
    );
  });

  it('refuses a path in blockedPaths, and leaves an unchanged one uncommitted', async () => {
    mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(repo, '.ai-sdlc', 'agent-role.yaml'),
      "spec:\n  constraints:\n    blockedPaths:\n      - 'secret/**'\n",
    );
    mkdirSync(join(worktree, 'secret'));
    writeFileSync(join(worktree, 'secret', 'ledger'), 'by the pipeline');
    const before = await blockedChanges(defaultRunner, {}, repo, worktree);
    writeFileSync(join(worktree, 'new.txt'), 'x');
    expect(
      await commit([], readGitPointer(worktree), 'demo task', undefined, before),
    ).toMatchObject({ ok: true, files: ['new.txt'] });

    writeFileSync(join(worktree, 'secret', 'ledger'), 'by the developer');
    expect(await commit([], readGitPointer(worktree), 'demo task', undefined, before)).toEqual({
      ok: false,
      reason: 'commit: path in blockedPaths: secret/ledger',
    });
  });

  it('takes a path inside, a deleted one included', () => {
    expect(outsidePaths(worktree, ['src/gone.ts', join(worktree, 'a'), '/etc/hosts'])).toEqual([
      '/etc/hosts',
    ]);
  });

  itStub('ends the run through next-step when the developer changed nothing', async () => {
    cfg.files = {};
    const out = await run();
    expect(out).toMatchObject({ action: 'stop', outcome: 'developer-failed' });
    expect(reason(out)).toContain('the change is empty');
    expect(h.runner.calls.some((c) => c.command === 'gh')).toBe(false);
  });
});

describe('model and billing', () => {
  itStub('stops when the session file of the developer names another model (AC-5)', async () => {
    cfg.developerModel = 'gpt-6-luna';
    expect(reason(await run())).toContain('names model gpt-6-luna, not gpt-6.2-sol');
    expect(git(['log', '-1', '--format=%s'], worktree)).toBe('init');
    expect(calls().some((c) => c.bin === 'claude' && c.args[0] === '-p')).toBe(false);
  });

  itStub('stops when the session file of a reviewer names another model (AC-5)', async () => {
    cfg.reviewerModel = 'gpt-6-luna';
    expect(reason(await run())).toContain('names model gpt-6-luna');
    expect(h.runner.calls.some((c) => c.args[1] === 'create')).toBe(false);
  });

  itStub('gives no child an API key variable (AC-6)', async () => {
    Object.assign(env, {
      OPENAI_API_KEY: 'x',
      CODEX_API_KEY: 'x',
      ANTHROPIC_API_KEY: 'x',
      ANTHROPIC_AUTH_TOKEN: 'x',
      CODEX_SPAWN_AGENT_BIN: '/bridge',
    });
    expect((await run()).action).toBe('done');
    expect(calls().length).toBeGreaterThan(5);
    for (const call of calls()) expect(call.keys).toEqual([]);
  });

  it('stops without a signed-in subscription (AC-6)', async () => {
    cfg.login = 'Logged in using an API key\n';
    expect(reason(await run())).toContain('no signed-in subscription');
    cfg.login = 'Not logged in\n';
    expect(reason(await run())).toContain('no signed-in subscription');
    expect(agents()).toEqual([]);
  });

  it('removes only API key variables', () => {
    const e = { OPENAI_API_KEY: '1', MY_api_key: '2', PATH: '/bin' };
    removeApiKeys(e);
    expect(e).toEqual({ PATH: '/bin' });
  });
});

describe('a Codex review counts for nothing (AC-7)', () => {
  const verdictRefs = () =>
    h.runner.calls.filter((c) => c.args.join(' ').includes('refs/ai-sdlc/verdicts'));

  itStub('records only the Claude Code reviewers when both approve', async () => {
    expect(await run()).toMatchObject({ outcome: 'approved' });
    expect(reviewers().length).toBeGreaterThan(0);
    expect(verdictRefs().length).toBeGreaterThan(0);
    const [record, leaves] = blobs;
    const names = (JSON.parse(record!) as { reviewers: Array<{ name: string }> }).reviewers;
    expect(names.map((r) => r.name).sort()).toEqual([...ROLES].sort());
    for (const text of [record!, leaves!]) {
      expect(text).not.toContain('codex');
    }
    for (const line of leaves!.trim().split('\n')) expect(line).toContain('claude');
  });

  itStub('writes no verdict record when Codex approves and Claude Code does not', async () => {
    cfg.reports = ROLES.map((r) => report(r, false));
    const out = await run();
    expect(reviewers().length).toBeGreaterThan(0);
    expect(out).toMatchObject({ action: 'done', outcome: 'needs-human-attention' });
    expect(verdictRefs()).toEqual([]);
  });

  itStub('writes no verdict record when only Codex reported', async () => {
    cfg.reports = [];
    const out = await run();
    expect(out).toMatchObject({ outcome: 'needs-human-attention' });
    expect(out.action === 'done' && out.reviews?.verdicts.every((v) => !v.approved)).toBe(true);
    expect(verdictRefs()).toEqual([]);
  });

  itStub('keeps the Codex output in the run folder only', async () => {
    await run();
    const stored = join(h.ctx.filesDir, 'codex-advisory-r1-code-reviewer.last.txt');
    expect(readFileSync(stored, 'utf-8')).toContain('codex says fine');
    expect(readFileSync(join(h.ctx.filesDir, 'aggregate.json'), 'utf-8')).not.toContain(
      'codex says fine',
    );
  });

  itStub('stops with the reason when Claude Code cannot run the review', async () => {
    cfg.claudeError = true;
    expect(reason(await run())).toContain('Claude Code did not run the review');
    expect(reviewers()).toEqual([]);
  });
});

describe('the role instructions of the target ref', () => {
  const read = () => {
    Object.assign(h.ctx, { workDir: repo, pluginScriptsDir: join(h.root, 'plugin', 'scripts') });
    const run = { ctx: h.ctx, git: defaultRunner, childEnv: process.env };
    return mainInstructionsOf(run, 'code-reviewer');
  };
  beforeEach(() => {
    mkdirSync(join(h.root, 'plugin', 'agents'), { recursive: true });
    writeFileSync(join(h.root, 'plugin', 'agents', 'code-reviewer.md'), 'from the plugin\n');
  });

  it('come from the target ref when it holds the role file', async () => {
    mkdirSync(join(repo, 'ai-sdlc-plugin', 'agents'), { recursive: true });
    writeFileSync(join(repo, 'ai-sdlc-plugin', 'agents', 'code-reviewer.md'), 'from main\n');
    git(['add', 'ai-sdlc-plugin']);
    git(['commit', '-m', 'role']);
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    expect(await read()).toBe('from main');
  });

  it('come from the installed plugin when the ref exists without the role file', async () => {
    expect(await read()).toBe('from the plugin');
  });

  it('are an error that names a target ref that does not exist', async () => {
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    await expect(read()).rejects.toThrow('origin/main does not exist');
  });
});

describe('the run state path', () => {
  it('differs between repositories with the same task id', () => {
    const of = (dir: string) => codexRunStatePath(env, 'AISDLC-900', dir);
    expect(of(repo)).not.toBe(of(stubDir));
    expect(of(repo)).toBe(of(join(repo, '.')));
    expect(of(join(h.root, 'gone'))).toContain('AISDLC-900-');
  });
});

describe('one codex exec', () => {
  it('switches off the user MCP servers for the developer only', () => {
    const home = join(h.root, 'mcp');
    mkdirSync(home);
    writeFileSync(
      join(home, 'config.toml'),
      '[mcp_servers.backlog]\ncommand = "x"\n[mcp_servers.backlog.env]\nA = "1"\n',
    );
    expect(userMcpServers(home)).toEqual(['backlog']);
    expect(userMcpServers(join(h.root, 'none'))).toEqual([]);
    const config = (text: string) => {
      writeFileSync(join(home, 'config.toml'), text);
      return () => userMcpServers(home);
    };
    expect(
      config('# mcp_servers\n[ mcp_servers.a ] # x\n[projects."/x/mcp_servers"]\n[[other]]\n')(),
    ).toEqual(['a']);
    for (const text of [
      '[mcp_servers."my server"]',
      '["mcp_servers".a]',
      "[mcp_servers.'a']",
      '["mcp\\u005fservers".a]',
      '[mcp_servers]',
      '[[mcp_servers.a]]',
      'mcp_servers = { a = { command = "x" } }',
      'mcp_servers.a.command = "x"',
    ]) {
      expect(config(text), text).toThrow('cannot switch off');
    }
    const base = { model: 'm', cwd: '/w', schemaFile: 's', outFile: 'o', mcpServers: ['backlog'] };
    expect(codexExecArgs({ ...base, role: 'developer' })).toContain(
      'mcp_servers.backlog.enabled=false',
    );
    expect(codexExecArgs({ ...base, role: 'code-reviewer' }).join(' ')).not.toContain('backlog');
  });

  it('reads no model from an unsafe thread id or a missing sessions folder', () => {
    expect(sessionModels(h.root, '../x')).toEqual([]);
    expect(sessionModels(join(h.root, 'none'), 'abc')).toEqual([]);
  });

  it('reports a binary that cannot start', async () => {
    const out = await runProcess('/nonexistent', [], { cwd: h.root, env: {}, timeoutMs: 1000 });
    expect(out.code === 0).toBe(false);
    expect(out.stderr).toContain('ENOENT');
  });
});

describe('MCP servers of the developer', () => {
  itStub('stops before the developer when a plugin server is enabled, and names it', async () => {
    cfg.mcp = [
      { name: 'off', enabled: false },
      { name: 'github', enabled: true },
      { name: 'cua_repl' },
    ];
    const out = reason(await run());
    expect(out).toContain('run outside its sandbox: github, cua_repl. ');
    expect(agents()).toEqual([]);
  });

  itStub.each([
    ['is not JSON', { mcp: 'Error: failed to load configuration' }],
    ['is not a list', { mcp: { servers: [] } }],
    ['comes with a failure', { mcpExit: 1 }],
  ])('stops before the developer when the server list %s', async (_name, over) => {
    Object.assign(cfg, over);
    expect(reason(await run())).toContain('cannot be read from `codex mcp list`');
    expect(agents()).toEqual([]);
  });

  itStub('leaves stdout out of the stop reason and redacts stderr', async () => {
    const inStdout = 'plain-value-of-a-server-env';
    const inStderr = `ghp_${'a1B2'.repeat(9)}`;
    Object.assign(cfg, {
      mcpExit: 1,
      mcp: `{"env": {"TOKEN": "${inStdout}"}}`,
      mcpStderr: `bad config near ${inStderr}\n`,
    });
    const out = reason(await run());
    expect(out).toContain('(1): bad config near ');
    expect(out).not.toContain(inStdout);
    expect(out).not.toContain(inStderr);
  });

  itStub('names only the exit code when stderr is empty', async () => {
    cfg.mcp = 'plain-value-of-a-server-env';
    expect(reason(await run())).toBe(
      'the MCP servers of the developer cannot be read from `codex mcp list` (0)',
    );
  });

  itStub('asks Codex for the list with the arguments of the developer', async () => {
    mkdirSync(env.CODEX_HOME!, { recursive: true });
    writeFileSync(join(env.CODEX_HOME!, 'config.toml'), '[mcp_servers.backlog]\n');
    cfg.mcp = [{ name: 'backlog', enabled: false }];
    expect((await run()).action).toBe('done');
    const list = calls().find((c) => c.args[0] === 'mcp')!;
    expect(list.cwd.endsWith('aisdlc-900')).toBe(true);
    const [developer] = developers();
    const overrides = (args: string[]) =>
      args.filter((_, i) => ['-c', '--disable'].includes(args[i - 1]!));
    expect(overrides(list.args)).toEqual(overrides(developer!.args));
    expect(list.args).toContain('mcp_servers.backlog.enabled=false');
  });

  it('switches off every server of the generated ai-sdlc plugin', () => {
    const json = (file: string) => JSON.parse(readFileSync(join(REPO, file), 'utf-8'));
    const market = json('.agents/plugins/marketplace.json').name as string;
    const servers = Object.keys(json('codex-plugin/.mcp.json').mcpServers);
    const base = { model: 'm', cwd: '/w', schemaFile: 's', outFile: 'o' };
    const args = codexExecArgs({ ...base, role: 'developer' });
    for (const name of servers) {
      expect(args).toContain(`plugins.ai-sdlc@${market}.mcp_servers.${name}.enabled=false`);
    }
  });
});

describe('the end of a run', () => {
  const hook = (body: string) =>
    executable(join(h.root, 'hooks', 'pre-commit'), `#!/bin/sh\n${body}\n`);

  itStub('gives the developer a second round when a hook refuses the commit', async () => {
    const marker = join(stubDir, 'refused');
    hook(`[ -f "${marker}" ] && exit 0\ntouch "${marker}"\necho "lint broke" >&2\nexit 1`);
    expect(await run()).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
    const [first, second] = developers();
    expect(developers()).toHaveLength(2);
    expect(first!.prompt).not.toContain('The commit was refused');
    expect(second!.prompt).toContain('## The commit was refused');
    expect(second!.prompt).toContain('lint broke');
    expect(git(['log', '-1', '--format=%s'], worktree)).toBe('feat(x): demo task (AISDLC-900)');
  });

  itStub('gives only one such round', async () => {
    hook('echo "lint broke" >&2\nexit 1');
    const out = await run();
    expect(out).toMatchObject({ action: 'stop', outcome: 'developer-failed' });
    expect(reason(out)).toContain('lint broke');
    expect(developers()).toHaveLength(2);
  });

  itStub('rolls the task status back at the instruction cap', async () => {
    const file = join(worktree, 'backlog', 'tasks', 'aisdlc-900 - demo-task.md');
    expect(readFileSync(file, 'utf-8')).toContain('status: In Progress');
    const out = await run({ maxInstructions: 1 });
    expect(reason(out)).toBe('the run did not end after 1 instructions');
    expect(readFileSync(file, 'utf-8')).toContain('status: To Do');
    expect(readState(h.ctx.statePath)!.phase).toBe('aborted');
  });

  itStub('records the run as failed when the rollback fails too', async () => {
    vi.mocked(rollbackStatus).mockRejectedValueOnce(new Error('disk full'));
    const out = await run({ maxInstructions: 1 });
    const both =
      'the run did not end after 1 instructions; the task status could not be rolled back: disk full';
    expect(reason(out)).toBe(both);
    expect(readState(h.ctx.statePath)).toMatchObject({
      phase: 'aborted',
      result: { reason: both },
    });
  });

  itStub('follows the workflow document of the base branch', async () => {
    baseWorkflow = renderYaml(buildExecuteGraph());
    expect(await run()).toMatchObject({ action: 'done', outcome: 'approved', prUrl: PR });
    expect(readState(h.ctx.statePath)!.workflow!.path).toBe(WORKFLOW_PATH);
  });

  itStub('stores no Codex review for a stage before the security stage', async () => {
    const base = deps();
    await run({
      // The developer and the first review stage.
      maxInstructions: 2,
      deps: {
        ...base,
        prepareReview: async (_c, _s, round) => {
          const review = reviewRound(round);
          review.staged = {
            stage: 'plan',
            seal: 's',
            plannerAttempt: 1,
            plannerPromptFile: review.spawned[0]!.promptFile,
            plannerModel: 'm',
            synthModel: 'm',
            security: review.spawned[2]!,
          };
          return { kind: 'spawn', review, classifierLine: '' };
        },
      },
    });
    expect(calls().some((c) => c.bin === 'claude' && c.args[0] === '-p')).toBe(true);
    expect(reviewers()).toEqual([]);
  });

  itStub('stops when a session file records no model', async () => {
    cfg.noModel = true;
    expect(reason(await run())).toContain('records no model; expected gpt-6.2-sol');
    expect(git(['log', '-1', '--format=%s'], worktree)).toBe('init');
  });
});

describe('the time limit of a child', () => {
  /** A child that starts a grandchild on its stdout, prints its pid and exits. */
  const parentOf = (detached: boolean): string[] => [
    '-e',
    `const c = require('node:child_process').spawn(process.execPath,
       ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit', detached: ${detached} });
     c.unref();
     process.stdout.write(String(c.pid));`,
  ];
  const start = async (args: string[]) => {
    const began = Date.now();
    const out = await runProcess(process.execPath, args, {
      cwd: h.root,
      env: {},
      timeoutMs: 1500,
      graceMs: 3000,
    });
    const pid = Number(out.stdout);
    // `kill(0)` and negative pids signal a whole process group, the test runner's included.
    if (!Number.isInteger(pid) || pid <= 0) {
      throw new Error(`the child printed no pid of a grandchild: ${JSON.stringify(out.stdout)}`);
    }
    return { out, ms: Date.now() - began, pid };
  };

  it('ends a grandchild that holds stdout', async () => {
    const { out, ms, pid } = await start(parentOf(false));
    expect(out.code).toBeNull();
    expect(out.stderr).toContain('killed after the time limit');
    expect(ms).toBeLessThan(1500 + 3000);
    await expect.poll(() => isRunning(pid)).toBe(false);
  });

  it('drops the pipes of a grandchild that left the process group', async () => {
    const { out, ms, pid } = await start(parentOf(true));
    try {
      expect(out.code).toBeNull();
      expect(ms).toBeGreaterThanOrEqual(1500 + 2900);
    } finally {
      process.kill(pid, 'SIGKILL');
    }
  });

  it('passes a signal on to the process group', async () => {
    const kill = process.kill.bind(process);
    // The signal to this process itself must not end the test worker.
    const spy = vi
      .spyOn(process, 'kill')
      .mockImplementation((pid, signal) => (pid === process.pid ? true : kill(pid, signal)));
    try {
      const done = runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
        cwd: h.root,
        env: {},
        timeoutMs: 30_000,
      });
      const listeners = process.listeners('SIGHUP');
      listeners.at(-1)!('SIGHUP');
      expect((await done).code).toBeNull();
      expect(spy).toHaveBeenCalledWith(process.pid, 'SIGHUP');
    } finally {
      spy.mockRestore();
    }
  });
});
