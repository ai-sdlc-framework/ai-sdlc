/** The one status comment of a fork PR (AISDLC-1759). */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { _ucvgSeams, runUcvgCli } from '../cli/ucvg.js';
import type { CommandRunner } from '../hierarchy/types.js';
import {
  PR_READY_NOTE,
  SENTENCES,
  blockingFindings,
  findStatusComments,
  plainText,
  renderStatusComment,
  stateOfRun,
  upsertStatusComment,
  type ForkState,
} from './fork-status.js';

const HEAD = 'a'.repeat(40);

/** A PR's comment list behind the `gh api` calls the module makes. */
function fakeGh(
  comments: { id: number; body: string; login: string; association: string }[] = [],
): { run: CommandRunner; comments: typeof comments } {
  let next = 100;
  const run: CommandRunner = (_cmd, args) => {
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    const body = args.find((a) => a.startsWith('body='))?.slice(5) ?? '';
    const id = Number(/issues\/comments\/(\d+)/.exec(args.join(' '))?.[1]);
    if (args.includes('--paginate')) return ok(comments.map((c) => JSON.stringify(c)).join('\n'));
    if (args.includes('DELETE'))
      comments.splice(
        comments.findIndex((c) => c.id === id),
        1,
      );
    else if (args.includes('PATCH')) comments.find((c) => c.id === id)!.body = body;
    else comments.push({ id: next++, body, login: 'github-actions[bot]', association: 'NONE' });
    return ok();
  };
  return { run, comments };
}

afterEach(() => vi.restoreAllMocks());

const cases: [ForkState, 'ours' | 'yours' | 'nobody'][] = [
  ['checks-running', 'ours'],
  ['review-running', 'ours'],
  ['limit-reached', 'ours'],
  ['findings', 'yours'],
  ['protected-path', 'ours'],
  ['blocked-on-us', 'ours'],
  ['waiting-approval', 'ours'],
  ['approved', 'ours'],
  ['changes-requested', 'yours'],
  ['checks-failed', 'yours'],
  ['conflict', 'yours'],
  ['merged', 'nobody'],
];

describe('the sentence per state', () => {
  it.each(cases)('%s is one sentence that names who acts next', (state, who) => {
    const sentence = SENTENCES[state];
    expect(sentence.match(/[.!?](\s|$)/g)).toHaveLength(1);
    expect(sentence).toContain(
      who === 'nobody' ? 'nobody needs to do anything' : `the next step is ${who}`,
    );
    expect(renderStatusComment({ state, headSha: HEAD }).split('\n')[1]).toBe(sentence);
  });

  it('explains a red rollup check only while there is no verdict', () => {
    for (const [state] of cases) {
      const body = renderStatusComment({ state, headSha: HEAD });
      expect(body.includes(PR_READY_NOTE)).toBe(
        ['checks-running', 'review-running', 'limit-reached'].includes(state),
      );
    }
  });
});

