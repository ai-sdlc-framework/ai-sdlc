import { z } from 'zod';

/**
 * Every call of the control service, as a request schema and a response schema. The TypeScript
 * types are inferred from these schemas. A call marked `write: true` changes state; the others
 * change none. The set of write calls is closed (RFC-0066, DEC-0482): see {@link writeCallNames}.
 *
 * Records that a seam owns (a decision, a task, a roster entry) are loose objects: the fields a
 * client relies on are named and checked, and a field added later passes through.
 */

const count = z.number().int().nonnegative();
const nonEmpty = z.string().min(1).max(4096);

/** The spans `resources.read` serves a series for. */
export const RESOURCE_SPANS = ['1h', '24h', '14d'] as const;
export type ResourceSpan = (typeof RESOURCE_SPANS)[number];
/** The most points of a resource series. */
export const MAX_RESOURCE_POINTS = 500;

/** The most characters one `terminal.input` call carries (below the request frame limit). */
export const MAX_TERMINAL_INPUT = 16 * 1024;
const terminalCols = z.number().int().min(1).max(500);
const terminalRows = z.number().int().min(1).max(200);

// ── Paging, in the two forms the seams use ───────────────────────────────────

const offsetPage = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    total: count,
    offset: count,
    limit: count,
    nextOffset: count.nullable(),
  });

const cursorPage = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), cursor: z.string().nullable(), total: count });

const offsetRequest = {
  offset: count.optional(),
  limit: count.optional(),
};
const cursorRequest = {
  cursor: z.string().max(64).optional(),
  limit: count.optional(),
};
const rangeRequest = {
  offset: count.optional(),
  maxBytes: count.optional(),
};

const textRange = {
  text: z.string(),
  offset: count,
  bytes: count,
  totalBytes: count,
  nextOffset: count.nullable(),
};

// ── Records ──────────────────────────────────────────────────────────────────

const rosterEntry = z.looseObject({
  role: z.string(),
  name: z.string(),
  tmuxSession: z.string(),
  tmuxWindow: z.string(),
  paneId: z.string(),
  pid: z.number(),
  model: z.string(),
  permissionMode: z.string(),
  startedAt: z.string(),
  status: z.string(),
  project: z.string().optional(),
  taskId: z.string().optional(),
});

const statusRow = z.looseObject({
  entry: rosterEntry,
  state: z.string(),
  attached: z.boolean(),
});

const heldPr = z.object({
  pr: count,
  state: z.enum(['open', 'closed', 'merged', 'unknown']),
  updatedAt: z.string().optional(),
  ageMs: count.optional(),
  holdUntil: z.string(),
  source: z.literal('landing-record'),
});

const watchdogReport = z.looseObject({
  schemaVersion: z.string(),
  startedAt: z.string(),
  rows: z.array(z.looseObject({})),
});

const decision = z.looseObject({
  metadata: z.looseObject({ id: z.string() }),
  spec: z.looseObject({ options: z.array(z.looseObject({})) }),
  status: z.looseObject({ lifecycle: z.string() }),
});

const backlogTask = z.looseObject({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  priority: z.string(),
  labels: z.array(z.string()),
  dependencies: z.array(z.string()),
  fileLocation: z.enum(['open', 'completed']),
  filePath: z.string(),
  lastModified: z.string(),
});

/** One acceptance criterion of a task body: `- [x] #2 text`. */
const taskCriterion = z.object({
  number: z.number().int(),
  checked: z.boolean(),
  text: z.string(),
});

/** One `##` section of a task body, in file order. Acceptance criteria also carry parsed items. */
const taskSection = z.object({
  heading: z.string(),
  markdown: z.string(),
  criteria: z.array(taskCriterion).max(100).optional(),
});

/**
 * The detail of one task (`backlog.show`): the list record plus the frontmatter keys the backlog
 * uses, typed, and the body as ordered sections. A key the file lacks is absent.
 */
const backlogTaskDetail = backlogTask.extend({
  assignee: z.array(z.string()).optional(),
  references: z.array(z.string()).optional(),
  created_date: z.string().optional(),
  updated_date: z.string().optional(),
  completed_date: z.string().optional(),
  milestone: z.string().optional(),
  parent_task_id: z.string().optional(),
  parentTaskId: z.string().optional(),
  dispatchable: z.boolean().optional(),
  dispatchableReason: z.string().optional(),
  blocked: z.object({ reason: z.string().optional() }).optional(),
  permittedExternalPaths: z.array(z.string()).optional(),
  drift_status: z.string().optional(),
  sections: z.array(taskSection).max(32).optional(),
  /** True when the body was cut to the size bound. */
  sectionsTruncated: z.boolean().optional(),
});

const boardItem = z.object({
  taskId: z.string(),
  state: z.enum(['queued', 'inflight', 'done', 'failed']),
  title: z.string().optional(),
  held: z.boolean().optional(),
  heldReason: z.string().optional(),
  waitsOn: z.array(z.string()).optional(),
  executor: z.string().optional(),
  outcome: z.string().optional(),
  notes: z.string().optional(),
  prUrl: z.string().optional(),
  /** The task's pull request number, when the verdict or a landing record names one. */
  prNumber: z.number().int().positive().optional(),
  /** The pull request's state, omitted when it cannot be known from data already on disk. */
  prState: z
    .enum(['checks-running', 'checks-failing', 'checks-green', 'armed', 'merged'])
    .optional(),
  completedAt: z.string().optional(),
  /**
   * When the item entered its state (ISO): queued or held since, claimed at, or failed at. Absent
   * when the board does not record it; never defaulted.
   */
  since: z.string().optional(),
});

/** The longest `falsifiedBy` text an evidence claim carries. */
export const MAX_EVIDENCE_TEXT = 1000;
/** The most entry ids an evidence claim's `restsOn` carries. */
export const MAX_RESTS_ON = 50;
/** The longest draft text an evidence read carries. */
export const MAX_DRAFT_TEXT = 20_000;

