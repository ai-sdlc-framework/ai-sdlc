/**
 * Proof of one Codex review (AISDLC-1921, RFC-0074 OQ-3, DEC-0750): nine named
 * checks over three files. Any failure means no verdict.
 *
 *   - the session file Codex writes under `CODEX_HOME/sessions`;
 *   - the start record the driver writes before it starts the reviewer;
 *   - the marker `ai-sdlc-plugin/hooks/codex-session-start.js` writes.
 *
 * The result is a TRIAL: nothing here writes a verdict record, and no merge gate
 * reads it. Known limit, as for the Claude Code evidence: a program outside the
 * sandbox that runs as the same user can forge the files.
 *
 * @module attestation/codex-review-proof
 */

import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';

import { nonceMarkerLiteral } from './harness-transcript.js';
import { MARKER_MAX_AGE_MS } from './verdict-class.js';

export const CODEX_CHECK_NAMES = [
  'session-id',
  'new-session',
  'round-marker-and-commit',
  'role-instructions',
  'outside-the-sandbox',
  'age',
  'read-only-single-turn',
  'final-answer',
  'hook-marker',
] as const;

export type CodexProofCheckName = (typeof CODEX_CHECK_NAMES)[number];

export interface CodexProofCheck {
  id: number;
  name: CodexProofCheckName;
  ok: boolean;
  /** Set when the check failed; starts with the number and name of the check. */
  detail: string;
}

export interface CodexStartRecord {
  role: string;
  /** The reviewed commit. */
  commit: string;
  nonce: string;
  /** {@link instructionsHash} of the role instructions from main. */
  instructionsHash: string;
  startedAt: string;
  /** The thread id the started process reported; null until it has. */
  sessionId: string | null;
}

export interface CodexReviewExpectation {
  codexHome: string;
  recordPath: string;
  commit: string;
  nonce: string;
  role: string;
  /** The role instructions from main, as the prompt must hold them. */
  instructions: string;
  /** Every folder a sandboxed agent can write to. */
  writableRoots: readonly string[];
}

export interface CodexReviewTrial {
  /** Always true: the result counts nowhere. */
  trial: true;
  passed: boolean;
  checks: CodexProofCheck[];
  role: string;
  commit: string;
  sessionId: string | null;
  /** Read from the final answer; null unless every check passed. */
  verdict: { approved: boolean; findings: unknown[] } | null;
}

/** Clock difference tolerated between the driver, the hook and Codex. */
const SKEW_MS = 5_000;

/** The folders of the proof files. All lie in CODEX_HOME. */
export function codexProofDirs(codexHome: string) {
  const root = join(codexHome, 'ai-sdlc-codex-review');
  return {
    records: join(root, 'records'),
    markers: join(root, 'markers'),
    used: join(root, 'used'),
    trials: join(root, 'trials'),
  };
}

/** Every folder a sandboxed Codex agent of a task can write to, or could by default. */
export function sandboxWritableRoots(
  env: NodeJS.ProcessEnv,
  workFolders: readonly string[],
): string[] {
  const temp = [tmpdir(), env.TMPDIR, env.TMP, env.TEMP, '/tmp', '/var/tmp'];
  return [...new Set([...workFolders, ...temp].filter((d): d is string => !!d))];
}

/** An agent file as a prompt holds it: no frontmatter and no Claude Code only text. */
export function roleInstructions(agentFile: string): string {
  return agentFile
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/<!-- claude-code -->[\s\S]*?<!-- \/claude-code -->/g, '')
    .trim();
}

export function instructionsHash(instructions: string): string {
  return createHash('sha256').update(instructions, 'utf8').digest('hex');
}

