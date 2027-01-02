/**
 * AISDLC-546 — durable persistence of the Decision Catalog event log.
 *
 * `cli-decisions add|answer|escalate` only append to the local working-tree
 * `.ai-sdlc/_decisions/events.jsonl`. In a Pattern-C repo the parent checkout is
 * periodically `git reset --hard origin/main`-ed by `check-orchestrator-state.sh`,
 * which wipes un-synced appends and lets the next `add` reuse the freed DEC-NNNN.
 *
 * This module closes both holes without touching the caller's working tree or index:
 *
 *  1. `persistDecisionLog()` builds a commit with git plumbing (temporary index) whose
 *     tree is `origin/main` plus the merged ledger, and pushes it to a dedicated sync
 *     branch (`ai-sdlc/decisions-sync`). The ledger on that branch is the union of
 *     origin/main, the previous sync-branch tip, and the local ledger (line-level, so
 *     nothing is ever dropped). A ready PR (draft only when `syncPrDraft: true`) is opened best-effort via `gh`.
 *  2. `nextDecisionIdDurable()` / `assertDecisionIdFree()` derive numbering from
 *     max(local, origin/main, sync branch) after a fetch, so a freed number can't be reissued.
 *
 * Everything degrades gracefully: no git repo / no `origin` / offline / no `gh` yields a
 * stderr warning (persist) or the local-only answer (numbering). Disable entirely with
 * `AI_SDLC_DECISIONS_NO_REMOTE_PERSIST=1`. The runner is injectable so tests never touch
 * the network.
 *
 * Untrusted runs (AI_SDLC_UNTRUSTED_RUN, process env only) never push: the sync PR is
 * review/attestation-exempt, so untrusted input must not ride into it.
 *
 * The sync push uses `--no-verify`: the commit is machine-generated, touches only the
 * attestation-exempt `_decisions` path, and lands on a dedicated ref, so the dev-branch
 * pre-push gates (coverage, attestation) do not apply.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

import { now as clockNow } from '../clock.js';
import { loadDecisionsConfig, resolveSyncPrLimits } from './decisions-config.js';
import { answerEscalationFiles, writeEscalationFile } from '../hierarchy/escalation-file.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board.js';
import { formatDecisionId, validateDecisionEvent, type DecisionEvent } from './decision-record.js';
import {
  eventContentHash,
  eventFileName,
  isCanonicalEventFileName,
  resolveEventLogPath,
  resolveEventsDir,
} from './event-log.js';

export const DECISIONS_SYNC_BRANCH = 'ai-sdlc/decisions-sync';
const LEDGER_REL = '.ai-sdlc/_decisions/events.jsonl';

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export type GitRunner = (
  cmd: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv; input?: string; timeoutMs?: number },
) => RunResult;

export const defaultRunner: GitRunner = (cmd, args, opts) => {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    input: opts.input,
    timeout: opts.timeoutMs,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};

export interface DurableOpts {
  workDir: string;
  runner?: GitRunner;
  env?: NodeJS.ProcessEnv;
  /** Warning sink (defaults to stderr). */
  warn?: (msg: string) => void;
  /** Clock (tests); defaults to the current time. */
  now?: () => Date;
}

const FALSY = ['0', 'false', 'no', 'off'];
const norm = (v: string | undefined): string => (v ?? '').trim().toLowerCase();
const truthy = (v: string | undefined): boolean => {
  const n = norm(v);
  return n !== '' && !FALSY.includes(n);
};

/**
 * Same rule as ai-sdlc-plugin/hooks/lib/governance-resolver.js `isUntrustedRun` (mirrored, as
 * pipeline-cli does not import plugin code). Reads ONLY process.env: never a caller-supplied env
 * or the ledger, so an untrusted run cannot downgrade itself.
 */
export function isUntrustedProcess(): boolean {
  const env = process.env;
  if (truthy(env.AI_SDLC_UNTRUSTED_RUN)) return true;
  return truthy(env.GITHUB_ACTIONS) && !truthy(env.AI_SDLC_INTERNAL_RUN);
}

export function isRemotePersistDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST ?? '').toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

interface Ctx {
  root: string;
  ledgerRel: string;
  /** Repo-relative per-event directory (AISDLC-719). */
  eventsRel: string;
  run: (
    cmd: string,
    args: string[],
    extra?: { env?: NodeJS.ProcessEnv; input?: string; timeoutMs?: number },
  ) => RunResult;
}

