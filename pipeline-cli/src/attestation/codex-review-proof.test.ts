/** The nine checks of a Codex review (AISDLC-1921), on made-up session files. */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { codexRunStatePath } from '../codex/driver.js';
import { codexExecArgs } from '../codex/exec.js';
import {
  CODEX_CHECK_NAMES,
  checkCodexReview,
  codexProofDirs,
  instructionsHash,
  isInside,
  roleInstructions,
  sandboxWritableRoots,
  type CodexProofCheckName,
  type CodexReviewExpectation,
  type CodexStartRecord,
} from './codex-review-proof.js';
import { nonceMarkerLiteral } from './harness-transcript.js';

const ID = '01a2ca2c-e01f-7730-9e43-28e38815aa17';
const NONCE = 'f'.repeat(64);
const COMMIT = 'a'.repeat(40);
const ROLE = 'code-reviewer';
const INSTRUCTIONS = 'You review code. Answer with a verdict.';
const START = Date.parse('2026-12-30T12:00:00.000Z');
const at = (seconds: number): string => new Date(START + seconds * 1000).toISOString();

type Line = { type: string; payload: Record<string, unknown> };

interface World {
  record: CodexStartRecord & Record<string, unknown>;
  marker: Record<string, unknown> | null;
  lines: Line[];
  raw?: string;
  writtenAt: number;
  writableRoots: string[];
}

let root: string;
let codexHome: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codex-proof-'));
  codexHome = join(root, 'codex-home');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const prompt = (): string =>
  [INSTRUCTIONS, 'the diff', nonceMarkerLiteral(NONCE)].join('\n\n---\n\n');

const message = (role: string, text: string, kind: string): Line => ({
  type: 'response_item',
  payload: {
    type: 'message',
    role,
    content: [{ type: 'input_text', text }],
    internal_chat_message_metadata_passthrough: { content_item_kinds: [kind] },
  },
});

/** The profile Codex 0.177.3 writes for a read-only `codex exec`. */
const profile = (over: Record<string, unknown> = {}, access = 'read') => ({
  type: 'managed',
  network: 'restricted',
  file_system: {
    type: 'restricted',
    entries: [{ access, path: { type: 'special', value: { kind: 'root' } } }],
  },
  ...over,
});

function world(): World {
  return {
    record: {
      role: ROLE,
      commit: COMMIT,
      nonce: NONCE,
      instructionsHash: instructionsHash(INSTRUCTIONS),
      startedAt: at(0),
      sessionId: ID,
    },
    marker: { sessionId: ID, source: 'startup', firedAt: at(1) },
    lines: [
      {
        type: 'session_meta',
        payload: { id: ID, originator: 'codex_exec', source: 'exec', timestamp: at(1) },
      },
      { type: 'event_msg', payload: { type: 'task_started' } },
      {
        type: 'response_item',
        payload: {
          type: 'additional_tools',
          // Codex 0.177.3 says this in every session.
          tools: [{ description: 'for example `await tools.mcp__ologs__get_profile(...)`.' }],
        },
      },
      message('developer', 'the sandbox is read-only', 'permissions.instructions'),
      message('user', '<environment_context/>', 'environments.environment_context'),
      message('user', prompt(), 'user.text'),
      {
        type: 'turn_context',
        payload: {
          sandbox_policy: { type: 'read-only' },
          permission_profile: profile(),
        },
      },
      {
        type: 'event_msg',
        payload: {
          type: 'task_complete',
          last_agent_message: '{"approved":true,"findings":[],"summary":"fine"}',
        },
      },
    ],
    writtenAt: 60,
    writableRoots: [join(root, 'worktree')],
  };
}