describe('text from the PR or a reviewer', () => {
  it('is inserted as plain text: no active mention, link or markup', () => {
    const hostile = '`@everyone` see [x](http://evil.example)\n\n<!-- hi --> ``` @org/team\u202e';
    const body = renderStatusComment({
      state: 'findings',
      headSha: HEAD,
      items: [{ path: 'a`@b.ts', message: hostile }],
    });
    const item = body.split('\n').find((l) => l.startsWith('- '))!;
    // Everything sits inside exactly two code spans, on one line.
    expect(item).toMatch(/^- `[^`]*` `[^`]*`$/);
    expect(item).not.toContain('\u202e');
    expect(item.replace(/`[^`]*`/g, '')).toBe('-  ');
  });

  it('is bounded', () => {
    expect(plainText('x'.repeat(2000))).toHaveLength(502);
    expect(plainText('  ')).toBe('`(empty)`');
    const items = Array.from({ length: 25 }, (_, i) => ({ path: `f${i}.ts` }));
    expect(renderStatusComment({ state: 'protected-path', headSha: 'x', items })).toContain(
      '- and 5 more',
    );
  });
});

describe('one comment per PR', () => {
  it('creates once, then updates in place, and removes a second copy', () => {
    const gh = fakeGh([
      {
        id: 1,
        body: '<!-- ai-sdlc:fork-pr-status state=merged head=abc1234 -->\nspoof',
        login: 'mallory',
        association: 'NONE',
      },
    ]);
    const target = { run: gh.run, repo: 'o/r', pr: 7 };
    const put = (state: ForkState) => upsertStatusComment(target, { state, headSha: HEAD });
    expect(put('checks-running')).toBe('created');
    expect(put('review-running')).toBe('updated');
    expect(put('review-running')).toBe('unchanged');
    expect(findStatusComments(target).map((c) => c.state)).toEqual(['review-running']);
    gh.comments.push({ ...gh.comments[1]!, id: 200 });
    expect(put('merged')).toBe('updated');
    expect(findStatusComments(target)).toHaveLength(1);
    // The contributor's copy of the marker is left alone.
    expect(gh.comments).toHaveLength(2);
  });

  it('knows a maintainer comment and a listed account as its own', () => {
    const body = renderStatusComment({ state: 'approved', headSha: HEAD });
    const gh = fakeGh([
      { id: 1, body, login: 'a', association: 'MEMBER' },
      { id: 2, body, login: 'Listed', association: 'CONTRIBUTOR' },
    ]);
    const found = findStatusComments({ run: gh.run, repo: 'o/r', pr: 7, mergeAuthors: ['listed'] });
    expect(found.map((c) => c.id)).toEqual([1, 2]);
  });

  it('throws when GitHub cannot be read or written', () => {
    const offline: CommandRunner = () => ({ status: 1, stdout: '', stderr: 'offline' });
    expect(() => findStatusComments({ run: offline, repo: 'o/r', pr: 7 })).toThrow('read');
    expect(() =>
      upsertStatusComment(
        { run: offline, repo: 'o/r', pr: 7 },
        { state: 'merged', headSha: HEAD },
        [],
      ),
    ).toThrow('offline');
  });
});

describe('the state of an ended run', () => {
  const report = {
    consensus: { approved: false },
    reviewers: {
      code: { findings: [{ severity: 'major', message: 'bug', path: 'a.ts' }] },
      test: { findings: [{ severity: 'minor', message: 'nit' }] },
      security: { findings: [{ severity: 'major', message: 'reviewer not available: x' }] },
    },
  };
  const run = { classifyResult: 'success', budgetAllowed: 'true', degraded: 'false' };

  it('lists only the findings that need a change', () => {
    expect(stateOfRun({ ...run, signResult: 'failure', report })).toEqual({
      state: 'findings',
      items: [{ path: 'a.ts', message: 'bug' }],
    });
    expect(blockingFindings({ consensus: { approved: true } })).toEqual([]);
    expect(blockingFindings(undefined)).toEqual([]);
  });

  it('tells the contributor about failing tests, unless the sandbox gave no result', () => {
    const failed = (differentialTest: object) =>
      stateOfRun({
        ...run,
        signResult: 'failure',
        report: { consensus: { approved: false }, differentialTest, reviewers: {} },
      });
    expect(failed({ upstreamSuitePassed: false, newTestsPassed: false })).toEqual({
      state: 'findings',
      items: [
        { message: 'The existing tests fail with this change.' },
        { message: 'The tests added by this pull request fail.' },
      ],
    });
    expect(
      failed({ upstreamSuitePassed: false, newTestsPassed: false, sandboxError: true }),
    ).toEqual({ state: 'blocked-on-us' });
  });

  it('tells the contributor why the sandbox stopped, as inert text', () => {
    const message = 'Sandbox stopped after 1210s: wall-clock limit of 1200 seconds reached.';
    const stopped = (sandboxStop: object) =>
      stateOfRun({
        ...run,
        signResult: 'failure',
        report: {
          consensus: { approved: false },
          differentialTest: { sandboxError: true },
          sandboxStop,
          reviewers: report.reviewers,
        },
      });
    const outcome = stopped({ outcome: 'resource-breach', message });
    expect(outcome).toEqual({ state: 'blocked-on-us', items: [{ message }] });
    const body = renderStatusComment({ ...outcome, headSha: HEAD });
    expect(body).toContain(SENTENCES['blocked-on-us']);
    expect(body).toContain(`- \`${message}\``);
    expect(stopped({ message: 7 })).toEqual({ state: 'findings', items: expect.any(Array) });
  });

  it('lists the minor findings of a reviewer that refused when nothing else did', () => {
    const items = blockingFindings({
      consensus: { approved: false },
      differentialTest: { upstreamSuitePassed: true, newTestsPassed: true },
      reviewers: {
        code: { approved: false, findings: [{ severity: 'minor', message: 'rename this' }] },
        test: { approved: true, findings: [{ severity: 'minor', message: 'nit' }] },
      },
    });
    expect(items).toEqual([{ path: undefined, message: 'rename this' }]);
  });

  it.each([
    [{ ...run, classifyResult: 'failure', signResult: 'skipped' }, 'blocked-on-us'],
    [{ ...run, budgetAllowed: 'false', signResult: 'skipped' }, 'limit-reached'],
    [{ ...run, degraded: 'true', signResult: 'skipped' }, 'blocked-on-us'],
    [{ ...run, signResult: 'success' }, 'waiting-approval'],
    [{ ...run, signResult: 'failure' }, 'blocked-on-us'],
  ])('%o is %s', (outcome, state) => {
    expect(stateOfRun(outcome).state).toBe(state);
  });
});