function makeCtx(opts: DurableOpts): Ctx | null {
  const runner = opts.runner ?? defaultRunner;
  const probe = runner('git', ['rev-parse', '--show-toplevel'], { cwd: opts.workDir });
  if (probe.status !== 0) return null;
  const root = probe.stdout.trim();
  if (!root) return null;
  const remote = runner('git', ['remote', 'get-url', 'origin'], { cwd: root });
  if (remote.status !== 0) return null;
  const ledgerRel = relative(
    realpathSync(root),
    join(realpathSync(opts.workDir), '.ai-sdlc', '_decisions', 'events.jsonl'),
  )
    .split('\\')
    .join('/');
  if (ledgerRel.startsWith('..')) return null;
  return {
    root,
    ledgerRel: ledgerRel || LEDGER_REL,
    eventsRel: `${dirname(ledgerRel || LEDGER_REL)}/events`,
    run: (cmd, args, extra) =>
      runner(cmd, args, {
        cwd: root,
        env: extra?.env ?? opts.env,
        input: extra?.input,
        timeoutMs: extra?.timeoutMs,
      }),
  };
}

function lines(text: string): string[] {
  return text.split('\n').filter((l) => l.trim() !== '');
}

function showRef(ctx: Ctx, ref: string): string[] {
  const r = ctx.run('git', ['show', `${ref}:${ctx.ledgerRel}`]);
  return r.status === 0 ? lines(r.stdout) : [];
}

/** A per-event file (or a legacy line) found on a ref or locally. */
interface EventEntry {
  name: string;
  line: string;
}

/**
 * Legacy ledger lines plus per-event files on a ref, as uniform entries. The files are read with one
 * `cat-file --batch`: one `git show` each took about 15s per ref at 950 files, so the dispatch tick
 * was stopped at its run limit before the sync pushed (AISDLC-1653).
 */
function entriesAtRef(ctx: Ctx, ref: string): EventEntry[] {
  const out: EventEntry[] = [];
  for (const line of showRef(ctx, ref)) out.push({ name: legacyEntryName(line), line });
  const ls = ctx.run('git', ['ls-tree', '-r', ref, '--', ctx.eventsRel]);
  if (ls.status !== 0) return out;
  // `<mode> blob <sha>\t<path>`
  const blobs = lines(ls.stdout).map((l) => {
    const [meta = '', path = ''] = l.split('\t');
    return { sha: meta.split(' ')[2] ?? '', name: basename(path) };
  });
  if (blobs.length === 0) return out;
  const cat = ctx.run('git', ['cat-file', '--batch'], {
    input: blobs.map((b) => b.sha).join('\n') + '\n',
  });
  const unreadable = (): Error => new Error(`could not read the event files of ${ref}`);
  if (cat.status !== 0) throw unreadable();
  // Each record is `<sha> blob <size>\n<content>\n`; the next header ends the content.
  let at = 0;
  for (const [i, b] of blobs.entries()) {
    const header = cat.stdout.indexOf(`${b.sha} blob `, at);
    const start = cat.stdout.indexOf('\n', header) + 1;
    const next = blobs[i + 1];
    const end = next ? cat.stdout.indexOf(`\n${next.sha} blob `, start) : cat.stdout.length;
    if (header < 0 || start <= 0 || end < 0) throw unreadable();
    out.push({ name: b.name, line: cat.stdout.slice(start, end).trim() });
    at = end;
  }
  return out;
}

/** Name a legacy ledger line would get as a per-event file (invalid lines keep a hash-only name). */
function legacyEntryName(line: string): string {
  try {
    const evt = JSON.parse(line) as unknown;
    if (validateDecisionEvent(evt) === null) {
      return eventFileName(evt as Parameters<typeof eventFileName>[0], line);
    }
  } catch {
    /* fall through */
  }
  return `invalid__${eventContentHash(line)}.json`;
}

