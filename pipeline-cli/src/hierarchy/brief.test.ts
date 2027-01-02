/**
 * Tests for dispatch brief generation. Synthetic task trees under a temp dir;
 * tmux is a fake runner and the notify sender is injected.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runHierarchyCli } from '../cli/hierarchy.js';
import {
  briefMessage,
  createTmuxBriefSender,
  generateBrief,
  GROUP_PATTERN,
  MAX_BRIEF_BYTES,
  MAX_BRIEF_ENTRIES,
  isTrustSensitivePath,
  notifyDispatch,
  parseBrief,
  planBrief,
  renderBrief,
  renderBriefBlock,
  writeRoster,
  type BriefSender,
  type BriefTask,
  type CommandRunner,
  type HierarchyDeps,
  type RosterEntry,
} from './index.js';
import { writeAutoBrief } from './auto-brief.js';
import { runDispatchTick } from './dispatch-loop.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const NOW = new Date('2026-09-30T12:00:00.000Z');
const RFC = 'spec/rfcs/RFC-0099-demo.md';

let tmp: string;
let logs: string[];
let deps: HierarchyDeps;

function task(
  dir: 'tasks' | 'completed',
  id: string,
  opts: {
    deps?: string[];
    refs?: string[];
    creates?: string[];
    dispatchable?: boolean;
    status?: string;
    priority?: string;
    title?: string;
  } = {},
): void {
  const fm = [
    '---',
    `id: ${id}`,
    `title: ${opts.title ?? `Task ${id}`}`,
    `status: ${opts.status ?? (dir === 'completed' ? 'Done' : 'To Do')}`,
    `priority: ${opts.priority ?? 'medium'}`,
    'dependencies:',
    ...(opts.deps ?? []).map((d) => `  - ${d}`),
    'references:',
    ...(opts.refs ?? []).map((r) => `  - ${r}`),
    ...(opts.creates ? ['creates:', ...opts.creates.map((r) => `  - ${r}`)] : []),
    ...(opts.dispatchable === false ? ['dispatchable: false'] : []),
    '---',
    '',
    'body',
    '',
  ].join('\n');
  mkdirSync(path.join(tmp, 'backlog', dir), { recursive: true });
  writeFileSync(path.join(tmp, 'backlog', dir, `${id.toLowerCase()} - t.md`), fm);
}

function seedSixTasks(): void {
  task('completed', 'DEMO-0');
  task('tasks', 'DEMO-1', { deps: ['DEMO-0'], refs: [RFC, 'pkg/src/generated-schemas.ts'] });
  task('tasks', 'DEMO-2', { deps: ['DEMO-1'], refs: [RFC, 'reference/src/index.ts'] });
  task('tasks', 'DEMO-3', { deps: ['DEMO-1'], refs: [RFC, 'pkg/src/shared.ts'] });
  task('tasks', 'DEMO-4', {
    deps: ['DEMO-2', 'DEMO-3'],
    refs: [RFC, 'pkg/src/shared.ts', 'ai-sdlc-plugin/hooks/guard.js'],
  });
  task('tasks', 'DEMO-5', {
    refs: [RFC, '.github/workflows/ci.yml'],
    dispatchable: false,
  });
  task('tasks', 'DEMO-6', { deps: ['DEMO-5', 'EXT-9'], refs: [RFC, 'pkg/src/events.ts'] });
  task('tasks', 'EXT-9', { refs: ['pkg/other.ts'] });
}

function rosterEntry(over: Partial<RosterEntry>): RosterEntry {
  return {
    role: 'operator-dispatch',
    name: 'operator-dispatch',
    tmuxSession: 'ai-sdlc-hierarchy',
    tmuxWindow: 'operator-dispatch',
    paneId: '%7',
    pid: 1,
    model: 'opus',
    permissionMode: 'acceptEdits',
    startedAt: NOW.toISOString(),
    status: 'running',
    ...over,
  };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'brief-'));
  logs = [];
  deps = {
    run: () => ({ status: 1, stdout: '', stderr: 'no tmux in tests' }),
    boardDir: path.join(tmp, '.ai-sdlc', 'dispatch'),
    cwd: tmp,
    registryDir: path.join(tmp, 'sessions'),
    settingsFiles: [],
    userSettingsFile: path.join(tmp, 'settings.json'),
    resources: () => ({ availableBytes: null, loadAvg1: 0, cpus: 1 }),
    env: {},
    now: () => NOW,
    sleep: async () => {},
    log: (l) => logs.push(l),
    attach: () => 0,
    claudeBin: 'claude',
    pollAttempts: 1,
    pollIntervalMs: 1,
  };
  seedSixTasks();
});

afterEach(() => removeFixtureDir(tmp));

function brief(sel: { tasks?: string; rfc?: string }, extra: { force?: boolean } = {}) {
  return generateBrief({ ...sel, ...extra }, deps);
}

describe('waves and external prerequisites', () => {
  it('derives waves from the chain and lists out-of-set prerequisites', () => {
    const { plan } = brief({ rfc: 'RFC-0099' });
    const wave = Object.fromEntries(plan.entries.map((e) => [e.task, e.wave]));
    expect(wave).toEqual({ 'DEMO-1': 1, 'DEMO-2': 2, 'DEMO-3': 2, 'DEMO-4': 3, 'DEMO-6': 1 });
    expect(plan.entries.find((e) => e.task === 'DEMO-4')?.after).toEqual(['DEMO-2', 'DEMO-3']);
    // DEMO-0 is completed: not a prerequisite. EXT-9 is open and outside the set.
    expect(plan.external.map((x) => x.prerequisite).sort()).toEqual(['DEMO-5', 'EXT-9']);
    // after is the union of the task file's open dependencies, in or out of the set.
    expect(plan.entries.find((e) => e.task === 'DEMO-6')?.after).toEqual(['DEMO-5', 'EXT-9']);
  });

  it('reports an unknown dependency as not found', () => {
    const plan = planBrief([{ ...base('AB-1'), dependencies: ['NOPE-1'] }], () => undefined);
    expect(plan.external[0]?.reason).toMatch(/not found/);
  });

  it('rejects a dependency cycle', () => {
    expect(() =>
      planBrief(
        [
          { ...base('AB-1'), dependencies: ['AB-2'] },
          { ...base('AB-2'), dependencies: ['AB-1'] },
        ],
        () => true,
      ),
    ).toThrow(/cycle/);
  });
});

function base(id: string): BriefTask {
  return {
    id,
    title: id,
    priority: 'high',
    dependencies: [],
    references: [],
    dispatchable: true,
  };
}

describe('sequence groups', () => {
  it('groups shared files and uses the fixed names for the well-known surfaces', () => {
    const { plan } = brief({ rfc: 'RFC-0099' });
    const group = Object.fromEntries(plan.entries.map((e) => [e.task, e.sequenceGroup]));
    expect(group['DEMO-1']).toBe('schema-regen');
    expect(group['DEMO-2']).toBe('root-barrel');
    expect(group['DEMO-6']).toBe('events');
    expect(group['DEMO-3']).toBe('shared.ts');
    expect(group['DEMO-4']).toBe('shared.ts');
  });

  it('treats a creates: deliverable as a reference for sequencing', () => {
    task('tasks', 'CR-1', { refs: ['x/new-file.ts'] });
    task('tasks', 'CR-2', { creates: ['x/new-file.ts'] });
    const { plan } = brief({ tasks: 'CR-1,CR-2' });
    const g = Object.fromEntries(plan.entries.map((e) => [e.task, e.sequenceGroup]));
    expect(g['CR-1']).toBe('new-file.ts');
    expect(g['CR-2']).toBe('new-file.ts');
  });

  it('prefers a fixed name over a more widely shared file and notes the overlap', () => {
    const plan = planBrief(
      [
        { ...base('AB-1'), references: ['x/shared.ts', 'y/events.ts'] },
        { ...base('AB-2'), references: ['x/shared.ts'] },
      ],
      () => true,
    );
    expect(plan.entries[0]?.sequenceGroup).toBe('events');
    expect(plan.secondaryOverlaps).toEqual([{ task: 'AB-1', file: 'x/shared.ts' }]);
    expect(plan.entries[1]?.sequenceGroup).toBe('shared.ts');
  });

  it('gives a file referenced by a single task no group', () => {
    const plan = planBrief([{ ...base('AB-1'), references: ['only/here.ts', RFC] }], () => true);
    expect(plan.entries[0]?.sequenceGroup).toBeUndefined();
  });
});

describe('flags', () => {
  it('lists a non-dispatchable task under do-not-dispatch and keeps it out of the YAML', () => {
    const { file, plan } = brief({ rfc: 'RFC-0099' });
    const md = readFileSync(file, 'utf-8');
    expect(plan.doNotDispatch).toEqual(['DEMO-5']);
    const section = md.split('## Do not dispatch')[1]!.split('## ')[0]!;
    expect(section).toContain('DEMO-5');
    expect(parseBrief(md).entries.map((e) => e.task)).not.toContain('DEMO-5');
  });

  it('lists hook and workflow references as trust-sensitive', () => {
    const { file } = brief({ rfc: 'RFC-0099' });
    const section = readFileSync(file, 'utf-8').split('## Trust-sensitive')[1]!.split('## ')[0]!;
    expect(section).toContain('DEMO-4');
    expect(section).toContain('ai-sdlc-plugin/hooks/guard.js');
    expect(section).toContain('DEMO-5');
    expect(section).not.toContain('DEMO-2');
  });

  it('classifies trust-sensitive paths', () => {
    for (const p of [
      'hooks/a.sh',
      'x/enforce-hook.js',
      '.github/workflows/ci.yml',
      'docs/governance/x.md',
      'ai-sdlc-plugin/commands/execute.md',
    ]) {
      expect(isTrustSensitivePath(p)).toBe(true);
    }
    expect(isTrustSensitivePath('ai-sdlc-plugin/commands/planner.md')).toBe(false);
  });
});

describe('brief file and contract with the ingester', () => {
  it('round-trips through parseBrief with the generator values and names the sessions', () => {
    writeRoster(deps.boardDir, {
      schemaVersion: 'v1',
      sessions: [
        rosterEntry({ role: 'planner', name: 'planner', tmuxWindow: 'planner', paneId: '%1' }),
        rosterEntry({}),
      ],
    });
    const { file, plan } = brief({ rfc: 'RFC-0099' });
    expect(file).toBe(path.join(deps.boardDir, 'briefs-draft', 'rfc-0099.md'));
    const md = readFileSync(file, 'utf-8');
    expect(md).toContain('Planner session: `planner`');
    expect(md).toContain('Dispatch session: `operator-dispatch`');
    expect(parseBrief(md).entries).toEqual(plan.entries);
  });

  it('handles --tasks, skips completed tasks and refuses to overwrite without force', () => {
    const r = brief({ tasks: 'DEMO-0,DEMO-1,DEMO-1,DEMO-2' });
    expect(r.file).toMatch(/tasks-demo-0-plus-2\.md$/);
    expect(r.plan.entries.map((e) => e.task)).toEqual(['DEMO-1', 'DEMO-2']);
    expect(logs.join('\n')).toMatch(/DEMO-0 is already completed/);
    expect(() => brief({ tasks: 'DEMO-0,DEMO-1,DEMO-1,DEMO-2' })).toThrow(/--force/);
    expect(() => brief({ tasks: 'DEMO-0,DEMO-1,DEMO-1,DEMO-2' }, { force: true })).not.toThrow();
  });

  it('keeps the slug of the full --tasks list when a listed task is done', () => {
    const r = brief({ tasks: 'DEMO-0,DEMO-1,DEMO-2' });
    expect(path.basename(r.file)).toBe('tasks-demo-0-plus-2.md');
    const again = generateBrief({ tasks: 'DEMO-0,DEMO-1,DEMO-2', publish: true }, deps);
    expect(again.file).toBe(path.join(deps.boardDir, 'briefs', 'tasks-demo-0-plus-2.md'));
    expect(again.reused).toBe(true);
    expect(readdirSync(path.dirname(again.file))).toEqual(['tasks-demo-0-plus-2.md']);
    expect(readdirSync(path.dirname(r.file))).toEqual([]);
  });

  it('keeps every open dependency in a regenerated after list', () => {
    const r = brief({ tasks: 'DEMO-4,DEMO-6' });
    const e = (id: string) => r.plan.entries.find((x) => x.task === id)?.after;
    expect(e('DEMO-4')).toEqual(['DEMO-2', 'DEMO-3']);
    expect(e('DEMO-6')).toEqual(['DEMO-5', 'EXT-9']);
  });

  it('keeps an edited brief when asked to notify', () => {
    const first = brief({ tasks: 'DEMO-1' });
    const edited = `${readFileSync(first.file, 'utf-8')}edited by the planner\n`;
    writeFileSync(first.file, edited);
    const published = generateBrief({ tasks: 'DEMO-1', publish: true }, deps);
    expect(published.reused).toBe(true);
    expect(readFileSync(published.file, 'utf-8')).toBe(edited);
    const again = generateBrief({ tasks: 'DEMO-1', publish: true }, deps);
    expect(again.reused).toBe(true);
    expect(readFileSync(again.file, 'utf-8')).toBe(edited);
  });

  it('uses a single-task slug and warns when the roster has no sessions', () => {
    const r = brief({ tasks: 'demo-3' });
    expect(r.file).toMatch(/tasks-demo-3\.md$/);
    expect(readFileSync(r.file, 'utf-8')).toContain('not in the roster');
  });

  it('honours --out relative to the working directory', () => {
    const r = generateBrief({ tasks: 'DEMO-1', out: 'sub/mine.md' }, deps);
    expect(r.file).toBe(path.join(tmp, 'sub', 'mine.md'));
  });

  it('rejects bad selections', () => {
    expect(() => brief({})).toThrow(/exactly one/);
    expect(() => brief({ tasks: 'DEMO-1', rfc: 'RFC-0099' })).toThrow(/exactly one/);
    expect(() => brief({ rfc: 'RFC-9' })).toThrow(/invalid --rfc/);
    expect(() => brief({ rfc: 'RFC-0500' })).toThrow(/no open task/);
    expect(() => brief({ tasks: ' , ' })).toThrow(/at least one/);
    expect(() => brief({ tasks: 'bad id' })).toThrow(/invalid task id/);
    expect(() => brief({ tasks: 'DEMO-77' })).toThrow(/not found/);
    expect(() => brief({ tasks: 'DEMO-0' })).toThrow(/already completed/);
  });

  it('ignores roster entries that fail validation', () => {
    mkdirSync(deps.boardDir, { recursive: true });
    writeFileSync(
      path.join(deps.boardDir, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [rosterEntry({ tmuxSession: 'someone-elses' })],
      }),
    );
    const r = brief({ tasks: 'DEMO-1' });
    expect(r.dispatch).toBeUndefined();
    expect(logs.join('\n')).toMatch(/ignored/);
  });
});

describe('parseBrief', () => {
  const entries = [
    { task: 'AB-1', after: [], wave: 1 },
    { task: 'AB-2', after: ['AB-1'], sequenceGroup: 'g', wave: 2, priority: 1 },
  ];

  it('round-trips rendered entries', () => {
    expect(parseBrief(`# t\n\n${renderBriefBlock(entries)}\n`).entries).toEqual(entries);
  });

  it('accepts an empty list and ignores unrelated yaml blocks', () => {
    expect(parseBrief('```yaml\nother: 1\n```\n```yaml\ndispatchBrief:\n```\n').entries).toEqual(
      [],
    );
  });

  it.each([
    ['no block', '# nothing', /no 'dispatchBrief'/],
    ['two blocks', `${renderBriefBlock(entries)}\n${renderBriefBlock(entries)}`, /more than one/],
    ['bad yaml', '```yaml\na: [\n```', /not valid YAML/],
    ['not a list', '```yaml\ndispatchBrief: 3\n```', /must be a list/],
    ['not a mapping', '```yaml\ndispatchBrief: [3]\n```', /must be a mapping/],
    ['bad task', '```yaml\ndispatchBrief:\n  - {task: x, wave: 1}\n```', /valid task id/],
    [
      'after not list',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, after: 1, wave: 1}\n```',
      /must be a list/,
    ],
    [
      'bad after',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, after: [z], wave: 1}\n```',
      /invalid task id/,
    ],
    ['bad wave', '```yaml\ndispatchBrief:\n  - {task: AB-1, wave: 0}\n```', /wave/],
    [
      'bad group',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, wave: 1, sequenceGroup: "a b"}\n```',
      /group/,
    ],
    [
      'bad priority',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, wave: 1, priority: "Hi!"}\n```',
      /priority/,
    ],
    [
      'string priority',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, wave: 1, priority: "2"}\n```',
      /priority/,
    ],
    [
      'non-integer priority',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, wave: 1, priority: 1.5}\n```',
      /priority/,
    ],
    [
      'duplicate',
      '```yaml\ndispatchBrief:\n  - {task: AB-1, wave: 1}\n  - {task: AB-1, wave: 2}\n```',
      /more than once/,
    ],
  ])('rejects %s', (_n, md, re) => {
    expect(() => parseBrief(md as string)).toThrow(re as RegExp);
  });
});

describe('notify', () => {
  it('sends exactly one message to the dispatch session in the roster', () => {
    writeRoster(deps.boardDir, {
      schemaVersion: 'v1',
      sessions: [
        rosterEntry({ role: 'planner', name: 'planner', tmuxWindow: 'planner', paneId: '' }),
        rosterEntry({ name: 'dispatch-main' }),
      ],
    });
    const sent: { name: string; message: string }[] = [];
    const sender: BriefSender = (e, m) => sent.push({ name: e.name, message: m });
    const code = runHierarchyCliQuiet(['brief', '--rfc', 'RFC-0099', '--notify'], sender);
    return code.then((c) => {
      expect(c).toBe(0);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.name).toBe('dispatch-main');
      expect(sent[0]?.message).toContain('.ai-sdlc/dispatch/briefs/rfc-0099.md');
      expect(sent[0]?.message).not.toMatch(/[\n\r]/);
    });
  });

  it('notifies the dispatch session of a one-session-per-agent roster', async () => {
    writeRoster(deps.boardDir, {
      schemaVersion: 'v1',
      sessions: [
        rosterEntry({
          role: 'planner',
          name: 'planner',
          tmuxSession: 'planner',
          tmuxWindow: 'planner',
          paneId: '',
        }),
        rosterEntry({ tmuxSession: 'operator-dispatch' }),
      ],
    });
    const sent: { name: string; session: string }[] = [];
    const sender: BriefSender = (e) => sent.push({ name: e.name, session: e.tmuxSession });
    expect(await runHierarchyCliQuiet(['brief', '--rfc', 'RFC-0099', '--notify'], sender)).toBe(0);
    expect(sent).toEqual([{ name: 'operator-dispatch', session: 'operator-dispatch' }]);
  });

  it('fails clearly when there is no dispatch session', () => {
    expect(() => notifyDispatch(undefined, '/x/b.md', '/x', () => {})).toThrow(
      /no dispatch session/,
    );
  });

  it('shows a path outside the working directory in full', () => {
    expect(briefMessage('/elsewhere/b.md', '/repo')).toContain('/elsewhere/b.md');
  });

  it('accepts a safe path inside the checkout under Windows path rules', () => {
    expect(briefMessage('C:/repo/briefs/demo.md', 'C:/repo', path.win32)).toContain(
      'ready: briefs/demo.md.',
    );
  });

  it('refuses another drive or an unsafe character under Windows path rules', () => {
    for (const bad of ['D:/repo/briefs/demo.md', 'C:/repo/briefs/de;mo.md']) {
      expect(() => briefMessage(bad, 'C:/repo', path.win32)).toThrow(/refusing to announce/);
    }
  });

  it('refuses a file name that contains a backslash on POSIX', () => {
    expect(() => briefMessage('/repo/briefs\\demo.md', '/repo', path.posix)).toThrow(
      /refusing to announce/,
    );
  });

  it('refuses to announce a path with characters outside the whitelist', () => {
    for (const bad of [
      '/repo/a\nb.md',
      '/repo/a b.md',
      '/repo/a;b.md',
      '/repo/$(x).md',
      '/repo/a`b.md',
    ]) {
      expect(() => briefMessage(bad, '/repo')).toThrow(/refusing to announce/);
    }
    expect(briefMessage('/repo/.ai-sdlc/dispatch/briefs/rfc-0051.md', '/repo')).toContain(
      '.ai-sdlc/dispatch/briefs/rfc-0051.md',
    );
  });
});

describe('draft and confirm (AISDLC-1724)', () => {
  let queued: string[][];

  const tick = () =>
    runDispatchTick({
      boardDir: deps.boardDir,
      workerId: 'operator-dispatch',
      now: () => NOW,
      enqueue: (entries) => {
        queued.push(entries.map((e) => e.taskId));
        return entries.map((e) => e.taskId);
      },
      clear: async () => ({ ok: true }),
      playbook: (v) => ({ taskId: v.taskId, action: 'requeue', result: 'done', reason: 'ok' }),
      operational: new Set<string>(),
    });
  const published = () => path.join(deps.boardDir, 'briefs', 'tasks-demo-1-plus-1.md');
  const select = { tasks: 'DEMO-1,DEMO-2' };

  beforeEach(() => {
    queued = [];
    mkdirSync(deps.boardDir, { recursive: true });
  });

  it('queues nothing from a tick between drafting and confirming', async () => {
    generateBrief(select, deps);
    const result = await tick();
    expect(result.ingested).toEqual([]);
    expect(queued).toEqual([]);
  });

  it('keeps the edits on confirm and queues the work once', async () => {
    const { file, plan } = generateBrief(select, deps);
    const entries = [
      { task: 'DEMO-1', after: [], wave: 1, fixesPr: 12, prHeadRef: 'feat/x' },
      { task: 'DEMO-2', after: ['DEMO-1'], wave: 2 },
    ];
    const edited = readFileSync(file, 'utf8').replace(
      renderBriefBlock(plan.entries),
      renderBriefBlock(entries),
    );
    writeFileSync(file, edited);

    const confirmed = generateBrief({ ...select, publish: true }, deps);
    expect(confirmed.file).toBe(published());
    expect(existsSync(file)).toBe(false);
    expect(parseBrief(readFileSync(published(), 'utf8')).entries).toEqual(entries);

    await tick();
    generateBrief({ ...select, publish: true }, deps);
    await tick();
    expect(queued).toEqual([['DEMO-1', 'DEMO-2']]);
  });

  it('refuses an invalid draft with the parse error and leaves it a draft', async () => {
    const { file } = generateBrief(select, deps);
    writeFileSync(file, '```yaml\ndispatchBrief:\n  - task: DEMO-1\n    wave: zero\n```\n');
    expect(() => generateBrief({ ...select, publish: true }, deps)).toThrow(
      /briefs-draft.*wave must be a whole number/,
    );
    expect(existsSync(file)).toBe(true);
    expect(existsSync(published())).toBe(false);
    await tick();
    expect(queued).toEqual([]);
  });

  it('publishes in one step without a draft, and --force discards the draft edits', () => {
    expect(generateBrief({ ...select, publish: true }, deps).reused).toBe(false);
    expect(existsSync(published())).toBe(true);

    const { file } = generateBrief({ ...select, force: true }, deps);
    writeFileSync(file, 'broken\n');
    generateBrief({ ...select, publish: true, force: true }, deps);
    expect(existsSync(file)).toBe(false);
    expect(parseBrief(readFileSync(published(), 'utf8')).entries).toHaveLength(2);
    expect(logs.join('\n')).toContain('replacing');
  });

  it('refuses a second draft, a draft of a published brief and a draft that is not a file', () => {
    const { file } = generateBrief(select, deps);
    expect(() => generateBrief(select, deps)).toThrow(/briefs-draft.*--force/);
    generateBrief({ ...select, publish: true }, deps);
    expect(() => generateBrief(select, deps)).toThrow(/already exists/);
    mkdirSync(file);
    expect(() => generateBrief({ ...select, publish: true }, deps)).toThrow(/not a regular file/);
  });

  it('takes a brief written by cli-file without confirmation', async () => {
    const taskFile = path.join(tmp, 'backlog', 'tasks', 'demo-3 - t.md');
    expect(writeAutoBrief(tmp, taskFile, deps.boardDir)).toBeDefined();
    await tick();
    expect(queued).toEqual([['DEMO-3']]);
  });
});

async function runHierarchyCliQuiet(argv: string[], sender: BriefSender): Promise<number> {
  const cwd = process.cwd();
  process.chdir(tmp);
  try {
    return await runHierarchyCli(argv, { ...deps, boardDir: deps.boardDir }, { sendBrief: sender });
  } finally {
    process.chdir(cwd);
  }
}

describe('tmux sender', () => {
  function runner(
    opts: { windows?: string[]; pane?: string; failKeys?: number; owned?: boolean } = {},
  ) {
    const calls: string[][] = [];
    let keyCalls = 0;
    const run: CommandRunner = (_f, args) => {
      calls.push([...args]);
      if (args[0] === 'list-windows') {
        return {
          status: 0,
          stdout: (opts.windows ?? ['operator-dispatch']).join('\n'),
          stderr: '',
        };
      }
      if (args[0] === 'display-message') {
        return { status: 0, stdout: `${opts.pane ?? '%7'}\n`, stderr: '' };
      }
      if (args[0] === 'show-options') {
        // the ownership marker `up` sets on every session it starts
        return opts.owned === false
          ? { status: 1, stdout: '', stderr: 'unknown option' }
          : { status: 0, stdout: '1\n', stderr: '' };
      }
      if (args[0] === 'send-keys') {
        keyCalls++;
        return { status: keyCalls === opts.failKeys ? 1 : 0, stdout: '', stderr: 'bad' };
      }
      return { status: 1, stdout: '', stderr: '' };
    };
    return { run, calls };
  }

  it('types literally into the verified pane, then submits', () => {
    const { run, calls } = runner();
    createTmuxBriefSender(run)(rosterEntry({}), 'hello');
    const keys = calls.filter((c) => c[0] === 'send-keys');
    expect(keys).toEqual([
      ['send-keys', '-t', '%7', '-l', '--', 'hello'],
      ['send-keys', '-t', '%7', 'Enter'],
    ]);
  });

  it('refuses, sending nothing, when the pane id no longer belongs to the window', () => {
    for (const entry of [rosterEntry({}), rosterEntry({ tmuxSession: 'operator-dispatch' })]) {
      const { run, calls } = runner({ pane: '%99' });
      expect(() => createTmuxBriefSender(run)(entry, 'hello')).toThrow(
        /refusing to message 'operator-dispatch'.*pane %7 does not belong/,
      );
      expect(calls.filter((c) => c[0] === 'send-keys')).toEqual([]);
    }
  });

  it('refuses a session without the ownership marker, with zero send-keys (a personal session named like an agent)', () => {
    const entry = rosterEntry({ tmuxSession: 'operator-dispatch' });
    const { run, calls } = runner({ owned: false });
    expect(() => createTmuxBriefSender(run)(entry, 'hello')).toThrow(
      /refusing to message 'operator-dispatch'.*tmux session 'operator-dispatch'.*@ai-sdlc-hierarchy/,
    );
    expect(calls.filter((c) => c[0] === 'send-keys')).toEqual([]);
    expect(calls.some((c) => c[0] === 'show-options' && c.includes('=operator-dispatch:'))).toBe(
      true,
    );
  });

  it('checks the marker on the entry session and proceeds when it is present', () => {
    const entry = rosterEntry({ tmuxSession: 'operator-dispatch' });
    const { run, calls } = runner({ owned: true });
    createTmuxBriefSender(run)(entry, 'hello');
    const show = calls.find((c) => c[0] === 'show-options');
    expect(show).toEqual(['show-options', '-v', '-t', '=operator-dispatch:', '@ai-sdlc-hierarchy']);
    expect(calls.filter((c) => c[0] === 'send-keys')).toHaveLength(2);
  });

  it('applies no ownership check to a legacy-layout entry (it predates the marker)', () => {
    const { run, calls } = runner({ owned: false });
    createTmuxBriefSender(run)(rosterEntry({}), 'hello');
    expect(calls.some((c) => c[0] === 'show-options')).toBe(false);
    expect(calls.filter((c) => c[0] === 'send-keys')).toHaveLength(2);
  });

  it('targets the agent session in the one-session-per-agent layout', () => {
    const entry = rosterEntry({ tmuxSession: 'operator-dispatch' });
    const { run, calls } = runner({});
    createTmuxBriefSender(run)(entry, 'hello');
    expect(calls[0]).toEqual(['list-windows', '-t', '=operator-dispatch', '-F', '#{window_name}']);
    // the recorded pane is verified through the agent's own session
    expect(calls.find((c) => c[0] === 'display-message')?.[3]).toBe(
      '=operator-dispatch:operator-dispatch',
    );

    const verified = runner({ pane: '%7' });
    createTmuxBriefSender(verified.run)(entry, 'hello');
    const keys = verified.calls.filter((c) => c[0] === 'send-keys');
    expect(keys.map((k) => k[2])).toEqual(['%7', '%7']);
  });

  it('never targets a foreign session, window or pane', () => {
    for (const bad of [
      { tmuxSession: 'mine' },
      { tmuxWindow: 'Bad;Name' },
      { paneId: '%1; rm' },
      // new layout: session must equal the window and be a default agent name
      { tmuxSession: 'planner', tmuxWindow: 'operator-dispatch' },
      { tmuxSession: 'mine', tmuxWindow: 'mine' },
      { tmuxSession: 'operator-dispatch', paneId: '%1; rm' },
    ]) {
      const { run, calls } = runner();
      expect(() => createTmuxBriefSender(run)(rosterEntry(bad), 'x')).toThrow(/refusing/);
      expect(calls).toEqual([]);
    }
  });

  it('refuses when the window is not open and reports key failures', () => {
    expect(() => createTmuxBriefSender(runner({ windows: [] }).run)(rosterEntry({}), 'x')).toThrow(
      /not open/,
    );
    expect(() => createTmuxBriefSender(runner({ failKeys: 1 }).run)(rosterEntry({}), 'x')).toThrow(
      /could not type/,
    );
    expect(() => createTmuxBriefSender(runner({ failKeys: 2 }).run)(rosterEntry({}), 'x')).toThrow(
      /could not submit/,
    );
  });
});

describe('cli brief', () => {
  it('prints the written path and reports errors with exit 1', async () => {
    const sender: BriefSender = () => {
      throw new Error('should not be called without --notify');
    };
    expect(await runHierarchyCliQuiet(['brief', '--tasks', 'DEMO-1'], sender)).toBe(0);
    expect(existsSync(path.join(deps.boardDir, 'briefs-draft', 'tasks-demo-1.md'))).toBe(true);
    expect(existsSync(path.join(deps.boardDir, 'briefs'))).toBe(false);
    expect(logs.some((l) => l.startsWith('wrote '))).toBe(true);
    expect(await runHierarchyCliQuiet(['brief'], sender)).toBe(1);
    expect(await runHierarchyCliQuiet(['brief', '--tasks', '--force'], sender)).toBe(1);
  });

  it('keeps the brief and exits 1 when notify has no target', async () => {
    expect(await runHierarchyCliQuiet(['brief', '--rfc', 'RFC-0099', '--notify'], () => {})).toBe(
      1,
    );
    expect(existsSync(path.join(deps.boardDir, 'briefs', 'rfc-0099.md'))).toBe(true);
  });
});

describe('priority as an integer', () => {
  it('maps backlog priorities to integers and omits unknown ones', () => {
    const plan = planBrief(
      [
        { ...base('AB-1'), priority: 'high' },
        { ...base('AB-2'), priority: 'medium' },
        { ...base('AB-3'), priority: 'low' },
        { ...base('AB-4'), priority: 'urgent' },
        { ...base('AB-5'), priority: '' },
      ],
      () => true,
    );
    expect(plan.entries.map((e) => e.priority)).toEqual([1, 2, 3, undefined, undefined]);
    expect(parseBrief(`${renderBriefBlock(plan.entries)}\n`).entries).toEqual(plan.entries);
  });

  it('writes the integer into a generated brief that parses back equal', () => {
    task('tasks', 'PRI-1', { priority: 'high' });
    task('tasks', 'PRI-2', { priority: 'low' });
    const { file, plan } = brief({ tasks: 'PRI-1,PRI-2' });
    const md = readFileSync(file, 'utf-8');
    expect(md).toMatch(/priority: 1\n/);
    expect(md).toMatch(/1 is high, 2 is medium, 3 is low/);
    expect(parseBrief(md).entries).toEqual(plan.entries);
    expect(parseBrief(md).entries.map((e) => e.priority)).toEqual([1, 3]);
  });

  it('rejects a string priority in a hand-edited brief', () => {
    const md = readFileSync(brief({ tasks: 'DEMO-1' }).file, 'utf-8').replace(
      /priority: 2/,
      'priority: high',
    );
    expect(() => parseBrief(md)).toThrow(/priority/);
  });
});

describe('derived sequence group names', () => {
  const oddBases = [
    '.prettierrc',
    '_helpers.ts',
    '[id].tsx',
    'my file.ts',
    '...',
    '__',
    'a$b(c).ts',
    '日本語.ts',
    'x'.repeat(300) + '.ts',
  ];

  it('round-trips through parseBrief for odd basenames', () => {
    const tasks: BriefTask[] = [];
    oddBases.forEach((b, i) => {
      tasks.push({ ...base(`OD-${i * 2 + 1}`), references: [`dir${i}/${b}`] });
      tasks.push({ ...base(`OD-${i * 2 + 2}`), references: [`dir${i}/${b}`] });
    });
    const plan = planBrief(tasks, () => true);
    expect(plan.groups).toHaveLength(oddBases.length);
    for (const g of plan.groups) expect(GROUP_PATTERN.test(g.name)).toBe(true);
    expect(new Set(plan.groups.map((g) => g.name)).size).toBe(oddBases.length);
    for (const e of plan.entries) expect(e.sequenceGroup).toBeDefined();
    expect(parseBrief(`${renderBriefBlock(plan.entries)}\n`).entries).toEqual(plan.entries);
  });

  it('strips leading dots and underscores', () => {
    const plan = planBrief(
      [
        { ...base('AB-1'), references: ['.prettierrc'] },
        { ...base('AB-2'), references: ['.prettierrc'] },
        { ...base('AB-3'), references: ['_helpers.ts'] },
        { ...base('AB-4'), references: ['_helpers.ts'] },
      ],
      () => true,
    );
    expect(plan.groups.map((g) => g.name).sort()).toEqual(['helpers.ts', 'prettierrc']);
  });

  it('keeps colliding basenames apart with the shortest distinguishing suffix', () => {
    const plan = planBrief(
      [
        { ...base('AB-1'), references: ['a/index.ts'] },
        { ...base('AB-2'), references: ['a/index.ts'] },
        { ...base('AB-3'), references: ['b/index.ts'] },
        { ...base('AB-4'), references: ['b/index.ts'] },
      ],
      () => true,
    );
    expect(plan.groups.map((g) => g.name)).toEqual(['a-index.ts', 'b-index.ts']);
    const byTask = Object.fromEntries(plan.entries.map((e) => [e.task, e.sequenceGroup]));
    expect(byTask).toEqual({
      'AB-1': 'a-index.ts',
      'AB-2': 'a-index.ts',
      'AB-3': 'b-index.ts',
      'AB-4': 'b-index.ts',
    });
  });

  it('never reuses a fixed group name for a derived one', () => {
    const plan = planBrief(
      [
        { ...base('AB-1'), references: ['x/events'] },
        { ...base('AB-2'), references: ['x/events'] },
      ],
      () => true,
    );
    expect(plan.entries[0]?.sequenceGroup).not.toBe('events');
    expect(GROUP_PATTERN.test(plan.entries[0]!.sequenceGroup!)).toBe(true);
  });
});

describe('untrusted text in the brief', () => {
  it('collapses control characters and escapes backticks in titles and references', () => {
    const nasty = 'Evil\r\n## Injected\u202e\u2028\u0007 `tick`';
    const tasks = [
      { ...base('NS-1'), title: nasty, references: ['dir/a`b\u202e\n.ts', 'dir/same.ts'] },
      { ...base('NS-2'), references: ['dir/same.ts'] },
    ];
    const md = renderBriefOf(planBrief(tasks, () => true));
    expect(md).not.toMatch(
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/,
    );
    expect(md).not.toMatch(/^## Injected/m);
    expect(md).toContain('Evil ## Injected');
    expect(md).toContain('\\`tick\\`');
    expect(parseBrief(md).entries).toHaveLength(2);
  });
});

describe('backslash escaping in untrusted text', () => {
  it('escapes backslashes before backticks so an escape cannot be neutralised', () => {
    const tasks = [
      { ...base('NS-1'), title: 'tail\\`x', references: ['dir/same.ts'] },
      { ...base('NS-2'), references: ['dir/same.ts'] },
    ];
    const md = renderBriefOf(planBrief(tasks, () => true));
    expect(md).toContain('tail\\\\\\`x');
  });
});

function renderBriefOf(plan: ReturnType<typeof planBrief>): string {
  return renderBrief(plan, { title: 'T', generatedAt: NOW.toISOString() });
}

describe('external prerequisites are called out', () => {
  it('states next to the affected wave that the board holds the tasks on them', () => {
    const md = readFileSync(brief({ rfc: 'RFC-0099' }).file, 'utf-8');
    const wave = md.split('## Sequence groups')[0]!;
    expect(wave).toMatch(/the board holds these tasks/);
    expect(wave).toMatch(/DEMO-6 needs EXT-9/);
    const section = md.split('## External prerequisites')[1]!.split('## ')[0];
    expect(section).toMatch(/the board holds the affected tasks/);
    expect(md).toMatch(/after: \[[^\]]*EXT-9/);
    expect(md).not.toMatch(/not gated|will not hold/i);
  });
});

describe('--rfc normalisation', () => {
  it('accepts a lower-case identifier', () => {
    const r = brief({ rfc: 'rfc-0099' });
    expect(r.file).toMatch(/rfc-0099\.md$/);
    expect(r.plan.entries.length).toBeGreaterThan(0);
  });
});

describe('writing the brief file safely', () => {
  it('refuses to write through a symlink, with and without --force', () => {
    const victim = path.join(tmp, 'victim.txt');
    writeFileSync(victim, 'keep me');
    mkdirSync(path.join(deps.boardDir, 'briefs'), { recursive: true });
    const link = path.join(deps.boardDir, 'briefs', 'tasks-demo-1.md');
    symlinkSync(victim, link);
    expect(() => brief({ tasks: 'DEMO-1' })).toThrow(/symbolic link/);
    expect(() => brief({ tasks: 'DEMO-1' }, { force: true })).toThrow(/symbolic link/);
    expect(readFileSync(victim, 'utf-8')).toBe('keep me');
  });

  it('refuses a dangling symlink given with --out', () => {
    const link = path.join(tmp, 'dangling.md');
    symlinkSync(path.join(tmp, 'nowhere.md'), link);
    expect(() => generateBrief({ tasks: 'DEMO-1', out: 'dangling.md' }, deps)).toThrow(
      /symbolic link/,
    );
    expect(existsSync(path.join(tmp, 'nowhere.md'))).toBe(false);
  });

  it('refuses a briefs directory that is a symlink', () => {
    const elsewhere = path.join(tmp, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(deps.boardDir, { recursive: true });
    symlinkSync(elsewhere, path.join(deps.boardDir, 'briefs'));
    expect(() => brief({ tasks: 'DEMO-1' })).toThrow(/symbolic link/);
    expect(existsSync(path.join(elsewhere, 'tasks-demo-1.md'))).toBe(false);
  });

  it('does not announce an existing symlink or a file outside the briefs directory', () => {
    const real = path.join(tmp, 'real.md');
    writeFileSync(real, 'x');
    mkdirSync(path.join(deps.boardDir, 'briefs'), { recursive: true });
    symlinkSync(real, path.join(deps.boardDir, 'briefs', 'tasks-demo-1.md'));
    expect(() => generateBrief({ tasks: 'DEMO-1', publish: true }, deps)).toThrow(/symbolic link/);
    expect(() => generateBrief({ tasks: 'DEMO-1', publish: true, out: 'real.md' }, deps)).toThrow(
      /regular file inside/,
    );
  });

  it('does not announce an existing directory in place of a brief', () => {
    mkdirSync(path.join(deps.boardDir, 'briefs', 'tasks-demo-1.md'), { recursive: true });
    expect(() => generateBrief({ tasks: 'DEMO-1', publish: true }, deps)).toThrow(
      /regular file inside/,
    );
  });

  it('creates exclusively without --force', () => {
    const first = brief({ tasks: 'DEMO-1' });
    writeFileSync(first.file, 'edited');
    expect(() => brief({ tasks: 'DEMO-1' })).toThrow(/--force/);
    expect(readFileSync(first.file, 'utf-8')).toBe('edited');
  });
});

describe('parseBrief input caps', () => {
  it('rejects input over the size cap', () => {
    const big =
      renderBriefBlock([{ task: 'AB-1', after: [], wave: 1 }]) + '\n' + 'x'.repeat(MAX_BRIEF_BYTES);
    expect(() => parseBrief(big)).toThrow(/larger than/);
  });

  it('rejects more entries than the cap and accepts exactly the cap', () => {
    const mk = (n: number) =>
      renderBriefBlock(
        Array.from({ length: n }, (_, i) => ({ task: `AB-${i + 1}`, after: [], wave: 1 })),
      );
    expect(parseBrief(mk(MAX_BRIEF_ENTRIES)).entries).toHaveLength(MAX_BRIEF_ENTRIES);
    expect(() => parseBrief(mk(MAX_BRIEF_ENTRIES + 1))).toThrow(/more than 500 entries/);
  });
});

describe('hardening (AISDLC-668.5)', () => {
  it('generates a brief for a task whose priority is constructor', () => {
    const tasks = [{ ...base('NS-1'), priority: 'constructor' }];
    const plan = planBrief(tasks, () => true);
    expect(plan.entries[0]?.priority).toBeUndefined();
  });

  it('does not let a backslash plus invisible marks open a code span', () => {
    const tasks = [{ ...base('NS-1'), title: 'a\\\u200b`x`\ufeff\u061c' }];
    const md = renderBriefOf(planBrief(tasks, () => true));
    expect(md).not.toMatch(/[\u200b-\u200f\u061c\ufeff]/);
    expect(md).toContain('a\\\\ \\`x\\`');
  });

  it('parses many unclosed fence openers in linear time', () => {
    const md = '```yaml\n'.repeat(Math.floor(MAX_BRIEF_BYTES / 8) - 10);
    const start = Date.now();
    expect(() => parseBrief(md)).toThrow(/no 'dispatch/);
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('refuses an explicit output path outside the repo', () => {
    expect(() => generateBrief({ tasks: 'DEMO-1', out: '../escape.md' }, deps)).toThrow(
      /outside the repository/,
    );
  });

  it('skips a malformed task id found by RFC selection with a warning', () => {
    task('tasks', 'bad id!', { refs: [RFC] });
    const r = brief({ rfc: 'RFC-0099' });
    expect(r.plan.tasks.has('bad id!')).toBe(false);
    expect(logs.join('\n')).toMatch(/malformed id/);
  });
});