const evidenceClaim = z.object({
  id: z.string(),
  kind: z.string(),
  claim: z.string(),
  source: z.unknown(),
  result: z.enum(['passed', 'failed']),
  failure: z.string().optional(),
  /** An assumption entry: what would show it wrong. Cut at {@link MAX_EVIDENCE_TEXT}. */
  falsifiedBy: z.string().max(MAX_EVIDENCE_TEXT).optional(),
  /** An assumption entry: the ids of the entries it rests on. At most {@link MAX_RESTS_ON}. */
  restsOn: z.array(z.string()).max(MAX_RESTS_ON).optional(),
});

/** The longest text of a `structure` block an evidence read carries (contract 1.15.0). */
export const MAX_STRUCTURE_TEXT = 1000;
/** The most links, options, or effects per option a `structure` block carries. */
export const MAX_STRUCTURE_ITEMS = 50;

const structureText = z.string().max(MAX_STRUCTURE_TEXT).optional();
const quotedText = z.object({ text: structureText, quote: structureText });
const basis = z.enum(['quoted', 'inferred']);

/** The links, option effects and undo cost the research recorded for one decision. */
const decisionStructure = z.object({
  situation: structureText,
  links: z
    .array(
      z.object({
        to: z.string(),
        type: z.enum(['settles', 'shapes', 'relates', 'rests-on']),
        basis,
        quote: structureText,
        note: structureText,
      }),
    )
    .max(MAX_STRUCTURE_ITEMS),
  options: z
    .array(
      z.object({
        id: z.string().max(MAX_STRUCTURE_TEXT),
        builds: quotedText.optional(),
        undo: quotedText
          .extend({ level: z.enum(['easy', 'hard', 'person']).optional() })
          .optional(),
        effects: z
          .array(
            quotedText.extend({
              kind: z.enum(['moot', 'changes', 'opens']),
              target: z.string().optional(),
              basis,
            }),
          )
          .max(MAX_STRUCTURE_ITEMS)
          .optional(),
      }),
    )
    .max(MAX_STRUCTURE_ITEMS),
});

const worktreeEntry = z.object({
  path: z.string(),
  branch: z.string().nullable(),
  taskId: z.string().nullable(),
  pr: z.object({ number: count, state: z.enum(['open', 'merged', 'closed']) }).nullable(),
  main: z.boolean(),
});

const diffFile = z.union([
  z.object({ path: z.string(), binary: z.literal(false), added: count, removed: count }),
  z.object({ path: z.string(), binary: z.literal(true) }),
]);

const diffRefused = z.object({
  ok: z.literal(false),
  reason: z.enum(['not-a-registered-worktree', 'no-base', 'git-failed', 'bad-file-path']),
});

const queryHit = z.object({
  id: z.string(),
  contentHash: z.string(),
  score: z.number(),
  citations: z.array(z.string()),
  tokens: count,
  layer: z.string(),
  excerpt: z.string().optional(),
});

const relatedHit = z.object({
  id: z.string(),
  type: z.string(),
  depth: count,
  from: z.string(),
  direction: z.enum(['out', 'in']),
});

const knowledgeNode = z.object({
  id: z.string(),
  title: z.string(),
  trunk: z.string(),
  type: z.string(),
  authority: z.string(),
  confidence: z.number(),
  superseded: z.boolean(),
  supersededBy: z.string().nullable(),
  distance: count,
});

const knowledgeRelation = knowledgeNode.extend({
  relation: z.string(),
  direction: z.enum(['out', 'in']),
});

const rfcSummary = z.object({
  id: z.string(),
  title: z.string(),
  lifecycle: z.string(),
  openQuestions: count,
});

/** A plan's stage (contract 1.21.0). */
const planStage = z.enum(['retired', 'implemented', 'decide', 'building', 'no-tasks', 'close']);

/** A plan's next step (contract 1.21.0); `id` is the task or question it names. */
const planNext = z.object({
  kind: z.enum([
    'none',
    'answer-question',
    'failed-task',
    'running-task',
    'claim-task',
    'queue-task',
    'blocked-task',
    'sign-off',
    'file-tasks',
    'mark-implemented',
  ]),
  text: z.string().max(200),
  id: z.string().optional(),
});

// Optional, so a client can still read a service older than 1.21.0.
const rfcListItem = rfcSummary.extend({
  taskTotal: count.optional(),
  landedCount: count.optional(),
  stage: planStage.optional(),
  next: planNext.optional(),
});

const memoryNote = z.object({
  file: z.string(),
  name: z.string(),
  description: z.string(),
  type: z.string(),
  bytes: count,
});

// ── Resources (contract 1.12.0) ──────────────────────────────────────────────

/** The newest sample as the sampler records it; fields it names may grow. */
const resourceSample = z.object({ ts: z.string(), sample: z.looseObject({}) });

/**
 * One point of a series. Each value is the highest of the samples the point covers, except
 * `diskFreeGb`, which is the lowest. A field is absent when no sample of the point measured it.
 */
const resourcePoint = z.object({
  ts: z.string(),
  /** Host CPU, percent. */
  cpu: z.number().optional(),
  /** One-minute load average. */
  load: z.number().optional(),
  usedMb: z.number().optional(),
  swapMb: z.number().optional(),
  procs: z.number().optional(),
  launchPerSec: z.number().optional(),
  /** The ai-sdlc groups together (every group except `other`). */
  sdlcCpu: z.number().optional(),
  sdlcRssMb: z.number().optional(),
  sdlcProcs: z.number().optional(),
  /** The least free space of a project's volume. */
  diskFreeGb: z.number().optional(),
});

const limitValue = z.union([z.number(), z.boolean()]).nullable();