function fetchRefs(ctx: Ctx): boolean {
  // Best-effort; the sync branch may not exist yet (that fetch failing is normal).
  // Explicit refspec: a bare `git fetch origin main` only moves FETCH_HEAD when the remote's
  // fetch refspec does not map main (single-branch clone, custom refspec) (AISDLC-1512).
  const main = ctx.run('git', [
    'fetch',
    '--quiet',
    'origin',
    '+refs/heads/main:refs/remotes/origin/main',
  ]);
  const syncRef = `refs/remotes/origin/${DECISIONS_SYNC_BRANCH}`;
  const sync = ctx.run('git', [
    'fetch',
    '--quiet',
    'origin',
    `+refs/heads/${DECISIONS_SYNC_BRANCH}:${syncRef}`,
  ]);
  if (sync.status !== 0) {
    // The sync PR may have merged and its branch been deleted: a stale tracking ref would
    // otherwise become the push lease and be rejected forever. Confirm absence, then drop it.
    const remote = ctx.run('git', [
      'ls-remote',
      '--heads',
      'origin',
      `refs/heads/${DECISIONS_SYNC_BRANCH}`,
    ]);
    if (remote.status === 0 && remote.stdout.trim() === '') {
      ctx.run('git', ['update-ref', '-d', syncRef]);
    }
  }
  return main.status === 0;
}

function idsOf(ls: string[]): Set<string> {
  const out = new Set<string>();
  for (const l of ls) {
    try {
      const evt = JSON.parse(l) as unknown;
      if (validateDecisionEvent(evt) === null) {
        out.add((evt as { decisionId: string }).decisionId);
      }
    } catch {
      /* skip malformed */
    }
  }
  return out;
}

/** Decision id when the line is a valid decision-opened event, else null. */
function openedIdOf(line: string): string | null {
  try {
    const evt = JSON.parse(line) as { type?: unknown; decisionId?: unknown };
    if (validateDecisionEvent(evt) === null && evt.type === 'decision-opened') {
      return evt.decisionId as string;
    }
  } catch {
    /* not an event */
  }
  return null;
}

function isValidEventLine(l: string): boolean {
  try {
    return validateDecisionEvent(JSON.parse(l) as unknown) === null;
  } catch {
    return false;
  }
}

function localEntries(workDir: string): EventEntry[] {
  const out: EventEntry[] = [];
  const p = resolveEventLogPath(workDir);
  if (existsSync(p)) {
    for (const line of lines(readFileSync(p, 'utf8'))) {
      out.push({ name: legacyEntryName(line), line });
    }
  }
  const dir = resolveEventsDir(workDir);
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      out.push({ name, line: readFileSync(join(dir, name), 'utf8').trim() });
    }
  }
  return out;
}

/** GitHub's `files` list per PR in `gh pr list --json` is capped at this many entries. */
const PR_FILES_CAP = 100;
/** Open PRs read per scan; a result this long may be truncated, so allocation refuses. */
const PR_SCAN_LIMIT = 1000;

function collectEventIds(paths: unknown[], eventsRel: string, out: Set<string>): void {
  for (const p of paths) {
    if (typeof p !== 'string' || !p.startsWith(`${eventsRel}/`)) continue;
    const m = p.match(/__(DEC-\d{4,5})__/);
    if (m) out.add(m[1]);
  }
}

/**
 * Decision ids carried by OPEN pull requests (per-event file names
 * `<ts>__DEC-NNNN__...` under the events dir). Two open PRs therefore cannot pick the
 * same number. Lenient (default): silent empty on any failure, for read-only callers.
 * `strict` (allocation): throws naming the cause when the scan cannot be trusted complete.
 */