describe('cli-ucvg status-comment', () => {
  const real = _ucvgSeams.commandRunner;
  afterEach(() => {
    _ucvgSeams.commandRunner = real;
    vi.unstubAllEnvs();
  });
  const base = ['status-comment', '--pr-number', '7', '--head-sha', HEAD, '--repo', 'o/r'];

  it('writes the given state, the protected files and the run outcome into one comment', async () => {
    const gh = fakeGh();
    _ucvgSeams.commandRunner = () => gh.run;
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'status-comment-'));
    try {
      await runUcvgCli([...base, '--state', 'checks-running']);
      expect(gh.comments[0]!.body).toContain(SENTENCES['checks-running']);

      const gateFile = path.join(dir, 'gate.json');
      writeFileSync(
        gateFile,
        JSON.stringify({
          offendingPaths: ['package.json'],
          heuristicFindings: [{ path: 'a.yml', detail: 'new action' }],
        }),
      );
      await runUcvgCli([...base, '--state', 'protected-path', '--gate-file', gateFile]);
      expect(gh.comments[0]!.body).toContain('- `package.json`');
      expect(gh.comments[0]!.body).toContain('- `a.yml` `new action`');

      vi.stubEnv('CLASSIFY_RESULT', 'success');
      vi.stubEnv('BUDGET_ALLOWED', 'true');
      vi.stubEnv('DEGRADED', 'false');
      vi.stubEnv('SIGN_RESULT', 'success');
      await runUcvgCli([...base, '--from-run', '--report-path', path.join(dir, 'absent.json')]);
      expect(gh.comments).toHaveLength(1);
      expect(gh.comments[0]!.body).toContain(SENTENCES['waiting-approval']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    [['status-comment']],
    [['status-comment', '--pr-number', '7']],
    [['status-comment', '--pr-number', '7', '--head-sha', HEAD]],
    [[...base, '--state', 'nonsense']],
  ])('refuses %j', async (argv) => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    await expect(runUcvgCli(argv)).rejects.toThrow('exit');
  });
});