function check(w: World) {
  const dirs = codexProofDirs(codexHome);
  const recordPath = join(dirs.records, 'r.json');
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  put(recordPath, JSON.stringify(w.record));
  rmSync(join(dirs.markers, `${ID}.json`), { force: true });
  if (w.marker) put(join(dirs.markers, `${ID}.json`), JSON.stringify(w.marker));
  const session = join(codexHome, 'sessions', '2026', '12', '30', `rollout-x-${ID}.jsonl`);
  put(session, w.raw ?? w.lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const written = new Date(at(w.writtenAt));
  utimesSync(session, written, written);
  const expectation: CodexReviewExpectation = {
    codexHome,
    recordPath,
    commit: COMMIT,
    nonce: NONCE,
    role: ROLE,
    instructions: INSTRUCTIONS,
    writableRoots: w.writableRoots,
  };
  return checkCodexReview(expectation);
}

const line = (w: World, type: string, kind?: string): Line =>
  w.lines.find((l) => l.type === type && (!kind || l.payload.type === kind))!;
const userText = (w: World): Line =>
  w.lines.find((l) => l.payload.role === 'user' && JSON.stringify(l).includes('user.text'))!;
const say = (w: World, text: string): void => {
  userText(w).payload.content = [{ text }];
};

const changes: Array<[CodexProofCheckName, string, (w: World) => void]> = [
  ['session-id', 'no id from the process', (w) => (w.record.sessionId = null)],
  ['session-id', 'another id in the file', (w) => (line(w, 'session_meta').payload.id = 'beef')],
  ['new-session', 'a fork', (w) => (line(w, 'session_meta').payload.forked_from_id = 'beef')],
  ['new-session', 'a second session_meta', (w) => w.lines.push(line(w, 'session_meta'))],
  ['new-session', 'an old session', (w) => (line(w, 'session_meta').payload.timestamp = at(-600))],
  ['new-session', 'a marker of an earlier start', (w) => (w.marker!.firedAt = at(-600))],
  ['new-session', 'a marker of a resume', (w) => (w.marker!.source = 'resume')],
  ['round-marker-and-commit', 'no marker in the prompt', (w) => say(w, INSTRUCTIONS)],
  ['round-marker-and-commit', 'another round', (w) => (w.record.nonce = '0'.repeat(64))],
  ['round-marker-and-commit', 'another commit', (w) => (w.record.commit = 'b'.repeat(40))],
  ['role-instructions', 'another role', (w) => (w.record.role = 'test-reviewer')],
  ['role-instructions', 'another hash', (w) => (w.record.instructionsHash = instructionsHash('x'))],
  ['role-instructions', 'other instructions', (w) => say(w, nonceMarkerLiteral(NONCE))],
  ['outside-the-sandbox', 'a writable record folder', (w) => w.writableRoots.push(codexHome)],
  [
    'outside-the-sandbox',
    'no tool list',
    (w) => w.lines.splice(w.lines.indexOf(line(w, 'response_item', 'additional_tools')), 1),
  ],
  [
    'outside-the-sandbox',
    'an offered MCP tool',
    (w) => w.lines.push(message('developer', 'tools: mcp__fs__write', 'tools.deferred_namespaces')),
  ],
  [
    'outside-the-sandbox',
    'an MCP call',
    (w) =>
      w.lines.push({ type: 'event_msg', payload: { type: 'x', item: { type: 'McpToolCall' } } }),
  ],
  [
    'outside-the-sandbox',
    'an MCP call that only payload.type shows',
    (w) => w.lines.push({ type: 'event_msg', payload: { type: 'mcp_tool_call_end' } }),
  ],
  [
    'outside-the-sandbox',
    'a writable session folder',
    (w) => w.writableRoots.push(join(codexHome, 'sessions')),
  ],
  [
    'outside-the-sandbox',
    'a writable used folder',
    (w) => w.writableRoots.push(codexProofDirs(codexHome).used),
  ],
  ['age', 'a late last write', (w) => (w.writtenAt = 1 + 30 * 60 + 1)],
  ['age', 'no start marker', (w) => (w.marker = null)],
  [
    'read-only-single-turn',
    'a writing sandbox',
    (w) => (line(w, 'turn_context').payload.sandbox_policy = { type: 'workspace-write' }),
  ],
  [
    'read-only-single-turn',
    'a write entry',
    (w) => (line(w, 'turn_context').payload.permission_profile = profile({}, 'write')),
  ],
  [
    'read-only-single-turn',
    'no permission profile',
    (w) => delete line(w, 'turn_context').payload.permission_profile,
  ],
  ...(
    [
      ['an unknown profile type', profile({ type: 'disabled' })],
      ['an unknown network value', profile({ network: 'enabled' })],
      ['an unknown access value', profile({}, 'append')],
      ['an unknown file system type', profile({ file_system: { type: 'unrestricted' } })],
      ['no file system entry', profile({ file_system: { type: 'restricted', entries: [] } })],
    ] as const
  ).map(([what, value]): [CodexProofCheckName, string, (w: World) => void] => [
    'read-only-single-turn',
    what,
    (w) => (line(w, 'turn_context').payload.permission_profile = value),
  ]),
  ['read-only-single-turn', 'two turns', (w) => w.lines.push(line(w, 'event_msg', 'task_started'))],
  [
    'final-answer',
    'no verdict',
    (w) => (line(w, 'event_msg', 'task_complete').payload.last_agent_message = 'LGTM'),
  ],
  [
    'final-answer',
    'another shape',
    (w) => (line(w, 'event_msg', 'task_complete').payload.last_agent_message = '{"approved":1}'),
  ],
  ['hook-marker', 'no marker', (w) => (w.marker = null)],
  ['hook-marker', 'another session', (w) => (w.marker!.sessionId = 'beef')],
];

const failedNames = (w: World): string[] =>
  check(w)
    .checks.filter((c) => !c.ok)
    .map((c) => c.name);

describe('checkCodexReview', () => {
  it('passes one made-up session on all nine checks and reads the verdict', () => {
    const result = check(world());
    expect(result.checks.map((c) => c.detail)).toEqual(Array(9).fill(''));
    expect(result.checks.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(result).toMatchObject({
      trial: true,
      passed: true,
      sessionId: ID,
      verdict: { approved: true, findings: [] },
    });
  });

  it('changes at least one session for each check', () => {
    expect(new Set(changes.map(([name]) => name))).toEqual(new Set(CODEX_CHECK_NAMES));
  });

  it.each(changes)('fails check %s on %s', (name, _what, change) => {
    const w = world();
    change(w);
    const result = check(w);
    const failed = result.checks.find((c) => c.name === name)!;
    expect(failed.ok).toBe(false);
    expect(failed.detail).toContain(`check ${failed.id} (${name}):`);
    expect(result.passed).toBe(false);
    expect(result.verdict).toBeNull();
  });

  it('refuses a session id that another record used before', () => {
    expect(check(world()).passed).toBe(true);
    const w = world();
    w.record.startedAt = at(0.5);
    expect(failedNames(w)).toEqual(['session-id']);
  });

  it('gives the same result for the same record read again', () => {
    expect(check(world()).passed).toBe(true);
    expect(check(world()).passed).toBe(true);
  });

  it('refuses a session with the marker and no final answer', () => {
    const w = world();
    w.lines.pop();
    expect(failedNames(w)).toEqual(['final-answer']);
    w.lines.push({ type: 'event_msg', payload: { type: 'task_complete' } });
    expect(failedNames(w)).toEqual(['final-answer']);
  });

  it('refuses a resumed session, for which the hook wrote no new marker', () => {
    const w = world();
    // The record is of the resume; the session and its marker are of the first start.
    w.record.startedAt = at(600);
    w.writtenAt = 660;
    expect(failedNames(w)).toContain('new-session');
    w.marker = null;
    expect(failedNames(w)).toEqual(expect.arrayContaining(['new-session', 'hook-marker']));
  });

  it.each<[string, CodexProofCheckName, string, (w: World) => void]>([
    [
      'a forked session',
      'new-session',
      'the session was forked',
      (w) => (line(w, 'session_meta').payload.parent_thread_id = 'beef'),
    ],
    [
      'a resumed session',
      'new-session',
      'the session was resumed',
      (w) => w.lines.push(line(w, 'session_meta')),
    ],
    [
      'a marker that is not of a new session',
      'new-session',
      'the hook marker is not of a new session',
      (w) => (w.marker!.source = 'clear'),
    ],
    [
      'a session file in a writable folder',
      'outside-the-sandbox',
      `rollout-x-${ID}.jsonl lies in`,
      (w) => w.writableRoots.push(join(codexHome, 'sessions')),
    ],
    [
      'a used folder in a writable folder',
      'outside-the-sandbox',
      'used lies in',
      (w) => w.writableRoots.push(codexProofDirs(codexHome).used),
    ],
  ])('gives the reason for %s', (_what, name, why, change) => {
    const w = world();
    change(w);
    expect(check(w).checks.find((c) => c.name === name)!.detail).toContain(why);
  });

  it.each([
    ['not JSON', 'not json\n'],
    ['another first line', JSON.stringify({ type: 'header', payload: {} })],
    [
      'another originator',
      JSON.stringify({ type: 'session_meta', payload: { id: ID, originator: 'codex_tui' } }),
    ],
  ])('refuses an unknown session format: %s', (_name, raw) => {
    const w = world();
    w.raw = raw;
    const result = check(w);
    expect(result.passed).toBe(false);
    expect(result.checks.filter((c) => c.detail.includes('unknown session format'))).toHaveLength(
      8,
    );
  });

  it('names the problem when there is no session file or record', () => {
    const w = world();
    w.record.sessionId = 'beef';
    expect(check(w).checks[0]!.detail).toContain('0 session files');
    const none = checkCodexReview({
      codexHome,
      recordPath: join(root, 'missing.json'),
      commit: COMMIT,
      nonce: NONCE,
      role: ROLE,
      instructions: INSTRUCTIONS,
      writableRoots: [],
    });
    expect(none.checks.every((c) => !c.ok)).toBe(true);
  });
});

describe('the folders of the proof files', () => {
  it('lie outside the worktree, the temporary folders and every writable root', () => {
    // A user's real layout; nothing here has to exist.
    const home = '/Users/someone';
    const env = { HOME: home, TMPDIR: '/private/var/folders/x/T/' };
    const repo = `${home}/dev/project`;
    const worktree = `${repo}/.worktrees/aisdlc-1`;
    const defaultHome = dirname(dirname(codexRunStatePath(env, 'AISDLC-1', repo)));
    expect(defaultHome).toBe(`${home}/.codex`);
    const roots = sandboxWritableRoots(env, [worktree, repo]);
    expect(roots).toEqual(expect.arrayContaining([worktree, '/tmp', env.TMPDIR, tmpdir()]));
    const { records, markers } = codexProofDirs(defaultHome);
    for (const folder of [records, markers]) {
      expect(roots.filter((r) => isInside(folder, r))).toEqual([]);
    }
  });

  it('are not opened to any agent by the driver', () => {
    const args = (role: string) =>
      codexExecArgs({ role, model: 'm', cwd: '/w', schemaFile: '/s', outFile: '/o' });
    expect(args('code-reviewer')).toContain('read-only');
    for (const role of ['developer', 'code-reviewer']) {
      expect(args(role).join(' ')).not.toContain('--add-dir');
    }
    expect(args('developer')).toContain('sandbox_workspace_write.writable_roots=[]');
  });

  it('sees through a link into a writable folder', () => {
    const open = join(root, 'worktree');
    mkdirSync(open);
    symlinkSync(open, join(root, 'link'));
    expect(isInside(join(root, 'link', 'records', 'r.json'), open)).toBe(true);
    expect(isInside(join(root, 'worktree-other'), open)).toBe(false);
  });
});

describe('roleInstructions', () => {
  it('drops the frontmatter and the Claude Code only text', () => {
    expect(
      roleInstructions('---\nname: a\n---\nDo it.<!-- claude-code --> x <!-- /claude-code -->\n'),
    ).toBe('Do it.');
  });
});