export function openPrDecisionIds(
  ctx: { run: Ctx['run']; eventsRel: string },
  strict = false,
): Set<string> {
  const out = new Set<string>();
  const fail = (cause: string): Set<string> => {
    if (strict) {
      throw new Error(
        `[decisions] refusing to allocate a decision id: open-PR scan ${cause}. Retry when \`gh\` is authenticated and reachable.`,
      );
    }
    return out;
  };
  const env = { ...process.env, GH_PROMPT_DISABLED: '1' };
  const timeoutMs = strict ? 60_000 : 10_000;
  let r: RunResult;
  try {
    r = ctx.run(
      'gh',
      [
        'pr',
        'list',
        '--state',
        'open',
        '--limit',
        String(PR_SCAN_LIMIT),
        '--json',
        'number,files,isCrossRepository',
      ],
      { env, timeoutMs },
    );
  } catch (e) {
    return fail(`could not run gh (${e instanceof Error ? e.message : String(e)})`);
  }
  if (r.status !== 0) {
    return fail(
      `failed or timed out (gh exit ${String(r.status)}: ${r.stderr.trim().slice(0, 200)})`,
    );
  }
  let prs: unknown;
  try {
    prs = JSON.parse(r.stdout);
  } catch {
    return fail('returned unparsable output');
  }
  if (!Array.isArray(prs)) return fail('returned unexpected output');
  if (prs.length >= PR_SCAN_LIMIT) {
    return fail(`read ${prs.length} open PRs, which may be fewer than exist`);
  }
  for (const pr of prs as Array<{
    number?: unknown;
    files?: Array<{ path?: unknown }>;
    isCrossRepository?: unknown;
  }>) {
    // Fork / outside-author PRs are untrusted input: never let them reserve ids.
    if (!pr || pr.isCrossRepository !== false || !Array.isArray(pr.files)) continue;
    collectEventIds(
      pr.files.map((f) => f?.path),
      ctx.eventsRel,
      out,
    );
    if (!strict || pr.files.length < PR_FILES_CAP) continue;
    // The file list hit the cap: read every file of this PR via the paginated API.
    if (typeof pr.number !== 'number') return fail('returned a capped PR without a number');
    let f: RunResult;
    try {
      f = ctx.run(
        'gh',
        [
          'api',
          `repos/{owner}/{repo}/pulls/${pr.number}/files`,
          '--paginate',
          '--jq',
          '.[].filename',
        ],
        { env, timeoutMs },
      );
    } catch {
      return fail(`could not list the files of capped PR #${pr.number}`);
    }
    if (f.status !== 0) return fail(`could not list the files of capped PR #${pr.number}`);
    collectEventIds(lines(f.stdout), ctx.eventsRel, out);
  }
  return out;
}

/**
 * Every decision id known to origin/main or the sync branch (empty when no remote).
 * `strict` (allocation) throws when the open-PR scan or the main fetch fails; the scan runs
 * BEFORE the fetch so a PR merging in between is seen by the fetch (AISDLC-1512).
 */
export function remoteDecisionIds(opts: DurableOpts, strict = false): Set<string> {
  if (isRemotePersistDisabled(opts.env)) return new Set();
  const ctx = makeCtx(opts);
  if (!ctx) return new Set();
  const prIds = openPrDecisionIds(ctx, strict);
  if (!fetchRefs(ctx) && strict) {
    throw new Error(
      '[decisions] refusing to allocate a decision id: `git fetch origin main` failed, so origin/main may be stale. Retry when the remote is reachable.',
    );
  }
  const ids = idsOf(
    [
      ...entriesAtRef(ctx, 'refs/remotes/origin/main'),
      ...entriesAtRef(ctx, `refs/remotes/origin/${DECISIONS_SYNC_BRANCH}`),
    ].map((e) => e.line),
  );
  for (const id of prIds) ids.add(id);
  return ids;
}

/**
 * Every event of the decisions whose scope starts with `scopePrefix`, as origin/main and the sync
 * branch hold them after a fetch (AISDLC-1532). `ok` is false only when there is a remote and it
 * could not be read, so the caller cannot know what is already open. Only the matching files are
 * read: the catalog holds far more events than one `git show` each is worth.
 */
export function remoteScopedDecisionEvents(
  opts: DurableOpts,
  scopePrefix: string,
): { ok: boolean; events: DecisionEvent[] } {
  if (isRemotePersistDisabled(opts.env)) return { ok: true, events: [] };
  const ctx = makeCtx(opts);
  if (!ctx) return { ok: true, events: [] };
  const failed = { ok: false, events: [] };
  if (!fetchRefs(ctx)) return failed;
  const refs = ['refs/remotes/origin/main', `refs/remotes/origin/${DECISIONS_SYNC_BRANCH}`].filter(
    (ref) => ctx.run('git', ['rev-parse', '--verify', '--quiet', ref]).status === 0,
  );
  const ids = new Set<string>();
  for (const ref of refs) {
    const grep = ctx.run('git', [
      'grep',
      '-l',
      '-F',
      `"scope":"${scopePrefix}`,
      ref,
      '--',
      ctx.eventsRel,
    ]);
    // Exit 1 means no match.
    if (grep.status !== 0 && grep.status !== 1) return failed;
    for (const l of lines(grep.stdout)) {
      const m = l.match(/__(DEC-\d+)__/);
      if (m) ids.add(m[1]);
    }
  }
  const events: DecisionEvent[] = [];
  if (ids.size === 0) return { ok: true, events };
  const seen = new Set<string>();
  for (const ref of refs) {
    const ls = ctx.run('git', ['ls-tree', '-r', '--name-only', ref, '--', ctx.eventsRel]);
    if (ls.status !== 0) return failed;
    for (const file of lines(ls.stdout)) {
      const m = file.match(/__(DEC-\d+)__/);
      if (!m || !ids.has(m[1]) || seen.has(basename(file))) continue;
      const shown = ctx.run('git', ['show', `${ref}:${file}`]);
      if (shown.status !== 0) return failed;
      if (!isValidEventLine(shown.stdout.trim())) continue;
      seen.add(basename(file));
      events.push(JSON.parse(shown.stdout) as DecisionEvent);
    }
  }
  return { ok: true, events };
}