const limitRow = z.object({
  name: z.string(),
  /** Null when no limit is set or it cannot be computed. */
  value: limitValue,
  unit: z.string(),
  /** Current use; null when `measured` is false. */
  current: z.number().nullable(),
  measured: z.boolean(),
  default: limitValue,
  source: z.enum(['env', 'file', 'code']),
  sourceName: z.string(),
  whenReached: z.string(),
  detail: z.string().optional(),
  /** On the effective executor cap: the name of the row that set it. */
  limitedBy: z.string().optional(),
});

// ── Drill-down reads (phase 7) ───────────────────────────────────────────────

/** The longest text a drill-down read returns, in bytes. */
export const MAX_ITEM_TEXT_BYTES = 32 * 1024;
/** The most lines a log tail returns. */
export const MAX_LOG_TAIL_LINES = 200;

/** An id the service did not list, or a value that looks like a path, is refused with a reason. */
const itemRefusal = z.object({
  ok: z.literal(false),
  reason: z.enum(['looks-like-a-path', 'not-in-list', 'no-record']),
});

/** A task id taken from a list the service returned; never a path. */
const itemId = z.string().min(1).max(64);

const escalationRef = z.object({
  taskId: z.string(),
  /** The file's name inside the escalations folder; never a path. */
  file: z.string(),
  answered: z.boolean(),
  createdAt: z.string().optional(),
  message: z.string().max(1000).optional(),
});

// ── Runs (contract 1.22.0, RFC-0072) ─────────────────────────────────────────

const runRow = z.object({
  runId: z.string(),
  taskId: z.string(),
  attempt: count,
  start: z.string(),
  end: z.string().optional(),
  outcome: z.string(),
  sessions: z.array(z.string()),
  agents: count,
  transcript: z.string(),
});

const runLogRecord = z.object({
  ts: z.string(),
  level: z.enum(['debug', 'info', 'warn', 'error', 'fatal']),
  source: z.string(),
  component: z.string(),
  msg: z.string(),
  taskId: z.string().optional(),
  traceId: z.string().optional(),
  project: z.string().optional(),
});

/** What a running run did last and what it waits for (1.24.0). */
const runLive = z.object({
  last: z
    .object({
      time: z.string(),
      speaker: z.enum(['person', 'agent', 'tool']),
      agent: z.string(),
      text: z.string(),
    })
    .optional(),
  /** Known facts only; empty when none supports a reason. */
  waiting: z.array(
    z.object({
      reason: z.enum(['test-slot', 'decision', 'permission-prompt', 'idle']),
      since: z.string().optional(),
      /** The decision's id, or the executor that shows the prompt. */
      detail: z.string().optional(),
    }),
  ),
});

/** A run of another project is answered as one that is not in the record. */
const runRefusal = z.object({
  ok: z.literal(false),
  reason: z.enum(['not-a-run-id', 'not-in-record', 'bad-since', 'no-such-call']),
});

/** An agent or tool-call id: no separator and no dot, so never a path. */
const runPartId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

// ── Write calls (phase 5) ────────────────────────────────────────────────────

const refusal = z.object({ ok: z.literal(false), reason: z.string() });

const downOutcome = z.looseObject({
  name: z.string(),
  role: z.string(),
  requeued: z.string().optional(),
  forced: z.boolean(),
  fallback: z.string().optional(),
});

/** The longest reason a hold carries. */
export const MAX_HOLD_REASON = 1000;
/** The most executors one `up` starts. */
export const MAX_UP_EXECUTORS = 16;

// ── Loadout (contract 1.14.0) ────────────────────────────────────────────────

/** The roles a loadout is set for. */
export const LOADOUT_ROLES = ['planner', 'operator-dispatch', 'executor'] as const;
export type LoadoutRole = (typeof LOADOUT_ROLES)[number];

/** The most rows `hierarchy.loadout` returns. */
export const MAX_LOADOUT_ROWS = 500;
const loadoutKind = z.enum(['plugin', 'server', 'connectors']);
const loadoutCell = z.object({ on: z.boolean(), blocked: z.string().optional() });

/** One plugin, tool server or the account connectors: names and origin only. */
const loadoutRow = z.object({
  kind: loadoutKind,
  name: z.string(),
  origin: z.enum(['user', 'project', 'plugin']),
  plugin: z.string().optional(),
  locked: z.string().optional(),
  roles: z.object({
    planner: loadoutCell,
    'operator-dispatch': loadoutCell,
    executor: loadoutCell,
  }),
});

// ── The calls ────────────────────────────────────────────────────────────────

const graphNode = z.object({
  id: z.string(),
  summary: z.string().max(MAX_STRUCTURE_TEXT),
  open: z.boolean(),
  needsPerson: z.boolean(),
  hasBlock: z.boolean(),
  settles: count,
  affects: count,
  options: z
    .array(
      z.object({
        id: z.string().max(MAX_STRUCTURE_TEXT),
        effects: z
          .array(
            z.object({
              kind: z.enum(['moot', 'changes', 'opens']),
              target: z.string().optional(),
              basis,
            }),
          )
          .max(MAX_STRUCTURE_ITEMS),
      }),
    )
    .max(MAX_STRUCTURE_ITEMS),
  /** Opened by an automatic alarm; the map leaves it out (contract 1.18.0). */
  alarm: z.boolean().optional(),
});

const graphLink = z.object({
  from: z.string(),
  to: z.string(),
  type: z.enum(['settles', 'shapes', 'relates', 'rests-on']),
  basis,
});

/** The kinds of extension a session can load (contract 1.22.0, RFC-0073). */
export const EXTENSION_KINDS = [
  'plugin',
  'agent',
  'skill',
  'command',
  'hook',
  'rule',
  'mcp',
] as const;
/** Which copy of a name a session uses (DEC-0747). */
export const EXTENSION_MARKS = ['in use', 'replaced', 'switched off', 'not known'] as const;
/** The most items one page of `extensions.list` holds. */
export const MAX_EXTENSION_PAGE = 200;
/** The most characters of one item `extensions.show` returns. */
export const MAX_EXTENSION_TEXT = 64 * 1024;
const extensionItem = z.object({
  id: z.string(),
  kind: z.enum(EXTENSION_KINDS),
  name: z.string(),
  source: z.enum(['project', 'user', 'plugin']),
  file: z.string(),
  route: z.enum(['pull-request', 'user-file', 'read-only']),
  /** Why the item is read-only. */
  reason: z.string().optional(),
  /** A project file that git ignores. */
  ignored: z.boolean().optional(),
  plugin: z.string().optional(),
  mark: z.enum(EXTENSION_MARKS),
});
const extensionProblems = z.array(z.string()).max(51);

