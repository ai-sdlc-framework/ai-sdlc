import { z } from 'zod';

/**
 * Every call of the control service, as a request schema and a response schema. The TypeScript
 * types are inferred from these schemas. No call here changes state.
 *
 * Records that a seam owns (a decision, a task, a roster entry) are loose objects: the fields a
 * client relies on are named and checked, and a field added later passes through.
 */

const count = z.number().int().nonnegative();
const nonEmpty = z.string().min(1).max(4096);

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
});

const evidenceClaim = z.object({
  id: z.string(),
  kind: z.string(),
  claim: z.string(),
  source: z.unknown(),
  result: z.enum(['passed', 'failed']),
  failure: z.string().optional(),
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
});

const relatedHit = z.object({
  id: z.string(),
  type: z.string(),
  depth: count,
  from: z.string(),
  direction: z.enum(['out', 'in']),
});

const rfcSummary = z.object({
  id: z.string(),
  title: z.string(),
  lifecycle: z.string(),
  openQuestions: count,
});

const memoryNote = z.object({
  file: z.string(),
  name: z.string(),
  description: z.string(),
  type: z.string(),
  bytes: count,
});

// ── The calls ────────────────────────────────────────────────────────────────

export const calls = {
  meta: {
    request: z.object({}),
    response: z.object({
      serviceVersion: z.string(),
      contractVersion: z.string(),
      /** The name the service gives the project in its events. */
      project: z.string(),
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
  'hierarchy.paneTail': {
    request: z.object({ session: nonEmpty, lines: count.optional() }),
    response: z.object({
      tail: z
        .object({ session: z.string(), lines: z.array(z.string()), truncated: z.boolean() })
        .nullable(),
    }),
  },

  // ./decisions
  'decisions.list': {
    request: z.object(cursorRequest),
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
      }),
      z.object({ status: z.literal('no-ledger'), decisionId: z.string() }),
      z.object({ status: z.literal('malformed'), decisionId: z.string(), message: z.string() }),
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
      edges: z.array(z.object({ src: z.string(), type: z.string(), dst: z.string() })),
      depth: count,
      depthLimited: z.boolean(),
      nodesLimited: z.boolean(),
    }),
  },

  // ./backlog
  'backlog.list': {
    request: z.object({ state: z.enum(['open', 'completed']), ...cursorRequest }),
    response: cursorPage(backlogTask).extend({ error: z.string().nullable() }),
  },
  'backlog.show': {
    request: z.object({ taskId: nonEmpty }),
    response: z.object({ task: backlogTask.nullable() }),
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
    response: offsetPage(rfcSummary),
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
} as const;

export type CallName = keyof typeof calls;
export type CallRequest<N extends CallName> = z.input<(typeof calls)[N]['request']>;
export type CallResponse<N extends CallName> = z.output<(typeof calls)[N]['response']>;

export const callNames = Object.keys(calls) as CallName[];

export function isCallName(name: string): name is CallName {
  return Object.prototype.hasOwnProperty.call(calls, name);
}