/**
 * Next DEC-NNNN id = max(local ledger, origin/main ledger, sync-branch ledger) + 1.
 * A number consumed anywhere durable can never be reissued.
 * `alsoLocal` names further checkouts whose local ledger counts too (AISDLC-1841).
 */
export function nextDecisionIdDurable(opts: DurableOpts & { alsoLocal?: string[] }): string {
  const ids = new Set<string>([
    ...[opts.workDir, ...(opts.alsoLocal ?? [])].flatMap((dir) => [
      ...idsOf(localEntries(dir).map((e) => e.line)),
    ]),
    ...remoteDecisionIds(opts, true),
  ]);
  let max = 0;
  for (const id of ids) {
    const m = id.match(/^DEC-(\d+)$/);
    if (!m) continue;
    const n = Number.parseInt(m[1], 10);
    if (Number.isSafeInteger(n) && n < 1_000_000) max = Math.max(max, n);
  }
  // Ids from 1,000,000 up are never counted above, so allocating one would repeat forever.
  if (max + 1 >= 1_000_000) {
    throw new Error('[decisions] decision id space exhausted; refusing to allocate a duplicate id');
  }
  return formatDecisionId(max + 1);
}

/** Throw when an explicit id is already consumed on the remote ledger (collision refusal). */
export function assertDecisionIdFree(id: string, opts: DurableOpts): void {
  if (remoteDecisionIds(opts, true).has(id)) {
    throw new Error(
      `${id} already exists on the committed decision ledger (origin/main or ${DECISIONS_SYNC_BRANCH}); refusing to reuse a consumed decision number`,
    );
  }
}

export interface PersistResult {
  persisted: boolean;
  reason?: string;
  commit?: string;
  prUrl?: string;
}

/**
 * Commit the merged ledger to the sync branch and push it. Never throws; never touches the
 * caller's working tree, index or HEAD.
 */