export function writeProofFile(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** The real path of `path`; a part that does not exist yet keeps its name. */
function real(path: string): string {
  const full = resolve(path);
  try {
    return realpathSync(full);
  } catch {
    const parent = dirname(full);
    return parent === full ? full : join(real(parent), basename(full));
  }
}

export function isInside(path: string, folder: string): boolean {
  const [p, f] = [real(path), real(folder)];
  return p === f || p.startsWith(f.endsWith(sep) ? f : `${f}${sep}`);
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function readJson(path: string): Json | null {
  try {
    return obj(JSON.parse(readFileSync(path, 'utf-8')));
  } catch {
    return null;
  }
}

interface Session {
  path: string;
  meta: Json;
  entries: Array<{ type: unknown; payload: Json }>;
  mtimeMs: number;
}

/** The session file of `id`, or why it cannot be used. Only `codex exec` is known. */
function readSession(codexHome: string, id: string): Session | string {
  const dir = join(codexHome, 'sessions');
  let files: string[];
  try {
    files = readdirSync(dir, { recursive: true, encoding: 'utf-8' }).filter((f) =>
      f.endsWith(`-${id}.jsonl`),
    );
  } catch {
    files = [];
  }
  if (files.length !== 1) return `${files.length} session files for this id, not one`;
  const path = join(dir, files[0]!);
  const entries: Session['entries'] = [];
  for (const line of readFileSync(path, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = obj(JSON.parse(line));
      entries.push({ type: e.type, payload: obj(e.payload) });
    } catch {
      return 'unknown session format: a line is not JSON';
    }
  }
  const first = entries[0];
  const meta = first?.payload ?? {};
  if (
    first?.type !== 'session_meta' ||
    meta.originator !== 'codex_exec' ||
    meta.source !== 'exec'
  ) {
    return 'unknown session format: not a `codex exec` session';
  }
  return { path, meta, entries, mtimeMs: statSync(path).mtimeMs };
}

const payloads = (s: Session, type: string, kind?: string): Json[] =>
  s.entries
    .filter((e) => e.type === type && (kind === undefined || e.payload.type === kind))
    .map((e) => e.payload);

/** The messages the caller typed; Codex's own context messages are not among them. */
function prompts(s: Session): string[] {
  return payloads(s, 'response_item', 'message')
    .filter(
      (p) =>
        p.role === 'user' &&
        list(obj(p.internal_chat_message_metadata_passthrough).content_item_kinds).includes(
          'user.text',
        ),
    )
    .map((p) =>
      list(p.content)
        .map((c) => String(obj(c).text ?? ''))
        .join('\n'),
    );
}

/** Codex's description of its `exec` tool names a made-up MCP tool; no other form is let through. */
const DOCUMENTED_EXAMPLE = /for example `await tools\.mcp__\w+\(\.\.\.\)`/g;

/**
 * Whether a turn's permission profile is the one Codex writes for a read-only
 * `codex exec`. A missing or unknown value is not read-only.
 */
function readOnlyProfile(value: unknown): boolean {
  const profile = obj(value);
  const files = obj(profile.file_system);
  const entries = list(files.entries);
  return (
    profile.type === 'managed' &&
    profile.network === 'restricted' &&
    files.type === 'restricted' &&
    entries.length > 0 &&
    entries.every((e) => obj(e).access === 'read')
  );
}

/** Why the reviewer may have had an MCP tool, or null. */
function mcpProblem(s: Session): string | null {
  const offered = payloads(s, 'response_item', 'additional_tools');
  if (offered.length === 0) return 'the session file lists no tools';
  const told = payloads(s, 'response_item', 'message').filter((p) => p.role === 'developer');
  const text = JSON.stringify([offered, told]).replace(DOCUMENTED_EXAMPLE, '');
  if (text.includes('mcp__')) return 'the reviewer was offered an MCP tool';
  const called = s.entries.some(
    ({ type, payload }) =>
      (type === 'response_item' && /^mcp/.test(String(payload.namespace ?? payload.name ?? ''))) ||
      /mcp/i.test(String(payload.type ?? '')) ||
      /mcp/i.test(String(obj(payload.item).type ?? '')),
  );
  return called ? 'the reviewer called an MCP tool' : null;
}

function answerOf(s: Session): { approved: boolean; findings: unknown[] } | string {
  const done = payloads(s, 'event_msg', 'task_complete');
  if (done.length !== 1) return `no single final answer (${done.length} completed turns)`;
  const text = done[0]!.last_agent_message;
  if (typeof text !== 'string' || !text.trim()) return 'the turn ended with no final answer';
  try {
    const out = obj(JSON.parse(text));
    if (typeof out.approved === 'boolean' && Array.isArray(out.findings)) {
      return { approved: out.approved, findings: out.findings };
    }
  } catch {
    // reported below
  }
  return 'the final answer holds no verdict';
}

/** Mark `id` as used by this record. False when another record used it before. */
function claim(codexHome: string, id: string, owner: string): boolean {
  const path = join(codexProofDirs(codexHome).used, id);
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, owner, { flag: 'wx' });
    return true;
  } catch {
    return readFileSync(path, 'utf-8') === owner;
  }
}

