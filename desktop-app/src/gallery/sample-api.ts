import type { ControlEvent } from '@ai-sdlc/control-contract';
import { now } from '../clock.js';
import type { ServiceStore, ViewApi } from '../service.js';
import { knowledgeSample } from './sample-knowledge.js';
import {
  sampleDecisionGraph,
  SAMPLE_OPEN_DECISIONS,
  SAMPLE_SETTLED_DECISIONS,
} from './sample-decision-graph.js';

/** Sample data for the gallery: what the service would answer, with no service behind it. */

const decision = (id: string, lifecycle: string, summary: string) => ({
  metadata: { id },
  spec: { summary, options: [] },
  status: { lifecycle },
});

const page = (items: unknown[]) => ({ items, cursor: null, total: items.length });
const offsetPage = (items: unknown[]) => ({
  items,
  total: items.length,
  offset: 0,
  limit: 25,
  nextOffset: null,
});

const task = (id: string, status: string, title: string, priority: string) => ({
  id,
  title,
  status,
  priority,
  labels: [],
  dependencies: [],
  fileLocation: 'open',
  filePath: `${id}.md`,
  lastModified: '2026-12-13',
});

/** A task file with every field, as the mockup shows AISDLC-1574. */
export const sampleTaskDetail = {
  ...task('AISDLC-1574', 'In Progress', 'Show the task detail in full', 'high'),
  labels: ['rfc-0066', 'desktop-app', 'control-service'],
  dependencies: ['AISDLC-1565', 'AISDLC-1568'],
  assignee: ['@operator'],
  references: ['desktop-app/src/views/IssuesView.tsx', 'control-contract/src/calls.ts'],
  created_date: '2026-12-13',
  updated_date: '2026-12-14',
  completed_date: '2026-12-15',
  milestone: 'desktop app',
  parent_task_id: 'AISDLC-1600',
  dispatchable: false,
  dispatchableReason: 'the walkthrough needs a person',
  blocked: { reason: 'waits on AISDLC-1568' },
  permittedExternalPaths: ['/work/sibling-repo'],
  drift_status: 'clean',
  sections: [
    {
      heading: 'Description',
      markdown:
        'The detail shows the **task file** itself.\n\n- the properties\n- the `body` sections\n\n<script>alert(1)</script>',
    },
    {
      heading: 'Acceptance Criteria',
      markdown: '',
      criteria: [
        { number: 1, checked: true, text: 'The contract types the frontmatter.' },
        { number: 2, checked: false, text: 'The detail renders every section.' },
      ],
    },
    { heading: 'Context', markdown: 'Walkthrough changes 9, 10 and 11.' },
  ],
};

/** A short history with a stop of the sampler in the middle. */
const resourcePoints = () => {
  const to = now().getTime();
  return [1800, 1790, 1780, 1770, 30, 20, 10].map((secondsAgo, i) => ({
    ts: new Date(to - secondsAgo * 1000).toISOString(),
    cpu: 20 + i * 5,
    load: 4 + i,
    usedMb: 30_000 + i * 500,
    swapMb: 1024,
    procs: 700 + i,
    launchPerSec: 12,
    diskFreeGb: 210,
  }));
};

const limit = (
  name: string,
  value: number,
  unit: string,
  current: number | null,
  more: Record<string, unknown> = {},
) => ({
  name,
  value,
  unit,
  current,
  measured: current !== null,
  default: value,
  source: 'code',
  sourceName: 'hierarchy/executor-cap',
  whenReached: 'no new executor is started',
  ...more,
});

/**
 * Decisions shaped like the decision map mockup's data (AISDLC-1745): DEC-0615 has a `moot` effect
 * and an inferred link and alone has a `structure` block; the closed ones are answered.
 */
const SAMPLE_DECISIONS: Record<string, [lifecycle: string, summary: string]> = Object.fromEntries([
  ...SAMPLE_OPEN_DECISIONS.map(([id, summary]) => [id, ['open', summary]]),
  ...SAMPLE_SETTLED_DECISIONS.map(([id, summary]) => [id, ['answered', summary]]),
  // Closed decisions nothing open rests on: listed, not on the map.
  ['DEC-0284', ['answered', 'Verdict records replace attestation envelopes']],
  ['DEC-0504', ['answered', 'The palette is navigation only']],
]);

