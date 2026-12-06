/**
 * AISDLC-719 — two pull requests that each record a decision must merge without
 * a text conflict. Real git repos in mkdtemp directories; `gh` is injected (no network).
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appendDecisionEvent,
  eventContentHash,
  eventFileName,
  isPlausibleEventTs,
  makeDecisionOpenedEvent,
  makeOperatorAnsweredEvent,
  migrateLegacyEventLog,
  readDecisionEvents,
  resolveEventLogPath,
  resolveEventsDir,
} from './event-log.js';
import { defaultRunner, nextDecisionIdDurable, type GitRunner } from './remote-persist.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

const gitStatus = (cwd: string, ...args: string[]): number => {
  try {
    git(cwd, ...args);
    return 0;
  } catch (e) {
    return (e as { status?: number }).status ?? 1;
  }
};

const ev = (id: string, iso: string, summary = `s ${id}`) =>
  makeDecisionOpenedEvent({
    by: 'test-author',
    decisionId: id,
    source: 'ad-hoc',
    scope: 't',
    summary,
    reversible: true,
    options: [{ id: 'a', description: 'a' }],
    now: new Date(iso),
  });

let root: string;
const mkRepo = (name: string): string => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t.invalid');
  git(dir, 'config', 'user.name', 't');
  mkdirSync(join(dir, '.ai-sdlc', '_decisions'), { recursive: true });
  writeFileSync(join(dir, 'README.md'), 'x');
  return dir;
};
const commitAll = (dir: string, msg: string): void => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-m', msg);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dec-merge-'));
});
afterEach(() => {
  removeFixtureDir(root);
});

/** Build a repo with a base commit and branches a/b each adding one decision via the writer. */
function twoBranchRepo(name: string): string {
  const dir = mkRepo(name);
  appendDecisionEvent(ev('DEC-0001', '2026-01-01T00:00:00.000Z'), { workDir: dir });
  commitAll(dir, 'base');
  git(dir, 'checkout', '-b', 'a');
  appendDecisionEvent(ev('DEC-0002', '2026-01-02T00:00:00.000Z'), { workDir: dir });
  commitAll(dir, 'a');
  git(dir, 'checkout', 'main');
  git(dir, 'checkout', '-b', 'b');
  appendDecisionEvent(ev('DEC-0003', '2026-01-03T00:00:00.000Z'), { workDir: dir });
  commitAll(dir, 'b');
  return dir;
}

describe('per-event files merge cleanly (AISDLC-719 AC5)', () => {
  it.each([
    ['a', 'b'],
    ['b', 'a'],
  ])('merging %s then %s has no conflict and keeps both decisions', (first, second) => {
    const dir = twoBranchRepo(`order-${first}${second}`);
    git(dir, 'checkout', first);
    expect(gitStatus(dir, 'merge', '--no-edit', second)).toBe(0);
    const ids = readDecisionEvents({ workDir: dir }).events.map((e) => e.decisionId);
    // Deterministic total order (timestamp-sorted file names), independent of merge order.
    expect(ids).toEqual(['DEC-0001', 'DEC-0002', 'DEC-0003']);
  });

  it('control: the legacy single events.jsonl append on two branches conflicts', () => {
    const dir = mkRepo('legacy');
    const file = resolveEventLogPath(dir);
    writeFileSync(file, JSON.stringify(ev('DEC-0001', '2026-01-01T00:00:00.000Z')) + '\n');
    commitAll(dir, 'base');
    git(dir, 'checkout', '-b', 'a');
    appendFileSync(file, JSON.stringify(ev('DEC-0002', '2026-01-02T00:00:00.000Z')) + '\n');
    commitAll(dir, 'a');
    git(dir, 'checkout', 'main');
    git(dir, 'checkout', '-b', 'b');
    appendFileSync(file, JSON.stringify(ev('DEC-0003', '2026-01-03T00:00:00.000Z')) + '\n');
    commitAll(dir, 'b');
    expect(gitStatus(dir, 'merge', '--no-edit', 'a')).not.toBe(0);
  });
});

