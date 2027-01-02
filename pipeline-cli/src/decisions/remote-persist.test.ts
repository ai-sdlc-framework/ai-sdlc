/**
 * AISDLC-546 — hermetic tests: a local bare repo is `origin`; `gh` is injected (no network).
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appendDecisionEvent,
  eventFileName,
  makeOperatorAnsweredEvent,
  readEventLogText,
  resolveEventLogPath,
  resolveEventsDir,
} from './event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import {
  assertDecisionIdFree,
  DECISIONS_SYNC_BRANCH,
  defaultRunner,
  nextDecisionIdDurable,
  persistDecisionLog,
  type GitRunner,
} from './remote-persist.js';
import { writeEscalationFile } from '../hierarchy/escalation-file.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

let root: string;
let origin: string;
let parent: string;
const ghCalls: string[][] = [];
let openPrUrl = '';
let savedTrust: Record<string, string | undefined>;
const restore = (k: string, v: string | undefined): void => {
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
};
const runner: GitRunner = (cmd, args, opts) => {
  if (cmd === 'gh') {
    ghCalls.push(args);
    if (args[1] === 'list' && args.some((a) => a.includes('isCrossRepository'))) {
      return { status: 0, stdout: '[]', stderr: '' };
    }
    return args[1] === 'list'
      ? { status: 0, stdout: openPrUrl, stderr: '' }
      : { status: 0, stdout: 'https://example.invalid/pull/1\n', stderr: '' };
  }
  return defaultRunner(cmd, args, opts);
};

/** Concatenated per-event files on the sync branch. */
function syncLedger(): string {
  const ref = `origin/${DECISIONS_SYNC_BRANCH}`;
  const names = git(parent, 'ls-tree', '-r', '--name-only', ref, '--', '.ai-sdlc/_decisions/events')
    .split('\n')
    .filter(Boolean);
  return names.map((n) => git(parent, 'show', `${ref}:${n}`)).join('\n');
}

/** `duplicate` writes the event file directly, past the write-time refusal (AISDLC-1167). */
function addDec(workDir: string, id: string, summary = `s ${id}`, duplicate = false): void {
  const ev = makeDecisionOpenedEvent({
    by: 'test-author',
    decisionId: id,
    source: 'ad-hoc',
    scope: 't',
    summary,
    reversible: true,
    options: [{ id: 'a', description: 'a' }],
  });
  if (!duplicate) {
    appendDecisionEvent(ev, { workDir });
    return;
  }
  const line = JSON.stringify(ev);
  writeFileSync(join(resolveEventsDir(workDir), eventFileName(ev, line)), line + '\n');
}

beforeEach(() => {
  ghCalls.length = 0;
  openPrUrl = '';
  delete process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST;
  savedTrust = {
    u: process.env.AI_SDLC_UNTRUSTED_RUN,
    g: process.env.GITHUB_ACTIONS,
    i: process.env.AI_SDLC_INTERNAL_RUN,
  };
  delete process.env.AI_SDLC_UNTRUSTED_RUN;
  delete process.env.GITHUB_ACTIONS;
  delete process.env.AI_SDLC_INTERNAL_RUN;
  root = mkdtempSync(join(tmpdir(), 'dec-persist-'));
  origin = join(root, 'origin.git');
  parent = join(root, 'parent');
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, parent);
  git(parent, 'config', 'user.email', 't@t.invalid');
  git(parent, 'config', 'user.name', 't');
  mkdirSync(join(parent, '.ai-sdlc', '_decisions'), { recursive: true });
  writeFileSync(join(parent, 'README.md'), 'x');
  git(parent, 'add', '.');
  git(parent, 'commit', '-m', 'init');
  git(parent, 'push', '-u', 'origin', 'HEAD:main');
});
afterEach(() => {
  restore('AI_SDLC_UNTRUSTED_RUN', savedTrust.u);
  restore('GITHUB_ACTIONS', savedTrust.g);
  restore('AI_SDLC_INTERNAL_RUN', savedTrust.i);
  removeFixtureDir(root);
});