export function persistDecisionLog(opts: DurableOpts): PersistResult {
  const warn = opts.warn ?? ((m: string) => process.stderr.write(m + '\n'));
  if (isRemotePersistDisabled(opts.env)) return { persisted: false, reason: 'disabled' };
  if (isUntrustedProcess()) {
    warn(
      '[decisions] WARN: untrusted run; decision kept locally only (not pushed to the sync branch)',
    );
    return { persisted: false, reason: 'untrusted run' };
  }
  try {
    const ctx = makeCtx(opts);
    if (!ctx) return { persisted: false, reason: 'no git remote' };
    if (!fetchRefs(ctx)) {
      warn('[decisions] WARN: could not fetch origin main; decision kept locally only');
      return { persisted: false, reason: 'fetch failed' };
    }
    const syncRef = `refs/remotes/origin/${DECISIONS_SYNC_BRANCH}`;
    // Hashes already on main (either layout) need no commit; everything else
    // from the sync branch and the local tree is added as a per-event file.
    const mainEntries = entriesAtRef(ctx, 'refs/remotes/origin/main');
    const onMain = new Set(mainEntries.map((e) => eventContentHash(e.line)));
    const namesOnMain = new Set(mainEntries.map((e) => e.name));
    const additions = new Map<string, EventEntry>();
    // AISDLC-1135: first decision-opened file per id, on main then earlier in the batch.
    const openedBy = new Map<string, string>();
    for (const e of mainEntries) {
      const id = openedIdOf(e.line);
      if (id && !openedBy.has(id)) openedBy.set(id, e.name);
    }
    for (const e of [...entriesAtRef(ctx, syncRef), ...localEntries(opts.workDir)]) {
      const h = eventContentHash(e.line);
      if (onMain.has(h) || additions.has(h)) continue;
      if (!isValidEventLine(e.line)) {
        warn(`[decisions] WARN: dropping invalid ledger line before sync: ${e.line.slice(0, 80)}`);
        continue;
      }
      // `update-index --cacheinfo` replaces whatever blob sits at the path, so a record on main
      // must never be re-addressed by a name it already has, and a name must be bound to its content.
      if (
        namesOnMain.has(e.name) ||
        !isCanonicalEventFileName(e.name, JSON.parse(e.line) as DecisionEvent, e.line)
      ) {
        warn(
          `[decisions] WARN: dropping event file whose name does not match its content: ${e.name}`,
        );
        continue;
      }
      const openedId = openedIdOf(e.line);
      if (openedId) {
        const existing = openedBy.get(openedId);
        if (existing !== undefined) {
          const msg = `${openedId} already has a decision-opened event (${existing}); refusing to push a second one (${e.name}), nothing was pushed`;
          warn(`[decisions] WARN: ${msg}; decision kept locally only`);
          return { persisted: false, reason: msg };
        }
        openedBy.set(openedId, e.name);
      }
      additions.set(h, e);
    }
    if (additions.size === 0) return { persisted: true, reason: 'already on main' };

    // AISDLC-928: author with the session's own identity so the sanctioned landing path can
    // resolve the head commit author to a GitHub login. No synthetic identity, no fallback.
    const missing = ['user.name', 'user.email'].filter(
      (k) => ctx.run('git', ['config', '--get', k]).stdout.trim() === '',
    );
    if (missing.length > 0) {
      const msg = `git config ${missing.join(' and ')} not set; the decisions-sync commit needs the session identity (set it with git config), nothing was pushed`;
      warn(`[decisions] WARN: ${msg}; decision kept locally only`);
      return { persisted: false, reason: msg };
    }

    const gitDir = ctx.run('git', ['rev-parse', '--absolute-git-dir']).stdout.trim();
    const idx = join(gitDir, `decisions-sync-index-${process.pid}`);
    const env = { ...(opts.env ?? process.env), GIT_INDEX_FILE: idx };
    try {
      const steps: string[][] = [['read-tree', 'refs/remotes/origin/main']];
      for (const e of additions.values()) {
        const blob = ctx.run('git', ['hash-object', '-w', '--stdin'], { input: e.line + '\n' });
        if (blob.status !== 0) throw new Error(`hash-object: ${blob.stderr.trim()}`);
        steps.push([
          'update-index',
          '--add',
          '--cacheinfo',
          `100644,${blob.stdout.trim()},${ctx.eventsRel}/${e.name}`,
        ]);
      }
      for (const s of steps) {
        const r = ctx.run('git', s, { env });
        if (r.status !== 0) throw new Error(`${s[0]}: ${r.stderr.trim()}`);
      }
      const tree = ctx.run('git', ['write-tree'], { env });
      if (tree.status !== 0) throw new Error(`write-tree: ${tree.stderr.trim()}`);
      const prev = ctx.run('git', ['rev-parse', '--verify', '--quiet', syncRef]);
      const rev = (name: string): string => ctx.run('git', ['rev-parse', name]).stdout.trim();
      // A retry with nothing new must not force-push an identical commit every tick.
      const unchanged =
        prev.status === 0 &&
        rev(`${syncRef}^{tree}`) === tree.stdout.trim() &&
        rev(`${syncRef}^`) === rev('refs/remotes/origin/main');
      let sha = prev.stdout.trim();
      if (!unchanged) {
        const commit = ctx.run(
          'git',
          [
            'commit-tree',
            tree.stdout.trim(),
            '-p',
            'refs/remotes/origin/main',
            '-m',
            'chore(decisions): sync decision catalog event log (AISDLC-546)',
          ],
          { env },
        );
        if (commit.status !== 0) throw new Error(`commit-tree: ${commit.stderr.trim()}`);
        sha = commit.stdout.trim();

        const lease =
          prev.status === 0
            ? `--force-with-lease=refs/heads/${DECISIONS_SYNC_BRANCH}:${prev.stdout.trim()}`
            : `--force-with-lease=refs/heads/${DECISIONS_SYNC_BRANCH}:`;
        const push = ctx.run('git', [
          'push',
          '--no-verify',
          '--quiet',
          lease,
          'origin',
          `${sha}:refs/heads/${DECISIONS_SYNC_BRANCH}`,
        ]);
        if (push.status !== 0) throw new Error(`push: ${push.stderr.trim()}`);
      }

      const pr = openSyncPr(ctx, (opts.now ?? clockNow)(), warn);
      return { persisted: true, commit: sha, ...pr };
    } finally {
      rmSync(idx, { force: true });
    }
  } catch (err) {
    warn(
      `[decisions] WARN: could not persist decision log to the remote (${(err as Error).message}); kept locally`,
    );
    return { persisted: false, reason: (err as Error).message };
  }
}