describe('reading both layouts together', () => {
  it('returns legacy events then per-event files, deduped', () => {
    const dir = mkRepo('both');
    writeFileSync(
      resolveEventLogPath(dir),
      JSON.stringify(ev('DEC-0001', '2026-01-01T00:00:00.000Z')) + '\n',
    );
    const e2 = ev('DEC-0002', '2026-01-02T00:00:00.000Z');
    appendDecisionEvent(e2, { workDir: dir });
    // Same event also present in the legacy file: must be counted once.
    appendFileSync(resolveEventLogPath(dir), JSON.stringify(e2) + '\n');
    const ids = readDecisionEvents({ workDir: dir }).events.map((e) => e.decisionId);
    expect(ids).toEqual(['DEC-0001', 'DEC-0002']);
  });

  it('skips a per-event file whose name hash is not its content hash', () => {
    const dir = mkRepo('forged-name');
    appendDecisionEvent(ev('DEC-0001', '2026-01-01T00:00:00.000Z'), { workDir: dir });
    const events = resolveEventsDir(dir);
    const name = readdirSync(events)[0]!;
    // Same bytes under a far-future prefix and the wrong hash: a forged name would pin ordering.
    writeFileSync(
      join(
        events,
        name
          .replace(/^[^_]+/, '9999-12-31T00-00-00.000Z')
          .replace(/[0-9a-f]{12}\.json$/, 'ffffffffffff.json'),
      ),
      JSON.stringify(ev('DEC-0002', '2026-01-02T00:00:00.000Z')) + '\n',
    );
    writeFileSync(
      join(events, 'unhashed.json'),
      JSON.stringify(ev('DEC-0003', '2026-01-03T00:00:00.000Z')) + '\n',
    );
    const r = readDecisionEvents({ workDir: dir });
    expect(r.events.map((e) => e.decisionId)).toEqual(['DEC-0001']);
    expect(r.skipped).toBe(2);
  });
});

describe('file names cannot pin event order', () => {
  it('skips a file whose prefix is forged even though its hash is correct', () => {
    const dir = mkRepo('forged-prefix');
    appendDecisionEvent(ev('DEC-0001', '2026-01-01T00:00:00.000Z'), { workDir: dir });
    const events = resolveEventsDir(dir);
    const e2 = ev('DEC-0002', '2026-01-02T00:00:00.000Z');
    const line = JSON.stringify(e2);
    const real = eventFileName(e2, line);
    writeFileSync(join(events, real.replace(/^[^_]+/, '~')), line + '\n');
    const r = readDecisionEvents({ workDir: dir });
    expect(r.events.map((e) => e.decisionId)).toEqual(['DEC-0001']);
    expect(r.skipped).toBe(1);
  });

  it('skips an event with a far-future or non-ISO ts, under its own correct name', () => {
    const dir = mkRepo('future-ts');
    appendDecisionEvent(ev('DEC-0001', '2026-01-01T00:00:00.000Z'), { workDir: dir });
    const events = resolveEventsDir(dir);
    for (const [id, ts] of [
      ['DEC-0002', '9999-12-31T00:00:00.000Z'],
      ['DEC-0003', 'zzzz'],
      ['DEC-0004', '2026-01-01'],
    ] as const) {
      const e = ev(id, '2026-01-01T00:00:00.000Z');
      e.ts = ts;
      const line = JSON.stringify(e);
      writeFileSync(
        join(events, `${ts}__${id}__${e.type}__${eventContentHash(line)}.json`),
        line + '\n',
      );
    }
    const r = readDecisionEvents({ workDir: dir });
    expect(r.events.map((e) => e.decisionId)).toEqual(['DEC-0001']);
    expect(r.skipped).toBe(3);
  });

  it('accepts migrated 0-legacy names only in their exact form', () => {
    const dir = mkRepo('legacy-names');
    const e = ev('DEC-0001', '2026-01-01T00:00:00.000Z');
    const line = JSON.stringify(e);
    const events = resolveEventsDir(dir);
    mkdirSync(events, { recursive: true });
    const h = eventContentHash(line);
    writeFileSync(join(events, `0-legacy-000001__DEC-0001__${e.type}__${h}.json`), line + '\n');
    writeFileSync(join(events, `0-legacy-000002__DEC-0009__${e.type}__${h}.json`), line + '\n');
    const r = readDecisionEvents({ workDir: dir });
    expect(r.events).toHaveLength(1);
    expect(r.skipped).toBe(1);
  });
});

describe('per-event files are protected from reformatting', () => {
  it('.prettierignore keeps prettier off the events directory', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const ignored = readFileSync(join(root, '.prettierignore'), 'utf8').split('\n');
    expect(ignored).toContain('.ai-sdlc/_decisions/events/');
  });

  it('rejects a ts without millisecond precision, which would sort out of time order', () => {
    expect(isPlausibleEventTs('2026-01-01T00:00:00.000Z')).toBe(true);
    expect(isPlausibleEventTs('2026-01-01T00:00:00Z')).toBe(false);
    expect(isPlausibleEventTs('2026-01-01T00:00:00.5Z')).toBe(false);
    expect(
      isPlausibleEventTs(
        '2026-01-01T00:00:00.000Z',
        Date.parse('2026-01-01T00:00:00.000Z') - 10 * 60_000,
      ),
    ).toBe(false);
  });
});