describe('persistDecisionLog (AISDLC-546)', () => {
  it('refuses with a message naming the missing git identity and pushes nothing (AISDLC-928)', () => {
    addDec(parent, 'DEC-0001');
    git(parent, 'config', 'user.email', '');
    const warnings: string[] = [];
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
    const r = persistDecisionLog({ workDir: parent, runner, env, warn: (m) => warnings.push(m) });
    expect(r.persisted).toBe(false);
    expect(r.reason).toMatch(/user\.email/);
    expect(warnings.join('\n')).toMatch(/user\.email/);
    expect(git(origin, 'branch', '--list', 'ai-sdlc/decisions-sync')).toBe('');
  });

  it('authors the sync commit with the configured identity (AISDLC-928)', () => {
    addDec(parent, 'DEC-0001');
    expect(persistDecisionLog({ workDir: parent, runner }).persisted).toBe(true);
    expect(git(origin, 'log', '-1', '--format=%an <%ae>', 'ai-sdlc/decisions-sync')).toBe(
      't <t@t.invalid>',
    );
  });

  it('add -> parent hard reset -> decision survives on origin and number is not reused', () => {
    addDec(parent, 'DEC-0001');
    const r = persistDecisionLog({ workDir: parent, runner });
    expect(r.persisted).toBe(true);
    expect(r.prUrl).toBe('https://example.invalid/pull/1');
    // working tree / index untouched
    expect(git(parent, 'status', '--porcelain')).toContain('.ai-sdlc/');

    // Simulate check-orchestrator-state.sh: wipe the un-synced local append.
    removeFixtureDir(resolveEventsDir(parent));
    expect(syncLedger()).toContain('DEC-0001');

    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0002');
    expect(() => assertDecisionIdFree('DEC-0001', { workDir: parent, runner })).toThrow(
      /refusing to reuse/,
    );
    expect(() => assertDecisionIdFree('DEC-0002', { workDir: parent, runner })).not.toThrow();
  });

  it('accumulates across adds (union, no drops)', () => {
    addDec(parent, 'DEC-0001');
    persistDecisionLog({ workDir: parent, runner });
    addDec(parent, 'DEC-0002');
    persistDecisionLog({ workDir: parent, runner });
    const remote = syncLedger();
    expect(remote).toContain('DEC-0001');
    expect(remote).toContain('DEC-0002');
  });

  it('reuses the open sync PR instead of creating another', () => {
    openPrUrl = 'https://example.invalid/pull/77\n';
    addDec(parent, 'DEC-0001');
    const r = persistDecisionLog({ workDir: parent, runner });
    expect(r.prUrl).toBe('https://example.invalid/pull/77');
    expect(ghCalls.some((a) => a[0] === 'pr' && a[1] === 'create')).toBe(false);
  });

  it('opens the sync PR ready by default (no --draft), draft when syncPrDraft: true', () => {
    addDec(parent, 'DEC-0001');
    persistDecisionLog({ workDir: parent, runner });
    const create = ghCalls.find((a) => a[0] === 'pr' && a[1] === 'create')!;
    expect(create).not.toContain('--draft');

    ghCalls.length = 0;
    writeFileSync(join(parent, '.ai-sdlc', 'decisions-config.yaml'), 'syncPrDraft: true\n');
    addDec(parent, 'DEC-0002');
    persistDecisionLog({ workDir: parent, runner, now: () => new Date(Date.now() + 3_600_000) });
    expect(ghCalls.find((a) => a[0] === 'pr' && a[1] === 'create')).toContain('--draft');
  });

  it('refuses a second decision-opened for an id already on origin/main (AISDLC-1135)', () => {
    addDec(parent, 'DEC-0001');
    expect(persistDecisionLog({ workDir: parent, runner }).persisted).toBe(true);
    git(parent, 'push', 'origin', `origin/${DECISIONS_SYNC_BRANCH}:refs/heads/main`);
    git(origin, 'branch', '-D', DECISIONS_SYNC_BRANCH);
    addDec(parent, 'DEC-0001', 'fixture', true);
    addDec(parent, 'DEC-0002');
    const warnings: string[] = [];
    const r = persistDecisionLog({ workDir: parent, runner, warn: (m) => warnings.push(m) });
    expect(r.persisted).toBe(false);
    expect(r.reason).toMatch(/DEC-0001.*decision-opened__/);
    expect(warnings.join('\n')).toMatch(/DEC-0001/);
    expect(git(origin, 'branch', '--list', DECISIONS_SYNC_BRANCH)).toBe('');
    expect(readdirSync(join(parent, '.ai-sdlc', '_decisions', 'events')).length).toBe(3);
  });

  it('refuses two decision-opened events for one id in the local log (AISDLC-1135)', () => {
    addDec(parent, 'DEC-0001');
    addDec(parent, 'DEC-0001', 'other', true);
    const r = persistDecisionLog({ workDir: parent, runner, warn: () => {} });
    expect(r.persisted).toBe(false);
    expect(r.reason).toMatch(/DEC-0001/);
    expect(git(origin, 'branch', '--list', DECISIONS_SYNC_BRANCH)).toBe('');
  });

  it('still syncs a fresh id and an answer for an already-opened id (AISDLC-1135)', () => {
    addDec(parent, 'DEC-0001');
    expect(persistDecisionLog({ workDir: parent, runner }).persisted).toBe(true);
    git(parent, 'push', 'origin', `origin/${DECISIONS_SYNC_BRANCH}:refs/heads/main`);
    git(origin, 'branch', '-D', DECISIONS_SYNC_BRANCH);
    addDec(parent, 'DEC-0002');
    appendDecisionEvent(
      makeOperatorAnsweredEvent({ decisionId: 'DEC-0001', chosenOptionId: 'a', by: 'op@test' }),
      { workDir: parent },
    );
    expect(persistDecisionLog({ workDir: parent, runner }).persisted).toBe(true);
    const remote = syncLedger();
    expect(remote).toContain('DEC-0002');
    expect(remote).toContain('operator-answered');
  });

  it('answer-style append lands on the sync branch', () => {
    addDec(parent, 'DEC-0001');
    persistDecisionLog({ workDir: parent, runner });
    appendDecisionEvent(
      makeOperatorAnsweredEvent({ decisionId: 'DEC-0001', chosenOptionId: 'a', by: 'op@test' }),
      { workDir: parent },
    );
    expect(persistDecisionLog({ workDir: parent, runner }).persisted).toBe(true);
    const remote = syncLedger();
    expect(remote).toContain('operator-answered');
  });

  it('recovers after the sync PR merged and its branch was deleted on origin', () => {
    addDec(parent, 'DEC-0001');
    expect(persistDecisionLog({ workDir: parent, runner }).persisted).toBe(true);
    // Merge: fast-forward main to the sync branch, then delete the remote sync branch.
    git(parent, 'push', 'origin', `origin/${DECISIONS_SYNC_BRANCH}:refs/heads/main`);
    // Delete inside the bare repo so the parent's tracking ref is NOT pruned (stale).
    git(origin, 'update-ref', '-d', `refs/heads/${DECISIONS_SYNC_BRANCH}`);
    // Stale tracking ref still present locally (no --prune).
    expect(git(parent, 'rev-parse', '--verify', `origin/${DECISIONS_SYNC_BRANCH}`)).toBeTruthy();

    addDec(parent, 'DEC-0002');
    const r = persistDecisionLog({ workDir: parent, runner });
    expect(r.persisted).toBe(true);
    const remote = syncLedger();
    expect(remote).toContain('DEC-0001');
    expect(remote).toContain('DEC-0002');
  });

  it('numbering takes max of origin/main and local ledgers', () => {
    addDec(parent, 'DEC-0005');
    git(parent, 'add', '-f', '.ai-sdlc/_decisions/events');
    git(parent, 'commit', '-m', 'ledger');
    git(parent, 'push', 'origin', 'HEAD:main');
    removeFixtureDir(resolveEventsDir(parent));
    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0006');
  });

  it('degrades gracefully with no git repo, no remote, or when disabled', () => {
    const warns: string[] = [];
    const plain = mkdtempSync(join(tmpdir(), 'dec-plain-'));
    addDec(plain, 'DEC-0001');
    expect(persistDecisionLog({ workDir: plain, runner }).persisted).toBe(false);
    expect(nextDecisionIdDurable({ workDir: plain, runner })).toBe('DEC-0002');
    removeFixtureDir(plain);

    addDec(parent, 'DEC-0001');
    git(parent, 'remote', 'set-url', 'origin', join(root, 'missing.git'));
    const r = persistDecisionLog({ workDir: parent, runner, warn: (m) => warns.push(m) });
    expect(r.persisted).toBe(false);
    expect(warns.join('')).toMatch(/WARN/);
    expect(readEventLogText(parent)).toContain('DEC-0001');

    const r2 = persistDecisionLog({
      workDir: parent,
      runner,
      env: { ...process.env, AI_SDLC_DECISIONS_NO_REMOTE_PERSIST: '1' },
    });
    expect(r2).toEqual({ persisted: false, reason: 'disabled' });
  });

  it('untrusted run (process env) does not push; local append retained', () => {
    addDec(parent, 'DEC-0001');
    process.env.AI_SDLC_UNTRUSTED_RUN = '1';
    const warns: string[] = [];
    // a caller-supplied env must not be able to downgrade the signal
    const r = persistDecisionLog({
      workDir: parent,
      runner,
      env: { ...process.env, AI_SDLC_UNTRUSTED_RUN: '0' },
      warn: (m) => warns.push(m),
    });
    expect(r).toEqual({ persisted: false, reason: 'untrusted run' });
    expect(warns.join('')).toMatch(/untrusted/);
    expect(git(origin, 'branch', '--list', DECISIONS_SYNC_BRANCH)).toBe('');
    expect(readEventLogText(parent)).toContain('DEC-0001');
  });

  it('drops invalid ledger lines before the union merge', () => {
    addDec(parent, 'DEC-0001');
    appendFileSync(resolveEventLogPath(parent), 'not json\n{"type":"bogus"}\n');
    const warns: string[] = [];
    expect(
      persistDecisionLog({ workDir: parent, runner, warn: (m) => warns.push(m) }).persisted,
    ).toBe(true);
    const remote = syncLedger();
    expect(remote).toContain('DEC-0001');
    expect(remote).not.toContain('not json');
    expect(remote).not.toContain('bogus');
    expect(warns.filter((w) => /invalid ledger line/.test(w))).toHaveLength(2);
  });
  it('never replaces a record on main with a same-named file of different content', () => {
    addDec(parent, 'DEC-0001');
    const dir = resolveEventsDir(parent);
    const name = readdirSync(dir).filter((n) => n.endsWith('.json'))[0]!;
    const original = readFileSync(join(dir, name), 'utf8');
    git(parent, 'add', '-f', '.ai-sdlc/_decisions');
    git(parent, 'commit', '-m', 'record on main');
    git(parent, 'push', 'origin', 'HEAD:main');
    writeFileSync(join(dir, name), original.replace('s DEC-0001', 'forged'));
    const warns: string[] = [];
    const r = persistDecisionLog({ workDir: parent, runner, warn: (m) => warns.push(m) });
    expect(r).toMatchObject({ persisted: true, reason: 'already on main' });
    expect(git(parent, 'show', `origin/main:.ai-sdlc/_decisions/events/${name}`)).toBe(
      original.trim(),
    );
    expect(warns.some((w) => /name does not match its content/.test(w))).toBe(true);
  });

  it('drops an event file whose name hash is not its content hash', () => {
    addDec(parent, 'DEC-0001');
    const dir = resolveEventsDir(parent);
    const name = readdirSync(dir).filter((n) => n.endsWith('.json'))[0]!;
    renameSync(
      join(dir, name),
      join(dir, name.replace(/[0-9a-f]{12}\.json$/, '000000000000.json')),
    );
    const warns: string[] = [];
    const r = persistDecisionLog({ workDir: parent, runner, warn: (m) => warns.push(m) });
    expect(r).toMatchObject({ persisted: true, reason: 'already on main' });
    expect(warns.some((w) => /name does not match its content/.test(w))).toBe(true);
  });
  it('drops an event whose ts would pin it after every later answer', () => {
    const dir = resolveEventsDir(parent);
    mkdirSync(dir, { recursive: true });
    const e = makeDecisionOpenedEvent({
      by: 'test-author',
      decisionId: 'DEC-0001',
      source: 'ad-hoc',
      scope: 't',
      summary: 's',
      reversible: true,
      options: [{ id: 'a', description: 'a' }],
    });
    e.ts = '9999-12-31T00:00:00.000Z';
    const line = JSON.stringify(e);
    writeFileSync(join(dir, eventFileName(e, line)), line + '\n');
    const warns: string[] = [];
    const r = persistDecisionLog({ workDir: parent, runner, warn: (m) => warns.push(m) });
    expect(r).toMatchObject({ persisted: true, reason: 'already on main' });
    expect(warns.some((w) => /name does not match its content/.test(w))).toBe(true);
  });
});