const sampleDecision = (id: string) => {
  const [lifecycle, summary] = SAMPLE_DECISIONS[id] ?? SAMPLE_DECISIONS['DEC-0618']!;
  return decision(SAMPLE_DECISIONS[id] ? id : 'DEC-0618', lifecycle, summary);
};

const NO_GATE = 'If the answer is no gate, there is nothing to bypass.';

const sampleStructure = {
  situation:
    'You start five agents by hand. An adopter running four or more saw work land on the wrong branch. Do we block the fourth agent, or trust the protections added since?',
  links: [
    { to: 'DEC-0616', type: 'settles', basis: 'quoted', quote: NO_GATE },
    {
      to: 'DEC-0617',
      type: 'settles',
      basis: 'inferred',
      quote: 'when at most one would exist',
      note: 'With no gate built there is nothing to choose between. The draft does not name this question.',
    },
    { to: 'DEC-0423', type: 'rests-on', basis: 'quoted', quote: 'as the drain already does' },
  ],
  options: [
    {
      id: 'opt-a',
      builds: { text: 'Nothing. It costs no code.', quote: 'It costs no code.' },
      undo: {
        level: 'easy',
        text: 'Nothing is built and it can be reopened.',
        quote: 'it can be reopened',
      },
      effects: [
        {
          kind: 'moot',
          target: 'DEC-0616',
          text: 'With no limit there is nothing to get past.',
          basis: 'quoted',
          quote: NO_GATE,
        },
        {
          kind: 'moot',
          target: 'DEC-0617',
          text: 'No method is built, so there is nothing to choose between.',
          basis: 'inferred',
          quote: 'when at most one would exist',
        },
      ],
    },
    {
      id: 'opt-b',
      builds: { text: 'The limit and its setting; neither exists today.', quote: 'does not exist' },
      undo: {
        level: 'person',
        text: 'Raising the limit again spends money.',
        quote: 'raise the limit instead',
      },
      effects: [
        {
          kind: 'changes',
          target: 'DEC-0616',
          text: 'Now it matters whether a run may get past the limit.',
          basis: 'quoted',
          quote: 'Falsified if the gate is approved.',
        },
      ],
    },
  ],
};

const extension = (
  kind: string,
  name: string,
  source: 'project' | 'user' | 'plugin',
  mark: string,
  more: Record<string, unknown> = {},
) => ({
  id: `${kind}-${name}-${source}`.replace(/[^a-z0-9]+/gi, '-'),
  kind,
  name,
  source,
  file:
    source === 'user' ? `/home/sample/.claude/${kind}s/${name}` : `/work/ai-sdlc/.claude/${name}`,
  route: source === 'user' ? 'user-file' : source === 'plugin' ? 'read-only' : 'pull-request',
  ...(source === 'plugin'
    ? {
        reason: 'plugin files are read-only: an update would discard an edit',
        plugin: 'ai-sdlc@local',
      }
    : {}),
  mark,
  ...more,
});

/** One item of each of the seven kinds, with all four marks and one ignored project file. */
const SAMPLE_EXTENSIONS: {
  id: string;
  kind: string;
  name: string;
  source: string;
  plugin?: string;
}[] = [
  extension('plugin', 'ai-sdlc@local', 'user', 'in use'),
  extension('agent', 'developer', 'project', 'in use'),
  extension('skill', 'audit', 'user', 'replaced'),
  extension('command', 'ai-sdlc:execute', 'plugin', 'in use'),
  extension('hook', 'PreToolUse[Bash]', 'project', 'switched off'),
  extension('rule', 'CLAUDE.md', 'project', 'in use'),
  extension('mcp', 'backlog', 'project', 'not known', {
    file: '/work/ai-sdlc/.mcp.json',
    route: 'read-only',
    reason: 'git ignores this file, so no pull request can carry a change',
    ignored: true,
  }),
];

