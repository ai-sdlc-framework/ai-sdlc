import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { commentLandedIssues } from './landed-issue-comments.js';
import { readLanding, reconcile, type ReconcilePr } from './reconcile.js';
import type { CommandRunner } from './types.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(os.tmpdir(), 'landed-issues-'));
});
afterEach(() => removeFixtureDir(board));

const BODY = 'shipped X\n\n## Changed files\n- a.ts\n\nReferences AISDLC-7\nRefs #2754\nRefs #12\n';

function fakeGh(body: string | null) {
  const comments: Array<{ issue: string; body: string }> = [];
  const run: CommandRunner = (_file, args) => {
    if (args[0] === 'pr' && args[1] === 'view') {
      return body === null
        ? { status: 1, stdout: '', stderr: 'boom' }
        : { status: 0, stdout: body, stderr: '' };
    }
    if (args[0] === 'issue' && args[1] === 'comment') {
      comments.push({ issue: args[2]!, body: args[4]! });
      return { status: args[2] === '13' ? 1 : 0, stdout: '', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: 'unexpected' };
  };
  return { run, comments };
}

const landed = (over: Partial<ReconcilePr> = {}): ReconcilePr => ({
  prNumber: 3200,
  taskId: 'AISDLC-7',
  title: 'feat: x (AISDLC-7)',
  headBranch: 'ai-sdlc/aisdlc-7-x',
  headSha: 'abc123',
  draft: false,
  merged: true,
  mergeSha: 'f00dfeed',
  mergeStateStatus: 'CLEAN',
  checks: [],
  ...over,
});

describe('commentLandedIssues (AISDLC-1397)', () => {
  it('comments once per Refs line with the PR number and merge sha, never closing', () => {
    const gh = fakeGh(BODY);
    expect(commentLandedIssues(gh.run, '/', 3200, 'f00dfeed', 'AISDLC-7')).toEqual([2754, 12]);
    expect(gh.comments.map((c) => c.issue)).toEqual(['2754', '12']);
    expect(gh.comments[0]!.body).toContain('#3200');
    expect(gh.comments[0]!.body).toContain('f00dfeed');
    expect(gh.comments[0]!.body).toContain('AISDLC-7');
    expect(gh.comments[0]!.body).toContain('does not close');
  });

  it('posts nothing when the PR body cannot be read', () => {
    const gh = fakeGh(null);
    expect(commentLandedIssues(gh.run, '/', 3200, undefined, undefined)).toBeUndefined();
    expect(gh.comments).toEqual([]);
  });

  it('leaves a failed comment out of the result', () => {
    const gh = fakeGh('Refs #13\nRefs #14\n');
    expect(commentLandedIssues(gh.run, '/', 1, undefined, undefined)).toEqual([14]);
  });
});

describe('reconcile comments on referenced issues when a task PR lands (AISDLC-1397)', () => {
  it('posts exactly one comment per referenced issue, and a second landing pass posts none', () => {
    const gh = fakeGh(BODY);
    const opts = {
      boardDir: board,
      execute: () => ({ ran: true }),
      now: () => new Date('2026-11-28T00:00:00.000Z'),
      commentLandedIssues: (pr: number, sha: string | undefined, taskId: string | undefined) =>
        commentLandedIssues(gh.run, '/', pr, sha, taskId),
    };
    reconcile([landed()], opts);
    expect(gh.comments.map((c) => c.issue)).toEqual(['2754', '12']);
    expect(gh.comments[0]!.body).toContain('f00dfeed');
    expect(readLanding(board, 3200)?.issueComments).toEqual([2754, 12]);

    reconcile([landed()], opts);
    reconcile([landed({ headSha: 'moved' })], opts);
    expect(gh.comments).toHaveLength(2);
  });

  it('keeps the recorded comments across differing landing passes', () => {
    const gh = fakeGh('Refs #2754\n');
    const opts = {
      boardDir: board,
      execute: () => ({ ran: true }),
      commentLandedIssues: (pr: number, sha: string | undefined, taskId: string | undefined) =>
        commentLandedIssues(gh.run, '/', pr, sha, taskId),
    };
    reconcile([landed({ headSha: 'a' })], opts);
    reconcile([landed({ headSha: 'b' })], opts);
    expect(readLanding(board, 3200)?.issueComments).toEqual([2754]);
    reconcile([landed({ headSha: 'a' })], opts);
    expect(gh.comments).toHaveLength(1);
  });

  it('does not comment for an open PR or a docs PR', () => {
    let calls = 0;
    const opts = {
      boardDir: board,
      execute: () => ({ ran: true }),
      commentLandedIssues: () => {
        calls += 1;
        return [];
      },
    };
    reconcile([landed({ merged: false })], opts);
    reconcile(
      [landed({ prNumber: 3201, taskId: '', title: 'chore(docs): x', headBranch: 'docs/x' })],
      opts,
    );
    expect(calls).toBe(0);
  });

  it('a throwing commenter never stops the pass', () => {
    const report = reconcile([landed()], {
      boardDir: board,
      execute: () => ({ ran: true }),
      commentLandedIssues: () => {
        throw new Error('gh down');
      },
    });
    expect(report.records[0]?.landed).toBeDefined();
    expect(readLanding(board, 3200)?.issueComments).toBeUndefined();
  });
});
