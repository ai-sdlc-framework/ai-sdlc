import { describe, expect, it } from 'vitest';
import { parseExecuteArg } from '../next-step/args.js';
import { TASK_ID_RE } from './board.js';
import {
  assertBacklogPrefix,
  formatWorkItemRef,
  fromBoardId,
  parseWorkItemRef,
  toBoardId,
  WORK_ITEM_ID_SOURCE,
  WORK_ITEM_SLUG_SOURCE,
  workItemSlug,
  type WorkItemRef,
} from './work-item-id.js';

const CASES: [string, WorkItemRef, string][] = [
  ['AISDLC-100.5', { source: 'backlog', key: 'AISDLC-100.5' }, 'AISDLC-100.5'],
  ['gh:123', { source: 'github', key: '123' }, 'GH-123'],
  ['jira:PROJ-123', { source: 'jira', key: 'PROJ-123' }, 'JIRA-PROJ-123'],
  ['linear:ENG-12', { source: 'linear', key: 'ENG-12' }, 'LINEAR-ENG-12'],
];

describe('work-item id parser', () => {
  it.each(CASES)('round-trips %s', (written, ref, boardId) => {
    expect(parseWorkItemRef(written)).toEqual({ ok: true, ref });
    expect(formatWorkItemRef(ref)).toBe(written);
    expect(toBoardId(ref)).toBe(boardId);
    expect(fromBoardId(boardId)).toEqual({ ok: true, ref });
    expect(TASK_ID_RE.test(boardId)).toBe(true);
    expect(workItemSlug(ref)).toBe(boardId.toLowerCase());
    const branch = `ai-sdlc/${workItemSlug(ref)}-some-slug`;
    expect(new RegExp(`^ai-sdlc/(${WORK_ITEM_SLUG_SOURCE})-`).exec(branch)?.[1]).toBe(
      workItemSlug(ref),
    );
    expect(new RegExp(WORK_ITEM_ID_SOURCE).exec(`see (${boardId}) now`)?.[0]).toBe(boardId);
  });

  it.each(['GH', 'JIRA', 'LINEAR', 'jira'])('refuses the reserved backlog prefix %s', (p) => {
    expect(() => assertBacklogPrefix(p)).toThrow(/reserved/);
    expect(parseWorkItemRef(`${p}-7`)).toMatchObject({ ok: false });
    expect(() => toBoardId({ source: 'backlog', key: `${p}-7` })).toThrow(/reserved/);
  });

  it('accepts other prefixes and an unset one', () => {
    expect(() => assertBacklogPrefix('AISDLC')).not.toThrow();
    expect(() => assertBacklogPrefix(null)).not.toThrow();
  });

  it('refuses an underscore key without altering it', () => {
    expect(parseWorkItemRef('jira:MY_PROJ-12')).toEqual({
      ok: false,
      reason: expect.stringContaining('underscore'),
    });
    expect(() => toBoardId({ source: 'jira', key: 'MY_PROJ-12' })).toThrow(/underscore/);
  });

  it.each(['jira:proj-1', 'gh:abc', 'trello:AB-1', 'gh-issue-12', 'nope'])('refuses %s', (w) => {
    expect(parseWorkItemRef(w)).toMatchObject({ ok: false });
  });

  it('refuses a non board id', () => {
    expect(fromBoardId('gh-issue-12')).toMatchObject({ ok: false });
    expect(fromBoardId('JIRA-12')).toMatchObject({ ok: false });
  });

  it('keeps execute from reading a tracker reference as a backlog task', () => {
    for (const arg of ['jira:PROJ-1', 'linear:ENG-12', 'GH-12']) {
      expect(parseExecuteArg(arg)).toMatchObject({ ok: false });
    }
    expect(parseExecuteArg('PROJ-123')).toMatchObject({ ok: true, form: 'backlog-task' });
  });
});