interface SyncPrState {
  lastOpenedAt?: string;
  day?: string;
  count?: number;
  escalatedDay?: string;
}

function syncStatePath(ctx: Ctx): string | undefined {
  const r = ctx.run('git', ['rev-parse', '--git-common-dir']);
  const dir = r.stdout.trim();
  if (r.status !== 0 || !dir) return undefined;
  return join(isAbsolute(dir) ? dir : resolve(ctx.root, dir), 'decisions-sync-state.json');
}

function readSyncState(file: string | undefined): SyncPrState {
  if (!file) return {};
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return v && typeof v === 'object' ? (v as SyncPrState) : {};
  } catch {
    return {};
  }
}

function writeSyncState(file: string | undefined, state: SyncPrState): void {
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state) + '\n', 'utf8');
}

/** Why no sync pull request may be opened now: inside the gap, or at the daily ceiling. */
function syncPrLimit(
  ctx: Ctx,
  now: Date,
): { kind: 'gap' | 'ceiling'; reason: string; max: number } | undefined {
  const limits = resolveSyncPrLimits(loadDecisionsConfig({ workDir: ctx.root }));
  const state = readSyncState(syncStatePath(ctx));
  const last = state.lastOpenedAt ? Date.parse(state.lastOpenedAt) : Number.NaN;
  const max = limits.maxPerDay;
  if (Number.isFinite(last) && now.getTime() - last < limits.minIntervalMinutes * 60_000) {
    return {
      kind: 'gap',
      max,
      reason: `inside the ${limits.minIntervalMinutes} minute gap between sync pull requests`,
    };
  }
  const count = state.day === now.toISOString().slice(0, 10) ? (state.count ?? 0) : 0;
  if (count >= max) {
    return { kind: 'ceiling', max, reason: `daily ceiling of ${max} sync pull requests reached` };
  }
  return undefined;
}

const ghFailure = (cmd: string, r: RunResult): string =>
  `${cmd} failed (exit ${String(r.status)}: ${r.stderr.trim().slice(0, 200)})`;

const CEILING_MESSAGE_RE = /^decisions sync pull request ceiling of \d+ per day reached on /;

/**
 * AISDLC-1893: a new sync pull request means the sync resumed, so close the ceiling escalations. The sync
 * may now run from another worktree than the one that wrote the file, so the main checkout's board counts too.
 */
function answerCeilingEscalations(
  ctx: Ctx,
  prUrl: string,
  now: Date,
  warn: (m: string) => void,
): void {
  try {
    const roots = new Set([ctx.root]);
    const stateFile = syncStatePath(ctx);
    // The state file sits in the git common dir, whose parent is the main checkout.
    if (stateFile) roots.add(dirname(dirname(stateFile)));
    const pr = /\/pull\/(\d+)/.exec(prUrl)?.[1];
    const reason = `decisions sync resumed with pull request ${pr ? `#${pr}` : prUrl}`;
    for (const root of roots) {
      answerEscalationFiles(
        join(root, DEFAULT_BOARD_DIR),
        'decisions-sync',
        CEILING_MESSAGE_RE,
        reason,
        now,
      );
    }
  } catch (err) {
    warn(
      `[decisions] WARN: could not close the sync ceiling escalation (${(err as Error).message})`,
    );
  }
}

/**
 * AISDLC-1344: spacing and a daily ceiling on opening sync pull requests. Events written inside
 * the gap stay on the branch and ride in the next pull request. At the ceiling one escalation
 * file per day is written for the planner.
 */
