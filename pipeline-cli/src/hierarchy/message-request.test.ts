import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  MESSAGE_REQUEST_DIR,
  settleMessageRequests,
  writeMessageRequest,
} from './message-request.js';

let board: string;
const now = new Date('2026-11-30T09:00:00Z');

function roster(names: string[]): void {
  writeFileSync(
    path.join(board, 'hierarchy.json'),
    JSON.stringify({
      schemaVersion: 'v1',
      sessions: names.map((name) => ({
        role: 'executor',
        name,
        tmuxSession: name,
        tmuxWindow: name,
        model: 'sonnet',
        permissionMode: 'default',
        startedAt: '2026-11-01T00:00:00Z',
        status: 'running',
        paneId: '',
        pid: 1,
        project: 'p',
      })),
    }),
  );
}

beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'message-request-'));
  roster(['executor-alpha']);
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

describe('message requests (AISDLC-1446)', () => {
  it('queues a message for a roster session and reports it until it is marked delivered', () => {
    const id = writeMessageRequest(board, 'executor-alpha', 'hello', now);
    expect(id).toMatch(new RegExp(`^${now.getTime()}-[a-z0-9]+$`));
    expect(settleMessageRequests(board)).toEqual([
      { id, to: 'executor-alpha', text: 'hello', at: now.toISOString() },
    ]);
    writeFileSync(path.join(board, MESSAGE_REQUEST_DIR, `${id}.delivered`), '');
    expect(settleMessageRequests(board)).toEqual([]);
    expect(readdirSync(path.join(board, MESSAGE_REQUEST_DIR))).toEqual([]);
  });

  it('replaces {id} in the text with the request id (AISDLC-1525)', () => {
    const id = writeMessageRequest(board, 'executor-alpha', 'tag {id} end', now);
    expect(settleMessageRequests(board)[0]!.text).toBe(`tag ${id} end`);
  });

  it('refuses a session outside the roster, an unsafe name and a newline', () => {
    expect(() => writeMessageRequest(board, 'executor-beta', 'x', now)).toThrow(
      /refusing to send to 'executor-beta'/,
    );
    expect(() => writeMessageRequest(board, '../x', 'x', now)).toThrow(/not a valid session name/);
    expect(() => writeMessageRequest(board, 'executor-alpha', 'a\nb', now)).toThrow(/newline/);
    expect(existsSync(path.join(board, MESSAGE_REQUEST_DIR))).toBe(false);
  });

  it('returns nothing without a queue and skips unreadable or malformed requests', () => {
    expect(settleMessageRequests(board)).toEqual([]);
    const dir = path.join(board, MESSAGE_REQUEST_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, '1-a.json'), '{');
    writeFileSync(
      path.join(dir, '2-b.json'),
      JSON.stringify({ id: 'other', to: 'x', text: 'y', at: 'z' }),
    );
    writeFileSync(
      path.join(dir, '3-c.json'),
      JSON.stringify({ id: '3-c', to: '../x', text: 'y', at: 'z' }),
    );
    expect(settleMessageRequests(board)).toEqual([]);
  });

  it('removes a delivered marker whose request is gone (AISDLC-1969)', () => {
    const dir = path.join(board, MESSAGE_REQUEST_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, '1-a.delivered'), '');
    expect(settleMessageRequests(board)).toEqual([]);
    expect(existsSync(path.join(dir, '1-a.delivered'))).toBe(false);
  });
});