/** Run the nine checks. Each returns why it failed, or null. Never throws. */
export function checkCodexReview(x: CodexReviewExpectation): CodexReviewTrial {
  const record = readJson(x.recordPath) as Partial<CodexStartRecord> | null;
  const id =
    typeof record?.sessionId === 'string' && /^[0-9a-f-]+$/i.test(record.sessionId)
      ? record.sessionId
      : null;
  const startedMs = Date.parse(String(record?.startedAt));
  const markerPath = join(codexProofDirs(x.codexHome).markers, `${id ?? 'unknown'}.json`);
  const marker = id ? readJson(markerPath) : null;
  const firedMs = Date.parse(String(marker?.firedAt));

  let session: Session | string = 'the start record has no session id';
  if (id) {
    try {
      session = readSession(x.codexHome, id);
    } catch (err) {
      session = `the session file cannot be read: ${String(err)}`;
    }
  }
  const inSession = (check: (s: Session) => string | null) => (): string | null =>
    typeof session === 'string' ? session : check(session);

  const checks: Record<CodexProofCheckName, () => string | null> = {
    'session-id': inSession((s) => {
      if (s.meta.id !== id) return 'the session file has another id than the started process';
      const owner = `${record!.nonce}:${record!.role}:${record!.startedAt}`;
      return claim(x.codexHome, id!, owner) ? null : 'the session id was used before';
    }),
    'new-session': inSession((s) => {
      if (s.meta.forked_from_id || s.meta.parent_thread_id) return 'the session was forked';
      if (payloads(s, 'session_meta').length !== 1) return 'the session was resumed';
      if (!(Date.parse(String(s.meta.timestamp)) >= startedMs - SKEW_MS)) {
        return 'the session is older than the start record';
      }
      if (marker && (marker.source !== 'startup' || !(firedMs >= startedMs - SKEW_MS))) {
        return 'the hook marker is not of a new session';
      }
      return null;
    }),
    'round-marker-and-commit': inSession((s) => {
      if (record?.nonce !== x.nonce) return 'the start record is of another round';
      if (record.commit !== x.commit) return 'the start record names another commit';
      return prompts(s).some((p) => p.includes(nonceMarkerLiteral(x.nonce)))
        ? null
        : 'the prompt does not hold the marker of this round';
    }),
    'role-instructions': inSession((s) => {
      if (record?.role !== x.role) return 'the start record names another role';
      if (!x.instructions || record.instructionsHash !== instructionsHash(x.instructions)) {
        return 'the start record names other instructions than those of main';
      }
      return prompts(s).some((p) => p.includes(x.instructions))
        ? null
        : 'the prompt does not hold the instructions of the role from main';
    }),
    'outside-the-sandbox': inSession((s) => {
      const { used } = codexProofDirs(x.codexHome);
      for (const path of [x.recordPath, markerPath, s.path, used]) {
        const root = x.writableRoots.find((r) => isInside(path, r));
        if (root) return `${path} lies in ${root}, which a sandboxed agent can write to`;
      }
      return mcpProblem(s);
    }),
    age: inSession((s) => {
      const age = s.mtimeMs - firedMs;
      if (Number.isNaN(age)) return 'there is no start marker to measure from';
      return age >= -SKEW_MS && age <= MARKER_MAX_AGE_MS
        ? null
        : 'the session file was last written outside the 30 minutes after the start marker';
    }),
    'read-only-single-turn': inSession((s) => {
      const turns = payloads(s, 'turn_context');
      const readOnly = turns.every(
        (t) => obj(t.sandbox_policy).type === 'read-only' && readOnlyProfile(t.permission_profile),
      );
      if (turns.length === 0 || !readOnly) return 'the sandbox was not read-only';
      const started = payloads(s, 'event_msg', 'task_started').length;
      return started === 1 && prompts(s).length === 1 ? null : 'not exactly one turn';
    }),
    'final-answer': inSession((s) => {
      const answer = answerOf(s);
      return typeof answer === 'string' ? answer : null;
    }),
    'hook-marker': () => {
      if (!marker) return 'the session-start hook wrote no marker for this session';
      return marker.sessionId === id ? null : 'the marker names another session';
    },
  };

  const results = CODEX_CHECK_NAMES.map((name, i): CodexProofCheck => {
    let why: string | null;
    try {
      why = checks[name]();
    } catch (err) {
      why = `the check could not run: ${String(err)}`;
    }
    return {
      id: i + 1,
      name,
      ok: why === null,
      detail: why === null ? '' : `check ${i + 1} (${name}): ${why}`,
    };
  });

  const passed = results.every((c) => c.ok);
  const answer = passed ? answerOf(session as Session) : null;
  return {
    trial: true,
    passed,
    checks: results,
    role: x.role,
    commit: x.commit,
    sessionId: id,
    verdict: answer && typeof answer !== 'string' ? answer : null,
  };
}
