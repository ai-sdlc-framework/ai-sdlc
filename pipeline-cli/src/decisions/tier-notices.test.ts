import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PR_LIFECYCLE_DEFAULTS } from '../hierarchy/pr-lifecycle-config.js';
import { readComponentLiveness, type WatchdogContext } from '../hierarchy/handoff-readers.js';
import { settleMessageRequests } from '../hierarchy/message-request.js';
import { formatOrientation, type OrientInput } from '../hierarchy/orient.js';
import { isPushed } from '../hierarchy/watchdog-notify.js';
import { createQueueSender, notifyTier, type ChainDeps } from './escalation-chain.js';
import {
  markTierNoticeQueued,
  queueUnreadTierNotices,
  readTierNotices,
  recordTierNotice,
  TIER_NOTICES_FILE,
  unreadTierNotices,
} from './tier-notices.js';

const AT = new Date('2026-12-25T04:48:00.000Z');
let board: string;

const session = (role: string, name: string, pid: number) => ({
  role,
  name,
  pid,
  project: 'ai-sdlc',
  tmuxSession: name,
  tmuxWindow: name,
  paneId: '%1',
  model: 'm',
  permissionMode: 'default',
  startedAt: '2026-12-22T00:00:00.000Z',
  status: 'running',
});
const roster = (...sessions: unknown[]) =>
  writeFileSync(
    path.join(board, 'hierarchy.json'),
    JSON.stringify({ schemaVersion: 'v1', sessions }),
  );

const chain = (over: Partial<ChainDeps> = {}): ChainDeps => ({
  boardDir: board,
  identity: { readSessions: () => [], parentPid: () => null, comm: () => '', startPid: 1 },
  sessions: () => [session('planner', 'ai-sdlc-planner', 10) as never],
  send: createQueueSender(board),
  emit: () => {},
  ...over,
});

beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'tier-notices-'));
  roster(session('planner', 'ai-sdlc-planner', 10));
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

describe('stored tier notices (AISDLC-1753)', () => {
  it('writes the notice before sending, and a failed send leaves it unread', () => {
    const seen: number[] = [];
    const result = notifyTier(
      chain({
        send: () => {
          seen.push(unreadTierNotices(board, 'design').length);
          throw new Error('no route');
        },
      }),
      'design',
      'DEC-0650',
    );
    expect(result).toMatchObject({ sent: false, reason: 'no route' });
    expect(seen).toEqual([1]);
    expect(unreadTierNotices(board, 'design')).toMatchObject([
      { decisionId: 'DEC-0650', tier: 'design', read: false },
    ]);
  });

  it('queues a message request for the roster name and does not queue it again', () => {
    expect(notifyTier(chain(), 'design', 'DEC-0650')).toEqual({
      sent: true,
      to: 'ai-sdlc-planner',
    });
    expect(settleMessageRequests(board)).toMatchObject([{ to: 'ai-sdlc-planner' }]);
    expect(queueUnreadTierNotices(board, AT)).toBe(0);
  });

  it('queues later a notice raised while no session of the tier was running', () => {
    notifyTier(chain({ sessions: () => [] }), 'design', 'DEC-0651');
    roster();
    expect(queueUnreadTierNotices(board, AT)).toBe(0);
    roster(session('planner', 'ai-sdlc-planner', 10));
    expect(queueUnreadTierNotices(board, AT)).toBe(1);
    expect(queueUnreadTierNotices(board, AT)).toBe(0);
    expect(settleMessageRequests(board)).toHaveLength(1);
  });

  it('keeps an unreadable roster for the next run and still sends on an unwritable board', () => {
    recordTierNotice(board, { decisionId: 'DEC-0652', tier: 'operational', text: 't' }, AT);
    writeFileSync(path.join(board, 'hierarchy.json'), '{ torn');
    expect(queueUnreadTierNotices(board, AT)).toBe(0);
    const file = path.join(board, 'plain-file');
    writeFileSync(file, '');
    expect(
      notifyTier(chain({ noticeBoard: file, send: () => {} }), 'design', 'DEC-0653').sent,
    ).toBe(true);
  });

  it('ignores torn and unknown lines and applies queued and read marks', () => {
    const id = recordTierNotice(board, { decisionId: 'DEC-0001', tier: 'design', text: 't' }, AT);
    markTierNoticeQueued(board, id, 'req');
    const file = path.join(board, TIER_NOTICES_FILE);
    writeFileSync(
      file,
      `${readFileSync(file, 'utf8')}{torn\n{"type":"read","id":"other"}\n{"type":"x"}\n`,
    );
    expect(readTierNotices(board)).toMatchObject([{ id, requestId: 'req', read: false }]);
    writeFileSync(file, `${readFileSync(file, 'utf8')}{"type":"read","id":"${id}"}\n`);
    expect(unreadTierNotices(board)).toEqual([]);
  });

  it('orient lists unread notices and never cuts them', () => {
    const input = {
      status: {
        rows: [],
        board: { queued: 0, inflight: 0, done: 0, failed: 0 },
        scheduler: { state: 'on', stalled: false },
        webhook: { state: 'up' },
      },
      prs: [],
      decisions: [],
      digestLine: null,
      briefs: [],
      notices: [
        { at: AT.toISOString(), text: 'Decision DEC-0650 (design) needs an answer.' },
        { at: AT.toISOString(), text: 'Decision DEC-0651 (design) needs an answer.' },
      ],
    } as unknown as OrientInput;
    const lines = formatOrientation(input, 10);
    expect(lines.filter((l) => l.startsWith('unread notice'))).toEqual([
      `unread notice since ${AT.toISOString()}: Decision DEC-0650 (design) needs an answer.`,
      `unread notice since ${AT.toISOString()}: Decision DEC-0651 (design) needs an answer.`,
    ]);
  });

  describe('watchdog: a dead planner pid in the roster', () => {
    const ctx = (alive: number[], env: Record<string, string> = {}): WatchdogContext => ({
      boardDir: board,
      now: AT,
      config: PR_LIFECYCLE_DEFAULTS,
      resources: () => ({}) as never,
      isAlive: (pid) => alive.includes(pid),
      env,
    });
    const gaps = (c: WatchdogContext) =>
      readComponentLiveness(c).filter((i) => i.id === 'planner-session');

    it('raises one item with unread notices, and it goes to the planner', () => {
      notifyTier(chain(), 'design', 'DEC-0650');
      notifyTier(chain(), 'design', 'DEC-0651');
      const items = gaps(ctx([]));
      expect(items).toHaveLength(1);
      expect(items[0]!.detail).toBe(
        'roster planner ai-sdlc-planner pid 10 is dead; no live session is registered as ai-sdlc-planner; 2 unread notice(s)',
      );
      expect(isPushed({ id: 'component-liveness', outcome: 'repair' }, items[0]!.id)).toBe(true);
    });

    it('names the other live session that holds the name', () => {
      const config = path.join(board, 'config');
      mkdirSync(path.join(config, 'sessions'), { recursive: true });
      writeFileSync(
        path.join(config, 'sessions', '20.json'),
        JSON.stringify({ pid: 20, name: 'ai-sdlc-planner' }),
      );
      expect(gaps(ctx([20], { CLAUDE_CONFIG_DIR: config }))[0]!.detail).toContain(
        'pid 10 is dead; session ai-sdlc-planner pid 20 holds the name; 0 unread',
      );
    });

    it('raises nothing for a live pid, or a dead one with nobody waiting', () => {
      expect(gaps(ctx([]))).toEqual([]);
      notifyTier(chain(), 'design', 'DEC-0650');
      expect(gaps(ctx([10]))).toEqual([]);
    });
  });
});