const SAMPLE_NOTE = 'Secret redaction is best effort: it hides known shapes, not every secret.';

const sampleRun = (runId: string, attempt: number, minutesAgo: number, more: object) => ({
  runId,
  taskId: 'AISDLC-1830',
  attempt,
  start: new Date(now().getTime() - minutesAgo * 60_000).toISOString(),
  sessions: ['session-1'],
  agents: 3,
  transcript: 'transcript on disk',
  outcome: 'running',
  ...more,
});
const sampleRuns = [
  sampleRun('a'.repeat(32), 1, 214, {
    outcome: 'success',
    end: new Date(now().getTime() - 142 * 60_000).toISOString(),
    agents: 5,
  }),
  sampleRun('b'.repeat(32), 2, 72, {}),
];

const handlers: Record<string, (params: Record<string, unknown>, project: string) => unknown> = {
  'projects.list': () => ({
    projects: [{ id: 'ai-sdlc', root: '/work/ai-sdlc', available: true }],
  }),
  'resources.read': (params) => ({
    newest: {
      ts: now().toISOString(),
      sample: {
        host: {
          load: [13.2, 9.8, 7.1],
          cores: 12,
          cpu: 64.5,
          memMb: 65_536,
          availMb: 22_000,
          swapMb: 1024,
          procs: 706,
          upSec: 86_400,
        },
        launch: { perSec: 12.4 },
        total: [64.5, 38_000, 706],
        projects: [
          [
            'ai-sdlc',
            210.4,
            [
              ['planner', 3.1, 1200, 12],
              ['executor:AISDLC-1737', 41.2, 6400, 58],
              ['watchdog', 0.2, 80, 1],
            ],
          ],
        ],
        shared: [
          ['service', 0.8, 220, 2],
          ['other', 19.2, 30_100, 633],
        ],
      },
    },
    span: params.span ?? '1h',
    points: resourcePoints(),
  }),
  'hierarchy.boardCounts': () => ({ queued: 3, inflight: 2, done: 0, failed: 0 }),
  'resources.limits': () => ({
    measuredAt: now().toISOString(),
    rows: [
      limit('executor cap', 0, 'executors', 2, { limitedBy: 'load headroom' }),
      limit('load against cores', 12, 'load', 13.2),
      limit('idle CPU', 15, '% idle over 5 min, at least', 8),
      limit('available memory floor', 4 * 1024 ** 3, 'bytes', 22_000 * 1024 ** 2),
    ],
  }),
  meta: () => ({
    serviceVersion: '0.1.0',
    contractVersion: '1.2.0',
    project: 'sample',
    operator: 'operator:sample',
  }),
  'decisions.list': (p) => {
    const items = Object.keys(SAMPLE_DECISIONS)
      .map(sampleDecision)
      .filter((d) => !p.state || (d.status.lifecycle === 'open') === (p.state === 'open'));
    return { items, total: items.length, nextCursor: null, skipped: 0 };
  },
  'decisions.graph': () => sampleDecisionGraph,
  'decisions.show': (p) => {
    const id = String(p.decisionId);
    const base = sampleDecision(id);
    const answered = base.status.lifecycle !== 'open';
    return {
      found: true,
      decision: {
        ...base,
        spec: { ...base.spec, body: 'A limit of a dependency goes to the operator.', options: [] },
        status: {
          lifecycle: base.status.lifecycle,
          escalationTier: 'operator',
          ...(answered
            ? {
                answeredOptionId: 'opt-a',
                answeredBy: 'operator:sample',
                answeredAt: '2026-12-20T09:00:00Z',
              }
            : {}),
          evaluation: {
            stageC: {
              recommendation: {
                optionId: 'opt-a',
                rationale: 'Only the operator can change a limit.',
              },
              counterArguments: ['It adds a wait when the planner could have settled it.'],
            },
          },
        },
      },
      options: [
        { id: 'opt-a', description: 'Escalate to the operator' },
        { id: 'opt-b', description: 'Let the planner decide' },
      ],
      recommendedOptionId: 'opt-a',
      ledgerPath: `/x/${id}.json`,
    };
  },
  'decisions.researchStatus': (p) => ({
    state: 'ledger',
    decisionId: p.decisionId,
    ok: true,
  }),
  'decisions.proposalStatus': (p) => ({ state: 'none', decisionId: p.decisionId }),
  'decisions.evidence': (p) => ({
    ...(p.decisionId === 'DEC-0615' ? { structure: sampleStructure } : {}),
    status: 'ledger',
    decisionId: p.decisionId,
    ok: true,
    researchedBy: 'Explore',
    claims: [
      {
        id: 'f1',
        kind: 'fact',
        claim: 'The limit was hit',
        source: { file: 'log.md', line: 3, quote: 'rate limit' },
        result: 'passed',
      },
      {
        id: 'a1',
        kind: 'assumption',
        claim: 'Limits are rare enough for the operator to see each one',
        source: null,
        result: 'passed',
        falsifiedBy: 'more than a few limits are hit in a week',
        restsOn: ['f1'],
      },
    ],
    failures: [],
  }),
  'rfcs.show': () => ({
    ok: true,
    id: 'RFC-0066',
    title: 'Local control service and desktop app',
    lifecycle: 'draft',
    text: '# RFC-0066\nThe desktop app is a window on the local control service.',
    offset: 0,
    bytes: 70,
    totalBytes: 70,
    nextOffset: null,
  }),
  'rfcs.detail': (p) => {
    const plans: Record<string, unknown> = {
      'RFC-0066': {
        ok: true,
        id: 'RFC-0066',
        title: 'Local control service and desktop app',
        lifecycle: 'draft',
        summary: 'The desktop app is a window on the local control service.',
        questions: [
          { id: 'OQ-1', title: 'Which transport carries events?', open: true },
          { id: 'OQ-2', title: 'Where does the token live?', open: false },
        ],
        questionTotal: 2,
        tasks: [
          { id: 'AISDLC-1565', title: 'Write actions', status: 'To Do', landed: false },
          { id: 'AISDLC-1599', title: 'Control service', status: 'Done', landed: true },
          { id: 'AISDLC-1600', title: 'A design system', status: 'In Progress', landed: false },
        ],
        taskTotal: 3,
        landedCount: 1,
      },
    };
    plans['doc-12'] = {
      ok: true,
      id: 'doc-12',
      title: 'Payments rollout plan',
      lifecycle: 'no status',
      summary: '',
      goal: 'Move every customer to the new payment flow without a failed charge.',
      questions: [],
      questionTotal: 0,
      tasks: [],
      taskTotal: 0,
      landedCount: 0,
    };
    return (
      plans[String(p.id)] ?? {
        ok: true,
        id: String(p.id),
        title: String(p.id),
        lifecycle: 'accepted',
        summary: '',
        questions: [],
        questionTotal: 0,
        tasks: [],
        taskTotal: 0,
        landedCount: 0,
      }
    );
  },
  'memory.show': () => ({
    ok: true,
    file: 'a.md',
    name: 'Pattern C routing races',
    type: 'feedback',
    text: 'Edit worktree files directly when sessions run in parallel.',
    offset: 0,
    bytes: 60,
    totalBytes: 60,
    nextOffset: null,
  }),
  'knowledge.query': () =>
    offsetPage([
      { id: 'k-0412', contentHash: 'h', score: 0.9, citations: [], tokens: 1, layer: 'knowledge' },
    ]),
  'knowledge.tree': (p, project) => knowledgeSample('knowledge.tree', p, project),
  'knowledge.get': (p, project) => knowledgeSample('knowledge.get', p, project),
  'knowledge.graph': (p, project) => knowledgeSample('knowledge.graph', p, project),
  'worktrees.diffSummary': () => ({
    ok: true,
    files: [
      { path: 'desktop-app/src/App.tsx', added: 40, removed: 12, binary: false },
      { path: 'desktop-app/logo.png', added: 0, removed: 0, binary: true },
    ],
    totalFiles: 2,
    omitted: 0,
  }),
  'worktrees.fileDiff': () => ({
    ok: true,
    path: 'desktop-app/src/App.tsx',
    binary: false,
    truncated: false,
    maxBytes: 16384,
    diff: '@@ -1,2 +1,2 @@\n-old line\n+new line\n unchanged',
  }),
  'rfcs.list': () => ({
    ...offsetPage(
      [
        ['RFC-0066', 'Local control service and desktop app', 'draft', 2, 'decide', 1, 3],
        ['RFC-0061', 'Review verdict gate', 'accepted', 0, 'implemented', 18, 18],
        ['RFC-0051', 'Autonomous drain', 'accepted', 1, 'building', 3, 4],
        ['doc-12', 'Payments rollout plan', 'no status', 0, 'no-tasks', 0, 0],
      ].map(([id, title, lifecycle, openQuestions, stage, landedCount, taskTotal]) => ({
        id,
        title,
        lifecycle,
        openQuestions,
        stage,
        landedCount,
        taskTotal,
        next:
          stage === 'decide'
            ? { kind: 'answer-question', text: 'Answer OQ-1: Which transport carries events?' }
            : stage === 'implemented'
              ? { kind: 'none', text: 'Nothing to do' }
              : { kind: 'file-tasks', text: 'Link or file the tasks' },
      })),
    ),
    stages: { implemented: 1, close: 0, building: 1, decide: 1, 'no-tasks': 1 },
    nextPlanId: 'RFC-0066',
  }),
  'hierarchy.boardItems': (p) => {
    const hoursAgo = (h: number) => new Date(now().getTime() - h * 3600_000).toISOString();
    const board: Record<string, unknown[]> = {
      queued: [
        {
          taskId: 'AISDLC-1565',
          state: 'queued',
          title: 'feat(desktop-app): write actions for the desktop app',
          since: hoursAgo(30),
        },
        {
          taskId: 'AISDLC-1566',
          state: 'queued',
          title: 'feat(desktop-app): show the run history for a task beside its pull request',
          since: hoursAgo(28),
          held: true,
          heldReason: 'waiting on AISDLC-1565',
          waitsOn: ['AISDLC-1565'],
        },
      ],
      inflight: [
        {
          taskId: 'AISDLC-1600',
          state: 'inflight',
          title: 'feat(desktop-app): a design system for the desktop app',
          executor: 'executor-1',
          since: hoursAgo(2),
          prNumber: 3560,
          prState: 'checks-running',
        },
        {
          taskId: 'AISDLC-1601',
          state: 'inflight',
          title: 'fix(hooks): notices that say what happened and what to do next',
          prNumber: 3561,
          prState: 'armed',
          since: hoursAgo(5),
        },
        {
          taskId: 'AISDLC-1602',
          state: 'inflight',
          title: 'Keyboard map for every view',
          since: hoursAgo(1),
        },
      ],
      done: [
        {
          taskId: 'AISDLC-1599',
          state: 'done',
          title: 'Projects rail and back link navigation',
          prUrl: 'https://github.com/example/repo/pull/3556',
          prNumber: 3556,
          prState: 'merged',
          completedAt: hoursAgo(3),
        },
      ],
      failed: [
        {
          taskId: 'AISDLC-1590',
          state: 'failed',
          title: 'chore(pipeline-cli)!: wire the verdict gate into the merge button',
          outcome: 'failed',
          notes: 'tests red',
          prNumber: 3550,
          prState: 'checks-failing',
          completedAt: hoursAgo(6),
          since: hoursAgo(6),
        },
      ],
    };
    return page(board[p.state as string] ?? []);
  },
  'resources.warnings': () => ({ warnings: [] }),
  'runs.list': () => ({
    ok: true,
    recordedSince: sampleRuns[0]!.start,
    ...page(sampleRuns),
  }),
  'runs.show': (params) => ({
    ok: true,
    run: {
      ...sampleRuns.find((r) => r.runId === params.runId)!,
      agentList: [
        { agentId: 'dev1', agentType: 'ai-sdlc:developer' },
        { agentId: 'rev1', agentType: 'ai-sdlc:correctness-reviewer' },
      ],
    },
    logs: {
      ...page([
        {
          ts: sampleRuns[0]!.start,
          level: 'info',
          source: 'log/pipeline-cli',
          component: 'pipeline-cli',
          msg: 'claimed AISDLC-1830',
        },
      ]),
      noProject: 0,
      skipped: { missing: [], malformed: 0, partial: 0 },
    },
  }),
  'runs.transcript': (params) =>
    params.entry
      ? {
          ok: true,
          note: SAMPLE_NOTE,
          call: {
            id: String(params.entry),
            time: sampleRuns[1]!.start,
            agent: 'ai-sdlc:developer:dev1',
            tool: 'Bash',
            input: { command: 'pnpm test' },
            output: '2 tests failed',
            notices: [],
          },
        }
      : {
          ok: true,
          note: SAMPLE_NOTE,
          state: 'ok',
          notices: [],
          entries: [
            { time: sampleRuns[1]!.start, speaker: 'person', agent: 'main', text: 'Run the task' },
            {
              time: sampleRuns[1]!.start,
              speaker: 'tool',
              agent: 'ai-sdlc:developer:dev1',
              text: 'Bash pnpm test',
              id: 'tool1',
            },
          ],
        },
  'hierarchy.heldPrs': () =>
    page([
      {
        pr: 3554,
        state: 'open',
        holdUntil: 'tomorrow',
        updatedAt: new Date(now().getTime() - 4 * 3600_000).toISOString(),
        source: 'landing-record',
      },
    ]),
  'backlog.list': () => ({
    items: [
      task('AISDLC-1565', 'To Do', 'Write actions', 'high'),
      task('AISDLC-1568', 'To Do', 'Notices', 'medium'),
      task('AISDLC-1600', 'In Progress', 'A design system', 'high'),
    ],
    cursor: null,
    total: 3,
    error: null,
  }),
  'backlog.show': (p) =>
    p.taskId === 'AISDLC-1574'
      ? { task: sampleTaskDetail }
      : {
          task: {
            ...task(
              String(p.taskId),
              p.taskId === 'AISDLC-1565' ? 'Done' : 'To Do',
              'A task',
              'medium',
            ),
            sections: [{ heading: 'Description', markdown: 'A short description.' }],
          },
        },
  'memory.list': () =>
    offsetPage([
      {
        file: 'a.md',
        name: 'Pattern C routing races',
        description: 'Edit worktree files directly',
        type: 'feedback',
        bytes: 400,
      },
      {
        file: 'b.md',
        name: 'Webhook repair is mine',
        description: 'Repair webhooks, never ask',
        type: 'feedback',
        bytes: 300,
      },
    ]),
  'hierarchy.status': () => ({
    items: [
      {
        entry: { role: 'executor', name: 'ai-sdlc-executor-1', status: 'running' },
        state: 'busy',
        attached: true,
      },
      {
        entry: { role: 'planner', name: 'ai-sdlc-planner', status: 'waiting' },
        state: 'idle',
        attached: false,
      },
      {
        entry: { role: 'reviewer', name: 'ai-sdlc-reviewer', status: 'failed' },
        state: 'gone',
        attached: false,
      },
    ],
    cursor: null,
    total: 3,
  }),
  'worktrees.list': () => ({
    items: [
      {
        path: '/work/ai-sdlc/.worktrees/aisdlc-1600',
        taskId: 'AISDLC-1600',
        branch: 'ai-sdlc/aisdlc-1600',
        pr: { number: 3560, state: 'open' },
        main: false,
      },
      { path: '/work/ai-sdlc', taskId: null, branch: 'main', pr: null, main: true },
    ],
    cursor: null,
    total: 2,
  }),
  'transcripts.read': () => ({
    days: 180,
    daysIsDefault: false,
    settingsError: null,
    limitGb: 60,
    measuredAt: now().toISOString(),
    bytes: 6_657_199_309,
    files: 4120,
    oldestAt: '2026-11-27T08:00:00.000Z',
    growthBytesPerDay: 225 * 1024 ** 2,
    expectedBytes: 40 * 1024 ** 3,
  }),
  'hierarchy.loadout': () => {
    const cells = (planner: boolean, dispatch: boolean, executor: boolean) => ({
      planner: { on: planner },
      'operator-dispatch': { on: dispatch },
      executor: { on: executor },
    });
    const locked = 'Always on: it holds the safety checks.';
    const row = (kind: string, name: string, origin: string, roles: object, more = {}) => ({
      kind,
      name,
      origin,
      roles,
      ...more,
    });
    return {
      ok: true,
      rows: [
        row('plugin', 'ai-sdlc@ai-sdlc', 'user', cells(true, true, true), { locked }),
        row('plugin', 'slack@claude-plugins-official', 'user', cells(true, false, false)),
        row('server', 'backlog', 'project', cells(true, true, true)),
        row('server', 'plugin:ai-sdlc:ai-sdlc', 'plugin', cells(true, true, true), {
          plugin: 'ai-sdlc@ai-sdlc',
          locked,
        }),
        row('server', 'browser', 'user', cells(true, false, false)),
        row('connectors', 'Account connectors', 'user', cells(true, false, false)),
      ],
      old: [
        { name: 'ai-sdlc-executor-alpha', role: 'executor', busy: true, pending: false },
        { name: 'ai-sdlc-executor-beta', role: 'executor', busy: false, pending: false },
      ],
      problems: [],
    };
  },
  'extensions.list': (p) => {
    const query = String(p.query ?? '').toLowerCase();
    const items = SAMPLE_EXTENSIONS.filter(
      (e) =>
        (!p.kind || e.kind === p.kind) &&
        [e.name, e.source, e.plugin ?? ''].some((v) => v.toLowerCase().includes(query)),
    );
    return { ok: true, ...offsetPage(items), problems: [] };
  },
  'extensions.show': (p) => {
    const item = SAMPLE_EXTENSIONS.find((e) => e.id === p.id);
    return item
      ? {
          ok: true,
          item,
          text: `---\nname: ${item.name}\n---\n\n# ${item.name}\n\nSample text. <script>alert(1)</script> [a link](https://example.com)`,
          truncated: false,
          problems: [],
        }
      : { ok: false, reason: `no ${String(p.kind)} has this id` };
  },
  'config.files': () => ({
    ok: true,
    maxBytes: 16384,
    files: [
      {
        name: 'pipeline.yaml',
        present: true,
        truncated: false,
        text: 'gates:\n  - build\n  - test\n',
      },
      {
        name: 'agent-role.yaml',
        present: true,
        truncated: false,
        text: 'governance:\n  allowMerge: onGreenClean\n',
      },
      { name: 'gates.yaml', present: false, truncated: false, text: '' },
    ],
  }),
};