export const calls = {
  meta: {
    request: z.object({}),
    response: z.object({
      serviceVersion: z.string(),
      contractVersion: z.string(),
      /** The name the service gives the project in its events. */
      project: z.string(),
      /** Who the service records as the author of a write: the local operator it runs for. */
      operator: z.string().optional(),
    }),
  },

  // The projects the service serves (phase 3). Needs no project of its own.
  'projects.list': {
    request: z.object({}),
    response: z.object({
      projects: z.array(
        z.object({
          /** The name the project goes by in a call's `project` and in its events. */
          id: z.string(),
          root: z.string(),
          /** False when the registered root no longer exists. */
          available: z.boolean(),
        }),
      ),
    }),
  },

  // Resources. `resources.read` is of the machine and needs no project.
  'resources.read': {
    request: z.object({ span: z.enum(RESOURCE_SPANS).optional() }),
    response: z.object({
      newest: resourceSample.nullable(),
      span: z.enum(RESOURCE_SPANS),
      points: z.array(resourcePoint).max(MAX_RESOURCE_POINTS),
    }),
  },
  'resources.limits': {
    request: z.object({}),
    response: z.object({ measuredAt: z.string(), rows: z.array(limitRow) }),
  },

  // The warnings about the host the service holds open (contract 1.13.0). Needs no project.
  'resources.warnings': {
    request: z.object({}),
    response: z.object({
      warnings: z.array(z.object({ id: z.string(), since: z.string(), text: z.string() })).max(6),
    }),
  },

  // The transcripts of this machine (contract 1.20.0, AISDLC-1815). Needs no project.
  'transcripts.read': {
    request: z.object({}),
    response: z.object({
      /** `cleanupPeriodDays` of the Claude Code settings; null when it cannot be read. */
      days: z.number().nullable(),
      daysIsDefault: z.boolean(),
      settingsError: z.string().nullable(),
      limitGb: count,
      /** Null, with the figures below, until the first measurement. */
      measuredAt: z.string().nullable(),
      bytes: count.nullable(),
      files: count.nullable(),
      oldestAt: z.string().nullable(),
      growthBytesPerDay: count.nullable(),
      expectedBytes: count.nullable(),
    }),
  },

  // Agent runs (contract 1.22.0, AISDLC-1905): what `cli-runs` reads, for the project of the call.
  'runs.list': {
    request: z.object({
      task: z.string().max(64).optional(),
      /** As `cli-runs --since`: `7d`, `2h`, or an ISO time. */
      since: z.string().max(64).optional(),
      canary: z.boolean().optional(),
      ...cursorRequest,
    }),
    response: z.union([
      cursorPage(runRow).extend({ ok: z.literal(true), recordedSince: z.string().optional() }),
      runRefusal,
    ]),
  },
  /** One run and a page of its log records, in the order of `cli-logs --trace`. */
  'runs.show': {
    request: z.object({
      runId: nonEmpty,
      logCursor: z.string().max(64).optional(),
      logLimit: count.optional(),
    }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        run: runRow.extend({
          agentList: z.array(z.object({ agentId: z.string(), agentType: z.string() })),
          live: runLive.optional(),
        }),
        /** With what `cli-logs` counts beside the records (1.23.0). */
        logs: cursorPage(runLogRecord).extend({
          /** Matching records left out because they name no project. */
          noProject: count.optional(),
          skipped: z
            .object({ missing: z.array(z.string()), malformed: count, partial: count })
            .optional(),
        }),
      }),
      runRefusal,
    ]),
  },
  /**
   * A page of a run's redacted transcript; `page` is the `next` of the page before. With `entry`
   * (the `id` of a tool line) that one call with its input and output.
   */
  'runs.transcript': {
    request: z.object({
      runId: nonEmpty,
      /** `main`, or an id of `agentList`. */
      agentId: runPartId.optional(),
      page: z
        .string()
        .max(32 * 1024)
        .optional(),
      entry: runPartId.optional(),
    }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        note: z.string(),
        state: z.enum(['ok', 'deleted', 'no-session', 'no-harness', 'refused']),
        entries: z.array(
          z.object({
            time: z.string(),
            speaker: z.enum(['person', 'agent', 'tool']),
            agent: z.string(),
            text: z.string(),
            id: z.string().optional(),
          }),
        ),
        next: z.string().optional(),
        notices: z.array(z.string()),
      }),
      z.object({
        ok: z.literal(true),
        note: z.string(),
        call: z.object({
          id: z.string(),
          time: z.string(),
          agent: z.string(),
          tool: z.string(),
          input: z.unknown(),
          output: z.string().optional(),
          isError: z.boolean().optional(),
          notices: z.array(z.string()),
        }),
      }),
      runRefusal,
    ]),
  },

  // The running version and the automatic rebuild (contract 1.16.0). Needs no project.
  'update.status': {
    request: z.object({}),
    response: z.object({
      running: z.string().optional(),
      main: z.string().optional(),
      behind: z.boolean(),
      autoUpdate: z.boolean(),
      build: z.object({
        status: z.enum(['none', 'building', 'ok', 'failed']),
        commit: z.string().optional(),
        error: z.string().max(8192).optional(),
      }),
      newerBuildWaiting: z.boolean(),
      appBuildStamp: z.string().optional(),
    }),
  },

  // ./hierarchy
  'hierarchy.roster': {
    request: z.object(cursorRequest),
    response: cursorPage(rosterEntry),
  },
  'hierarchy.status': {
    request: z.object(cursorRequest),
    response: cursorPage(statusRow),
  },
  'hierarchy.boardCounts': {
    request: z.object({}),
    response: z.object({ queued: count, inflight: count, done: count, failed: count }),
  },
  'hierarchy.boardItems': {
    request: z.object({
      state: z.enum(['queued', 'inflight', 'done', 'failed']).optional(),
      ...cursorRequest,
    }),
    response: cursorPage(boardItem),
  },
  'hierarchy.heldPrs': {
    request: z.object(cursorRequest),
    response: cursorPage(heldPr),
  },
  'hierarchy.watchdog': {
    request: z.object({}),
    response: z.object({ report: watchdogReport.nullable() }),
  },
  /** The verdict (or diagnostic) of a failed or done task. The id must be on the project's board. */
  'hierarchy.verdict': {
    request: z.object({ taskId: itemId }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        taskId: z.string(),
        state: z.enum(['done', 'failed']),
        kind: z.enum(['verdict', 'diagnostic']),
        outcome: z.string().optional(),
        prUrl: z.string().optional(),
        completedAt: z.string().optional(),
        text: z.string().max(MAX_ITEM_TEXT_BYTES),
        truncated: z.boolean(),
      }),
      itemRefusal,
    ]),
  },
  /** Escalations with no answer, one per task, newest first. */
  'hierarchy.escalations': {
    request: z.object(cursorRequest),
    response: cursorPage(escalationRef),
  },
  /** The newest escalation file of a task. The id must come from `hierarchy.escalations` or a board list. */
  'hierarchy.escalation': {
    request: z.object({ taskId: itemId }),
    response: z.union([
      escalationRef.extend({
        ok: z.literal(true),
        text: z.string().max(MAX_ITEM_TEXT_BYTES),
        truncated: z.boolean(),
      }),
      itemRefusal,
    ]),
  },
  /**
   * The last lines of the log a task left. It can show a secret a session printed: it is returned to
   * the asking connection only and is never put in an event.
   */
  'hierarchy.logTail': {
    request: z.object({ taskId: itemId, lines: count.optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        taskId: z.string(),
        lines: z.array(z.string().max(1000)).max(MAX_LOG_TAIL_LINES),
        truncated: z.boolean(),
      }),
      itemRefusal,
    ]),
  },
  'hierarchy.paneTail': {
    request: z.object({ session: nonEmpty, lines: count.optional() }),
    response: z.object({
      tail: z
        .object({ session: z.string(), lines: z.array(z.string()), truncated: z.boolean() })
        .nullable(),
    }),
  },

  /** What each role's sessions load, and the sessions still running an older set. */
  'hierarchy.loadout': {
    request: z.object({}),
    response: z.union([
      z.object({
        ok: z.literal(true),
        rows: z.array(loadoutRow).max(MAX_LOADOUT_ROWS),
        old: z.array(
          z.object({
            name: z.string(),
            role: z.enum(LOADOUT_ROLES),
            busy: z.boolean(),
            /** A restart was asked for and waits for the session to become idle. */
            pending: z.boolean(),
          }),
        ),
        problems: z.array(z.string()),
      }),
      refusal,
    ]),
  },

  /**
   * Everything a session of the project can load (contract 1.22.0, AISDLC-1910): names, files and
   * marks, no text. The filters work on the whole list, not on one page.
   */
  'extensions.list': {
    request: z.object({
      ...offsetRequest,
      kind: z.enum(EXTENSION_KINDS).optional(),
      query: z.string().max(200).optional(),
    }),
    response: z.union([
      offsetPage(extensionItem).extend({
        ok: z.literal(true),
        items: z.array(extensionItem).max(MAX_EXTENSION_PAGE),
        problems: extensionProblems,
      }),
      refusal,
    ]),
  },
  /** One item with its text, credentials removed. Takes an id of the list, never a path. */
  'extensions.show': {
    request: z.object({ kind: z.enum(EXTENSION_KINDS), id: z.string().max(64) }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        item: extensionItem,
        text: z.string().max(MAX_EXTENSION_TEXT),
        truncated: z.boolean(),
        problems: extensionProblems,
      }),
      refusal,
    ]),
  },

  // ./decisions
  'decisions.list': {
    // `state` (contract 1.11.0): only the decisions still open, or only the closed ones
    // (answered, superseded, archived, withdrawn). `total` and `nextCursor` follow it.
    request: z.object({ ...cursorRequest, state: z.enum(['open', 'closed']).optional() }),
    response: z.object({
      items: z.array(decision),
      total: count,
      nextCursor: z.string().nullable(),
      skipped: count,
    }),
  },
  'decisions.show': {
    request: z.object({ decisionId: nonEmpty }),
    response: z.union([
      z.looseObject({
        found: z.literal(true),
        decision,
        options: z.array(z.looseObject({})),
        recommendedOptionId: z.string().optional(),
        ledgerPath: z.string().optional(),
      }),
      z.object({ found: z.literal(false), decisionId: z.string() }),
    ]),
  },

  'decisions.evidence': {
    request: z.object({ decisionId: nonEmpty }),
    response: z.discriminatedUnion('status', [
      z.object({
        status: z.literal('ledger'),
        decisionId: z.string(),
        ok: z.boolean(),
        researchedBy: z.string().optional(),
        researchedAt: z.string().optional(),
        claims: z.array(evidenceClaim),
        failures: z.array(z.object({ entry: z.string(), reason: z.string() })),
        /** The draft the research covered, or null when none is stored. */
        draft: z.string().max(MAX_DRAFT_TEXT).nullable(),
        /** Absent when the ledger records no links or option effects (contract 1.15.0). */
        structure: decisionStructure.optional(),
      }),
      z.object({
        status: z.literal('no-ledger'),
        decisionId: z.string(),
        draft: z.null().optional(),
      }),
      z.object({
        status: z.literal('malformed'),
        decisionId: z.string(),
        message: z.string(),
        draft: z.null().optional(),
      }),
    ]),
  },

  /**
   * The decision map (contract 1.17.0, AISDLC-1746): the open decisions, the closed ones they rest
   * on, the links between them and the best order to answer. A link leads from the decision that
   * bears on the other, so a `rests-on` link leads from the settled one.
   */
  'decisions.graph': {
    request: z.object({}),
    response: z.object({
      nodes: z.array(graphNode),
      links: z.array(graphLink),
      order: z.array(z.string()),
      withoutBlock: count,
      missingLinks: count,
      /**
       * What a map of everything adds to `nodes` and `links`: the settled decisions that have a
       * link (contract 1.18.0, AISDLC-1803).
       */
      settled: z.object({ nodes: z.array(graphNode), links: z.array(graphLink) }).optional(),
    }),
  },

  /** The research state of one decision (AISDLC-1662): the request record, else the ledger. */
  'decisions.researchStatus': {
    request: z.object({ decisionId: nonEmpty }),
    response: z.discriminatedUnion('state', [
      z.object({ state: z.literal('none'), decisionId: z.string() }),
      z.object({
        state: z.literal('requested'),
        decisionId: z.string(),
        requestedAt: z.string(),
        note: z.string().optional(),
      }),
      z.object({
        state: z.literal('running'),
        decisionId: z.string(),
        requestedAt: z.string(),
        startedAt: z.string(),
        session: z.string(),
      }),
      z.object({
        state: z.literal('failed'),
        decisionId: z.string(),
        failedAt: z.string(),
        reason: z.string(),
      }),
      z.object({ state: z.literal('ledger'), decisionId: z.string(), ok: z.boolean() }),
    ]),
  },

  /**
   * The free-text answer of one decision and what the planner proposed for it (AISDLC-1663).
   */
  'decisions.proposalStatus': {
    request: z.object({ decisionId: nonEmpty }),
    response: z.discriminatedUnion('state', [
      z.object({ state: z.literal('none'), decisionId: z.string() }),
      z.object({
        state: z.literal('requested'),
        decisionId: z.string(),
        requestedAt: z.string(),
        text: z.string(),
      }),
      z.object({
        state: z.literal('proposed'),
        decisionId: z.string(),
        requestedAt: z.string(),
        text: z.string(),
        proposal: z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('option'),
            optionId: z.string(),
            condition: z.string().optional(),
          }),
          z.object({ kind: z.literal('new'), optionId: z.string(), description: z.string() }),
        ]),
      }),
      z.object({
        state: z.literal('failed'),
        decisionId: z.string(),
        requestedAt: z.string(),
        text: z.string(),
        reason: z.string(),
      }),
    ]),
  },

  // ./knowledge
  'knowledge.query': {
    request: z.object({
      text: nonEmpty,
      budget: count.optional(),
      minScore: z.number().min(0).max(1).optional(),
      ...offsetRequest,
    }),
    response: offsetPage(queryHit),
  },
  'knowledge.related': {
    request: z.object({
      id: nonEmpty,
      depth: count.optional(),
      types: z.array(nonEmpty).max(64).optional(),
      direction: z.enum(['out', 'in', 'both']).optional(),
      ...offsetRequest,
    }),
    response: offsetPage(relatedHit),
  },
  'knowledge.graph': {
    request: z.object({
      id: nonEmpty.optional(),
      depth: count.optional(),
      trunk: nonEmpty.optional(),
      type: nonEmpty.optional(),
      relations: z.array(nonEmpty).max(64).optional(),
      maxNodes: count.optional(),
    }),
    response: z.object({
      nodes: z.array(z.string()),
      summaries: z.array(knowledgeNode),
      hidden: count,
      beyond: count,
      edges: z.array(z.object({ src: z.string(), type: z.string(), dst: z.string() })),
      depth: count,
      depthLimited: z.boolean(),
      nodesLimited: z.boolean(),
    }),
  },
  'knowledge.tree': {
    request: z.object({
      trunk: nonEmpty.optional(),
      type: nonEmpty.optional(),
      text: nonEmpty.optional(),
      ...offsetRequest,
    }),
    response: offsetPage(knowledgeNode).extend({
      trunks: z.array(
        z.object({
          trunk: z.string(),
          count,
          types: z.array(z.object({ type: z.string(), count })),
        }),
      ),
      all: count,
    }),
  },
  'knowledge.get': {
    request: z.object({ id: nonEmpty }),
    response: z.object({
      entry: knowledgeNode
        .extend({
          value: z.string(),
          scope: z.string(),
          source: z.string(),
          observed: z.string(),
          decay: z.string(),
          reverify: z.string().nullable(),
          proof: z
            .object({ id: z.string(), kind: z.enum(['decision', 'task', 'rfc', 'other']) })
            .nullable(),
          relations: z.array(knowledgeRelation),
          relationsTotal: count,
        })
        .nullable(),
    }),
  },

  // ./backlog
  'backlog.list': {
    request: z.object({ state: z.enum(['open', 'completed']), ...cursorRequest }),
    response: cursorPage(backlogTask).extend({ error: z.string().nullable() }),
  },
  'backlog.show': {
    request: z.object({ taskId: nonEmpty }),
    response: z.object({ task: backlogTaskDetail.nullable() }),
  },

  // ./worktrees
  'worktrees.list': {
    request: z.object(cursorRequest),
    response: cursorPage(worktreeEntry),
  },
  'worktrees.diffSummary': {
    request: z.object({ worktree: nonEmpty, maxFiles: count.optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        base: z.string(),
        files: z.array(diffFile),
        totalFiles: count,
        omitted: count,
        maxFiles: count,
      }),
      diffRefused,
    ]),
  },
  'worktrees.fileDiff': {
    request: z.object({ worktree: nonEmpty, file: nonEmpty, maxBytes: count.optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        path: z.string(),
        binary: z.boolean(),
        diff: z.string(),
        truncated: z.boolean(),
        maxBytes: count,
      }),
      diffRefused,
    ]),
  },

  // ./config (phase 4): plain configuration files under `.ai-sdlc/`, from a fixed list in the service
  'config.files': {
    request: z.object({ name: nonEmpty.optional(), maxBytes: count.optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        files: z.array(
          z.object({
            name: z.string(),
            present: z.boolean(),
            text: z.string(),
            bytes: count,
            truncated: z.boolean(),
          }),
        ),
        maxBytes: count,
      }),
      z.object({ ok: z.literal(false), reason: z.literal('not-a-config-file') }),
    ]),
  },

  // ./rfcs
  'rfcs.list': {
    request: z.object(offsetRequest),
    // `retired` (contract 1.19.0): superseded and archived documents of `plans.docsDir`.
    // `stages` and `nextPlanId` (contract 1.21.0) describe the whole list, not the page.
    response: offsetPage(rfcListItem).extend({
      retired: count.optional(),
      stages: z
        .object({
          implemented: count,
          decide: count,
          building: count,
          'no-tasks': count,
          close: count,
        })
        .optional(),
      nextPlanId: z.string().nullable().optional(),
    }),
  },
  'rfcs.show': {
    request: z.object({ id: nonEmpty, ...rangeRequest }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        id: z.string(),
        title: z.string(),
        lifecycle: z.string(),
        ...textRange,
      }),
      z.object({ ok: z.literal(false), error: z.literal('not-found'), id: z.string() }),
    ]),
  },

  'rfcs.detail': {
    request: z.object({ id: nonEmpty }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        id: z.string(),
        title: z.string(),
        lifecycle: z.string(),
        summary: z.string().max(600),
        questions: z
          .array(z.object({ id: z.string(), title: z.string(), open: z.boolean() }))
          .max(50),
        questionTotal: count,
        tasks: z
          .array(
            z.object({
              id: z.string(),
              title: z.string(),
              status: z.string(),
              landed: z.boolean(),
            }),
          )
          .max(200),
        taskTotal: count,
        landedCount: count,
        stage: planStage.optional(),
        next: planNext.optional(),
        /** Documents only (contract 1.19.0): null when the document has no goal section. */
        goal: z.string().max(600).nullable().optional(),
      }),
      z.object({ ok: z.literal(false), error: z.literal('not-found'), id: z.string() }),
    ]),
  },

  // ./memory
  'memory.list': {
    request: z.object(offsetRequest),
    response: offsetPage(memoryNote),
  },
  'memory.show': {
    request: z.object({ file: nonEmpty, ...rangeRequest }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        file: z.string(),
        name: z.string(),
        type: z.string(),
        ...textRange,
      }),
      z.object({ ok: z.literal(false), error: z.literal('not-found'), file: z.string() }),
    ]),
  },

  // ── The write calls: exactly this set, no call for anything else (RFC-0066, DEC-0482) ──

  /** Answers a decision through the function the CLI uses; a refusal comes back with its reason. */
  'decisions.answer': {
    write: true,
    request: z.object({
      decisionId: nonEmpty,
      optionId: nonEmpty,
      /** Required, as for the CLI: why this option was chosen. */
      rationale: nonEmpty,
      /** Must be the operator the service reports in `meta`; the service refuses any other. */
      by: nonEmpty,
    }),
    response: z.union([
      z.looseObject({
        ok: z.literal(true),
        decisionId: z.string(),
        chosenOptionId: z.string(),
        event: z.looseObject({}),
      }),
      refusal,
    ]),
  },
  /**
   * Records a request for research on an open decision; a repeat request replaces it. It starts no
   * agent: the planner picks the request up (AISDLC-1662). The service tells the running planner;
   * `plannerNotice` says whether that notice was queued for delivery, not that the planner
   * received it (AISDLC-1665).
   */
  'decisions.requestResearch': {
    write: true,
    request: z.object({ decisionId: nonEmpty, note: z.string().max(4000).optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        decisionId: z.string(),
        requestedAt: z.string(),
        plannerNotice: z.enum(['queued', 'no-planner', 'not-queued']).optional(),
      }),
      refusal,
    ]),
  },
  /**
   * Records the operator's free-text answer for the planner to read; a repeat replaces it. It
   * answers nothing and starts no agent (AISDLC-1663). `plannerNotice` as for research.
   */
  'decisions.requestProposal': {
    write: true,
    request: z.object({ decisionId: nonEmpty, text: nonEmpty.max(4000) }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        decisionId: z.string(),
        requestedAt: z.string(),
        plannerNotice: z.enum(['queued', 'no-planner', 'not-queued']).optional(),
      }),
      refusal,
    ]),
  },
  /**
   * Answers a decision with what the planner proposed for the request `requestedAt`, adding the
   * option when it is a new one; the reason recorded is the operator's own text (AISDLC-1663).
   */
  'decisions.acceptProposal': {
    write: true,
    request: z.object({ decisionId: nonEmpty, requestedAt: nonEmpty }),
    response: z.union([
      z.looseObject({
        ok: z.literal(true),
        decisionId: z.string(),
        chosenOptionId: z.string(),
        event: z.looseObject({}),
      }),
      refusal,
    ]),
  },
  /** Drops the request `requestedAt` and its proposal; the decision stays open (AISDLC-1663). */
  'decisions.discardProposal': {
    write: true,
    request: z.object({ decisionId: nonEmpty, requestedAt: nonEmpty }),
    response: z.union([z.object({ ok: z.literal(true), decisionId: z.string() }), refusal]),
  },
  'hierarchy.up': {
    write: true,
    request: z.object({ executors: count.max(MAX_UP_EXECUTORS).optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        started: z.array(rosterEntry),
        existing: z.array(rosterEntry),
        warnings: z.array(z.string()),
      }),
      refusal,
    ]),
  },
  'hierarchy.down': {
    write: true,
    request: z.object({ session: nonEmpty.optional() }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        stopped: z.array(downOutcome),
        refused: z.array(z.object({ name: z.string(), reason: z.string() })),
      }),
      refusal,
    ]),
  },
  'hierarchy.restart': {
    write: true,
    // `loadout` (contract 1.14.0): only the sessions on an old loadout; busy ones restart later.
    request: z.object({
      session: nonEmpty.optional(),
      all: z.boolean().optional(),
      loadout: z.boolean().optional(),
    }),
    response: z.union([z.looseObject({ ok: z.literal(true) }), refusal]),
  },
  'hierarchy.setLoadout': {
    write: true,
    request: z.object({
      role: z.enum(LOADOUT_ROLES),
      kind: loadoutKind,
      name: nonEmpty.optional(),
      on: z.boolean(),
    }),
    response: z.union([z.object({ ok: z.literal(true) }), refusal]),
  },
  /**
   * Sets how long Claude Code keeps transcripts (`cleanupPeriodDays`, this one key of its settings)
   * and the size limit of this machine (contract 1.20.0, AISDLC-1815). A lower number of days is
   * answered with what it deletes until `confirmLower` is sent. Needs no project.
   */
  'transcripts.set': {
    write: true,
    request: z.object({
      cleanupPeriodDays: z.number().int().min(7).max(365).optional(),
      limitGb: z.number().int().min(1).max(100_000).optional(),
      confirmLower: z.boolean().optional(),
    }),
    response: z.union([
      z.object({ ok: z.literal(true) }),
      z.object({
        ok: z.literal(false),
        reason: z.string(),
        confirm: z.object({ files: count, bytes: count }),
      }),
      refusal,
    ]),
  },
  'hierarchy.hold': {
    write: true,
    request: z.object({ reason: z.string().min(1).max(MAX_HOLD_REASON) }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        held: z.object({ reason: z.string(), by: z.string() }),
      }),
      refusal,
    ]),
  },
  'hierarchy.resume': {
    write: true,
    request: z.object({}),
    response: z.union([z.object({ ok: z.literal(true), resumed: z.boolean() }), refusal]),
  },
  /** Opens an entry of the worktree list in the editor; changes no state. */
  'worktrees.openInEditor': {
    write: true,
    request: z.object({ worktree: nonEmpty }),
    response: z.union([z.object({ ok: z.literal(true) }), refusal]),
  },
  /**
   * Registers a project folder with the service (`projects.add`). It needs no project of its own,
   * like `projects.list`. The service writes the registry in its own configuration directory and
   * nothing under the project. `added` is false when the root was already registered.
   */
  'projects.add': {
    write: true,
    request: z.object({ root: nonEmpty }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        project: z.object({ id: z.string(), root: z.string(), available: z.boolean() }),
        added: z.boolean(),
      }),
      refusal,
    ]),
  },
  /** Opens a roster session in a terminal outside the app; changes no state. */
  'hierarchy.openTerminal': {
    write: true,
    request: z.object({ session: nonEmpty }),
    response: z.union([z.object({ ok: z.literal(true) }), refusal]),
  },
  /**
   * Attaches a terminal of this connection to a roster session's tmux session (RFC-0066 OQ-4,
   * DEC-0494). Its output arrives as `terminal` frames on this connection only. Input is a write.
   */
  'terminal.open': {
    write: true,
    request: z.object({ session: nonEmpty, cols: terminalCols, rows: terminalRows }),
    response: z.union([
      z.object({
        ok: z.literal(true),
        terminal: z.string(),
        /** Not sent since AISDLC-1635: the session window takes the requested size. */
        size: z.object({ cols: z.number().int().min(1), rows: z.number().int().min(1) }).optional(),
      }),
      z.object({ ok: z.literal(false), unavailable: z.literal(true), reason: z.string() }),
      refusal,
    ]),
  },
  /** Sends keys to a terminal this connection opened; the service adds none of its own. */
  'terminal.input': {
    write: true,
    request: z.object({ terminal: nonEmpty, data: z.string().min(1).max(MAX_TERMINAL_INPUT) }),
    response: z.union([z.object({ ok: z.literal(true) }), refusal]),
  },
  /** Sets the size of the app's client; the session's window takes it while attached. */
  'terminal.resize': {
    write: true,
    request: z.object({ terminal: nonEmpty, cols: terminalCols, rows: terminalRows }),
    response: z.union([z.object({ ok: z.literal(true) }), refusal]),
  },
  /** Ends the attachment; the tmux session keeps running. */
  'terminal.close': {
    write: true,
    request: z.object({ terminal: nonEmpty }),
    response: z.union([z.object({ ok: z.literal(true) }), refusal]),
  },
} as const;

/** The calls that act on a terminal of the calling connection. */
export const terminalCallNames = [
  'terminal.open',
  'terminal.input',
  'terminal.resize',
  'terminal.close',
] as const;
export type TerminalCallName = (typeof terminalCallNames)[number];

export type CallName = keyof typeof calls;
export type CallRequest<N extends CallName> = z.input<(typeof calls)[N]['request']>;
export type CallResponse<N extends CallName> = z.output<(typeof calls)[N]['response']>;

export const callNames = Object.keys(calls) as CallName[];

const markedWrite = (name: CallName): boolean => 'write' in calls[name];

/** The calls that change state, or start a program: the closed set of the first version. */
export const writeCallNames = callNames.filter(markedWrite) as WriteCallName[];
/** Every call that changes nothing. */
export const readCallNames = callNames.filter((n) => !markedWrite(n)) as ReadCallName[];

export type WriteCallName = {
  [N in CallName]: (typeof calls)[N] extends { write: true } ? N : never;
}[CallName];
export type ReadCallName = Exclude<CallName, WriteCallName>;

export function isCallName(name: string): name is CallName {
  return Object.prototype.hasOwnProperty.call(calls, name);
}
