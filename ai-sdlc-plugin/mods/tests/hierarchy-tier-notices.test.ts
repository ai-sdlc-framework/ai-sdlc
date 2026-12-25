import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readTierNotices,
  recordTierNotice,
  unreadTierNotices,
} from '../../../pipeline-cli/src/decisions/tier-notices.ts';
import { deliverMessageRequests, newDispatchState } from '../../hooks/hierarchy/dispatch.ts';
import { plannerPromptSubmit } from '../../hooks/hierarchy/planner.ts';
import { tierNotices } from '../../hooks/hierarchy/tier-notices.ts';

let board: string;
const run = async (a: { command: string; args: string[] }) => ({
  exitCode: 0,
  stdout: execFileSync(process.execPath, a.args, { encoding: 'utf8' }),
});
const $ = { process: { run: ([, ...args]: string[]) => run({ command: 'node', args }) } };
const state = () => ({
  enabled: true,
  boardDir: board,
  pendingRotate: false,
  lastReply: '',
  name: 'planner',
  inTurn: false,
});
const add = (decisionId: string, tier: 'design' | 'operational' = 'design') => {
  const text = `Decision ${decisionId} (${tier}) needs an answer.`;
  recordTierNotice(board, { decisionId, tier, text }, new Date('2026-12-25T04:48:00.000Z'));
  return text;
};

beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'mod-tier-notices-'));
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

describe('planner tier notices (AISDLC-1753)', () => {
  it("the planner's next turn shows an unread notice once and marks it read", async () => {
    const text = add('DEC-0650');
    add('DEC-0009', 'operational');
    const next = vi.fn(async (e: any) => e);
    const first = await plannerPromptSubmit(state(), $, { text: 'go', context: ['kept'] }, next);
    expect(first.context[0]).toBe('kept');
    expect(first.context[1]).toContain(text);
    expect(first.context[1]).not.toContain('DEC-0009');
    expect(unreadTierNotices(board, 'design')).toEqual([]);
    const second = await plannerPromptSubmit(state(), $, { text: 'again' }, next);
    expect(second.context).toBeUndefined();
  });

  it('keeps the notice unread when the prompt is dropped or the handoff turn runs', async () => {
    add('DEC-0650');
    await plannerPromptSubmit(state(), $, { text: 'go' }, async () => ({ drop: 'busy' }));
    const handoff = { ...state(), handoffTurnPending: true };
    const passed = await plannerPromptSubmit(handoff, $, { text: 'h' }, async (e: any) => e);
    expect(passed.context).toBeUndefined();
    expect(unreadTierNotices(board)).toHaveLength(1);
  });

  it('a prompt that carries the notice only marks it read', async () => {
    const text = add('DEC-0650');
    const passed = await plannerPromptSubmit(state(), $, { text }, async (e: any) => e);
    expect(passed.context).toBeUndefined();
    expect(readTierNotices(board)[0]!.read).toBe(true);
  });

  it('reads as no notices without process.run or with output it cannot parse', async () => {
    expect(await tierNotices(undefined, { boardDir: board }, '', 'design')).toEqual([]);
    expect(await tierNotices(run, { boardDir: 'relative' }, '', 'design')).toEqual([]);
    const bad = async () => ({ stdout: 'nope' });
    expect(await tierNotices(bad, { boardDir: board }, '', 'design')).toEqual([]);
  });

  it('the dispatch session submits its own notice instead of sending it to itself', async () => {
    const text = add('DEC-0009', 'operational');
    let refuse = true;
    const submit = vi.fn(async () => (refuse ? { drop: 'busy' } : undefined));
    const send = vi.fn();
    const p: any = { runProcess: run, submit, send };
    const s = { ...newDispatchState({ boardDir: board }), sessionName: 'dispatch' };
    const requests = [{ id: '1-a', to: 'dispatch', text }];
    await deliverMessageRequests(p, s, requests);
    expect(unreadTierNotices(board)).toHaveLength(1);
    refuse = false;
    await deliverMessageRequests(p, s, requests);
    expect(submit).toHaveBeenLastCalledWith({ text });
    expect(send).not.toHaveBeenCalled();
    expect(unreadTierNotices(board)).toEqual([]);
  });
});