describe('migrateLegacyEventLog', () => {
  const seed = (dir: string): void => {
    const lines = [
      ev('DEC-0001', '2026-03-01T00:00:00.000Z'),
      ev('DEC-0002', '2026-02-01T00:00:00.000Z'), // non-monotonic ts on purpose
      makeOperatorAnsweredEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        chosenOptionId: 'a',
        now: new Date('2026-01-15T00:00:00.000Z'),
      }),
    ].map((e) => JSON.stringify(e));
    writeFileSync(resolveEventLogPath(dir), lines.join('\n') + '\n');
  };

  it('keeps ids, history and order; is idempotent; removes the legacy file', () => {
    const dir = mkRepo('migrate');
    seed(dir);
    const before = readDecisionEvents({ workDir: dir }).events;
    const r1 = migrateLegacyEventLog({ workDir: dir });
    expect(r1).toEqual({ migrated: 3, skipped: 0, removedLegacy: true });
    expect(existsSync(resolveEventLogPath(dir))).toBe(false);
    expect(readDecisionEvents({ workDir: dir }).events).toEqual(before);
    const names = readdirSync(resolveEventsDir(dir)).sort();
    expect(names).toHaveLength(3);

    const r2 = migrateLegacyEventLog({ workDir: dir });
    expect(r2).toEqual({ migrated: 0, skipped: 0, removedLegacy: false });
    expect(readdirSync(resolveEventsDir(dir)).sort()).toEqual(names);
  });

  it('keeps events.jsonl when a line could not be migrated', () => {
    const dir = mkRepo('migrate-bad');
    seed(dir);
    appendFileSync(resolveEventLogPath(dir), 'not json\n');
    const r = migrateLegacyEventLog({ workDir: dir });
    expect(r.migrated).toBe(3);
    expect(r.skipped).toBe(1);
    expect(r.removedLegacy).toBe(false);
    expect(existsSync(resolveEventLogPath(dir))).toBe(true);
    // Re-running neither duplicates nor loses anything.
    const again = migrateLegacyEventLog({ workDir: dir });
    expect(again.migrated).toBe(0);
    expect(readDecisionEvents({ workDir: dir }).events).toHaveLength(3);
  });
});

describe('open-PR id reservation', () => {
  it('nextDecisionIdDurable skips an id carried by an open PR per-event file', () => {
    const origin = join(root, 'origin.git');
    git(root, 'init', '--bare', '-b', 'main', origin);
    git(root, 'clone', origin, join(root, 'parent'));
    const parent = join(root, 'parent');
    git(parent, 'config', 'user.email', 't@t.invalid');
    git(parent, 'config', 'user.name', 't');
    writeFileSync(join(parent, 'README.md'), 'x');
    git(parent, 'add', '.');
    git(parent, 'commit', '-m', 'init');
    git(parent, 'push', '-u', 'origin', 'HEAD:main');
    appendDecisionEvent(ev('DEC-0001', '2026-01-01T00:00:00.000Z'), { workDir: parent });

    let prPaths = '';
    let cross = false;
    let ghStatus = 0;
    const prJson = (): string =>
      JSON.stringify([
        {
          isCrossRepository: cross,
          files: prPaths
            .split('\n')
            .filter(Boolean)
            .map((path) => ({ path })),
        },
      ]);
    const runner: GitRunner = (cmd, args, opts) => {
      if (cmd === 'gh') return { status: ghStatus, stdout: prJson(), stderr: '' };
      return defaultRunner(cmd, args, opts);
    };

    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0002');

    prPaths =
      '.ai-sdlc/_decisions/events/2026-01-05T00-00-00.000Z__DEC-0002__decision-opened__abcdef012345.json\n' +
      'unrelated/file.ts\n';
    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0003');

    // A cross-repo (fork) PR never reserves an id.
    cross = true;
    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0002');

    // An over-long digit id is ignored (no throw, no Infinity).
    cross = false;
    prPaths = `.ai-sdlc/_decisions/events/x__DEC-${'9'.repeat(400)}__y.json\n`;
    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0002');

    // A six-digit id in a PR path is ignored, so it cannot walk the allocator to the cap.
    prPaths = '.ai-sdlc/_decisions/events/x__DEC-999999__y.json\n';
    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0002');

    // A failing gh falls back to the empty set.
    prPaths = '.ai-sdlc/_decisions/events/x__DEC-0007__y.json\n';
    ghStatus = 1;
    expect(nextDecisionIdDurable({ workDir: parent, runner })).toBe('DEC-0002');

    // A consumed id at the top of the space is refused, never re-issued.
    ghStatus = 0;
    prPaths = '';
    appendDecisionEvent(ev('DEC-999999', '2026-01-02T00:00:00.000Z'), { workDir: parent });
    expect(() => nextDecisionIdDurable({ workDir: parent, runner })).toThrow(/exhausted/);
  });
});

describe('eventFileName ts hardening', () => {
  it('rejects a ts carrying path characters', () => {
    const good = ev('DEC-0001', '2026-01-01T00:00:00.000Z');
    expect(eventFileName(good)).toMatch(/^2026-01-01T00-00-00\.000Z__DEC-0001__/);
    for (const bad of ['../x', 'a/b', 'a\\b']) {
      expect(() => eventFileName({ ...good, ts: bad })).toThrow(/path characters/);
    }
  });
});