function openSyncPr(
  ctx: Ctx,
  now: Date,
  warn: (m: string) => void,
): { prUrl?: string; reason?: string } {
  const existing = ctx.run('gh', [
    'pr',
    'list',
    '--head',
    DECISIONS_SYNC_BRANCH,
    '--state',
    'open',
    '--json',
    'url',
    '--jq',
    '.[0].url',
  ]);
  // gh missing / unauthenticated: the branch push stands, the reason is reported.
  if (existing.status !== 0) return { reason: ghFailure('gh pr list', existing) };
  if (existing.stdout.trim()) return { prUrl: existing.stdout.trim() };

  const config = loadDecisionsConfig({ workDir: ctx.root });
  const stateFile = syncStatePath(ctx);
  const state = readSyncState(stateFile);
  const day = now.toISOString().slice(0, 10);
  const count = state.day === day ? (state.count ?? 0) : 0;
  const limit = syncPrLimit(ctx, now);
  if (limit) {
    // Inside the gap the branch holds the events for the next pull request.
    if (limit.kind === 'ceiling' && state.escalatedDay !== day) {
      const message = `decisions sync pull request ceiling of ${limit.max} per day reached on ${day}; no further sync pull requests are opened today, events stay on ${DECISIONS_SYNC_BRANCH}`;
      try {
        writeEscalationFile({
          boardDir: join(ctx.root, DEFAULT_BOARD_DIR),
          taskId: 'decisions-sync',
          message,
          now,
          run: (cmd, args) => ctx.run(cmd, [...args]),
        });
        writeSyncState(stateFile, { ...state, escalatedDay: day });
      } catch (err) {
        warn(
          `[decisions] WARN: could not write the sync ceiling escalation (${(err as Error).message})`,
        );
      }
    }
    return { reason: limit.reason };
  }
  const created = ctx.run('gh', [
    'pr',
    'create',
    ...(config.syncPrDraft === true ? ['--draft'] : []),
    '--base',
    'main',
    '--head',
    DECISIONS_SYNC_BRANCH,
    '--title',
    'chore(decisions): sync decision catalog event log',
    '--body',
    'Automated by `cli-decisions` (AISDLC-546). Persists Decision Catalog events (append-only, attestation-exempt `.ai-sdlc/_decisions/`) so a Pattern-C parent reset cannot lose them or reuse a DEC number.',
  ]);
  if (created.status !== 0) return { reason: ghFailure('gh pr create', created) };
  writeSyncState(stateFile, {
    lastOpenedAt: now.toISOString(),
    day,
    count: count + 1,
    ...(state.escalatedDay ? { escalatedDay: state.escalatedDay } : {}),
  });
  const prUrl = created.stdout.trim();
  if (prUrl) answerCeilingEscalations(ctx, prUrl, now, warn);
  return prUrl ? { prUrl } : { reason: 'gh pr create printed no url' };
}

/**
 * AISDLC-1653: why the dispatch tick should run the sync again, or undefined. Reads local refs only:
 * a local event file on neither origin/main nor the sync branch, or a sync branch ahead of main with
 * no open pull request (unless the gap or the ceiling forbids opening one now).
 */
export function pendingDecisionSync(
  opts: DurableOpts & { openBranches?: ReadonlySet<string> },
): string | undefined {
  if (isRemotePersistDisabled(opts.env) || isUntrustedProcess()) return undefined;
  const ctx = makeCtx(opts);
  if (!ctx) return undefined;
  const namesAt = (ref: string): Set<string> | undefined => {
    const r = ctx.run('git', ['ls-tree', '-r', '--name-only', ref, '--', ctx.eventsRel]);
    return r.status === 0 ? new Set(lines(r.stdout).map((p) => basename(p))) : undefined;
  };
  const main = namesAt('refs/remotes/origin/main');
  if (!main) return undefined;
  const sync = namesAt(`refs/remotes/origin/${DECISIONS_SYNC_BRANCH}`) ?? new Set<string>();
  const dir = resolveEventsDir(opts.workDir);
  const local = (existsSync(dir) ? readdirSync(dir) : []).filter((name) => {
    if (!name.endsWith('.json') || main.has(name) || sync.has(name)) return false;
    // A file the sync would drop must not make every tick retry.
    const line = readFileSync(join(dir, name), 'utf8').trim();
    return (
      isValidEventLine(line) &&
      isCanonicalEventFileName(name, JSON.parse(line) as DecisionEvent, line)
    );
  });
  if (local.length > 0) return `${local.length} local event file(s) not pushed`;
  if (![...sync].some((name) => !main.has(name))) return undefined;
  if (opts.openBranches?.has(DECISIONS_SYNC_BRANCH)) return undefined;
  const now = (opts.now ?? clockNow)();
  const limit = syncPrLimit(ctx, now);
  // At the ceiling, one more call is due only while the day's escalation is not yet written.
  const escalated =
    readSyncState(syncStatePath(ctx)).escalatedDay === now.toISOString().slice(0, 10);
  if (limit && (limit.kind === 'gap' || escalated)) return undefined;
  return `${DECISIONS_SYNC_BRANCH} is ahead of main with no open pull request`;
}