/** A `ViewApi` that answers from the sample data; an unknown call fails like a refused one. */
export const sampleApi: ViewApi = {
  call: ((name: string, params: Record<string, unknown>, project: string) => {
    const h = handlers[name];
    return h
      ? Promise.resolve(h(params ?? {}, project))
      : Promise.reject(new Error(`no sample for ${name}`));
  }) as ViewApi['call'],
  subscribeEvents: (_listener: (event: ControlEvent) => void) => () => undefined,
  subscribeTerminal: () => () => undefined,
};

/** A store that holds a fixed snapshot, for the app shell in the gallery. */
export const sampleStore = {
  subscribe: () => () => undefined,
  getSnapshot: () => sampleSnapshot,
  api: sampleApi,
  start: () => Promise.resolve(),
  stop: () => undefined,
} as unknown as ServiceStore;

const sampleSnapshot = {
  status: { kind: 'connected', serviceVersion: '0.1.0', contractVersion: '1.0.0' },
  projects: [
    {
      id: 'ai-sdlc',
      root: '/work/ai-sdlc',
      available: true,
      counts: { waiting: 2, running: 1, failed: 1 },
    },
    {
      id: 'orchard',
      root: '/work/orchard',
      available: true,
      counts: { waiting: 0, running: 3, failed: 0 },
    },
    { id: 'old-project', root: '/work/old', available: false, counts: null },
  ],
};