describe('sync pull request spacing and ceiling (AISDLC-1344)', () => {
  const creates = (): number => ghCalls.filter((a) => a[1] === 'create').length;
  const at =
    (min: number): (() => Date) =>
    () =>
      new Date(Date.UTC(2026, 0, 1, 0, min, 0));
  const escalations = (): string[] => {
    try {
      return readdirSync(join(parent, '.ai-sdlc', 'dispatch', 'escalations')).filter((n) =>
        n.endsWith('.json'),
      );
    } catch {
      return [];
    }
  };

  it('a second persist inside the interval pushes the branch and opens no pull request; the next one after it carries the gap events', () => {
    addDec(parent, 'DEC-0001');
    expect(persistDecisionLog({ workDir: parent, runner, now: at(0) }).prUrl).toBeDefined();
    addDec(parent, 'DEC-0002');
    const second = persistDecisionLog({ workDir: parent, runner, now: at(5) });
    expect(second.persisted).toBe(true);
    expect(second.prUrl).toBeUndefined();
    expect(creates()).toBe(1);
    expect(syncLedger()).toContain('DEC-0002');
    addDec(parent, 'DEC-0003');
    const third = persistDecisionLog({ workDir: parent, runner, now: at(20) });
    expect(third.prUrl).toBeDefined();
    expect(creates()).toBe(2);
    const ledger = syncLedger();
    expect(ledger).toContain('DEC-0002');
    expect(ledger).toContain('DEC-0003');
  });

  it('at the daily ceiling opens no pull request and writes one escalation file for the day', () => {
    writeFileSync(
      join(parent, '.ai-sdlc', 'decisions-config.yaml'),
      'syncPrMinIntervalMinutes: 1\nsyncPrMaxPerDay: 2\n',
    );
    for (const [i, id] of ['DEC-0001', 'DEC-0002', 'DEC-0003', 'DEC-0004', 'DEC-0005'].entries()) {
      addDec(parent, id);
      persistDecisionLog({ workDir: parent, runner, now: at(i * 2) });
    }
    expect(creates()).toBe(2);
    expect(escalations()).toHaveLength(1);
  });

  const boardDir = (): string => join(parent, '.ai-sdlc', 'dispatch');
  const marker = (file: string): string =>
    join(boardDir(), 'escalations', file.replace(/\.json$/, '.answered'));
  /** Reach a ceiling of one pull request on day one, leaving its escalation file. */
  function hitCeiling(): string {
    writeFileSync(
      join(parent, '.ai-sdlc', 'decisions-config.yaml'),
      'syncPrMinIntervalMinutes: 1\nsyncPrMaxPerDay: 1\n',
    );
    addDec(parent, 'DEC-0001');
    persistDecisionLog({ workDir: parent, runner, now: at(0) });
    addDec(parent, 'DEC-0002');
    persistDecisionLog({ workDir: parent, runner, now: at(2) });
    expect(escalations()).toHaveLength(1);
    return escalations()[0]!;
  }

  it('a run that opens a pull request after the reset marks the ceiling escalation answered with its number (AISDLC-1893)', () => {
    const file = hitCeiling();
    addDec(parent, 'DEC-0003');
    const next = persistDecisionLog({ workDir: parent, runner, now: at(24 * 60) });
    expect(next.prUrl).toBeDefined();
    expect(readFileSync(marker(file), 'utf8')).toContain('pull request #1 ');
  });

  it('a run from another worktree closes the escalation on the main checkout board (AISDLC-1893)', () => {
    const file = hitCeiling();
    const wt = join(root, 'wt');
    git(parent, 'worktree', 'add', '--detach', wt);
    addDec(wt, 'DEC-0003');
    expect(persistDecisionLog({ workDir: wt, runner, now: at(24 * 60) }).prUrl).toBeDefined();
    expect(existsSync(marker(file))).toBe(true);
  });

  it('a run still stopped by the ceiling leaves the escalation open (AISDLC-1893)', () => {
    const file = hitCeiling();
    addDec(parent, 'DEC-0003');
    expect(persistDecisionLog({ workDir: parent, runner, now: at(10) }).prUrl).toBeUndefined();
    expect(existsSync(marker(file))).toBe(false);
  });

  it('a decisions-sync escalation with another cause stays open (AISDLC-1893)', () => {
    const { file } = writeEscalationFile({
      boardDir: boardDir(),
      taskId: 'decisions-sync',
      message: 'decisions sync push was rejected',
      now: at(0)(),
      run: () => ({ status: 0, stdout: '', stderr: '' }),
    });
    addDec(parent, 'DEC-0001');
    expect(persistDecisionLog({ workDir: parent, runner, now: at(1) }).prUrl).toBeDefined();
    expect(existsSync(marker(basename(file)))).toBe(false);
  });

  it('reads the interval from the decisions config instead of the default', () => {
    writeFileSync(
      join(parent, '.ai-sdlc', 'decisions-config.yaml'),
      'syncPrMinIntervalMinutes: 2\n',
    );
    addDec(parent, 'DEC-0001');
    persistDecisionLog({ workDir: parent, runner, now: at(0) });
    addDec(parent, 'DEC-0002');
    // 5 minutes is inside the 15 minute default but past the configured 2.
    expect(persistDecisionLog({ workDir: parent, runner, now: at(5) }).prUrl).toBeDefined();
    expect(creates()).toBe(2);
  });
});
