import { z } from 'zod';
import type { CallName, TerminalCallName, calls } from '@ai-sdlc/control-contract';
import { writeHandlers, type WriteContext } from './writes.js';

/**
 * The calls that read or write one project; `projects.list`, `projects.add`, `resources.read`,
 * `resources.warnings` and the `transcripts.*` calls are answered by the service itself and the terminal calls by the connection's terminals
 * (`terminal.ts`).
 */
export type ProjectCallName = Exclude<
  CallName,
  | 'projects.list'
  | 'projects.add'
  | 'resources.read'
  | 'resources.warnings'
  | 'update.status'
  | 'transcripts.read'
  | 'transcripts.set'
  | TerminalCallName
>;
import {
  readBoardCounts,
  readBoardItems,
  readExtensionDetail,
  readExtensionPage,
  readHeldPrs,
  readLimits,
  readLoadout,
  readPaneTail,
  readTaskEscalation,
  readTaskLogTail,
  readTaskVerdict,
  readUnansweredEscalations,
  readRoster,
  readSessionStatus,
  readWatchdogSummary,
  type ReadTarget,
} from '@ai-sdlc/pipeline-cli/hierarchy';
import {
  listDecisionsPage,
  showDecision,
  showDecisionEvidence,
  showDecisionGraph,
} from '@ai-sdlc/pipeline-cli/decisions-read';
import { readResearchState } from '@ai-sdlc/pipeline-cli/research-request';
import { readProposalState } from '@ai-sdlc/pipeline-cli/proposal-request';
import {
  knowledgeGet,
  knowledgeQuery,
  knowledgeTree,
  readKnowledgeGraph,
  readKnowledgeRelated,
} from '@ai-sdlc/pipeline-cli/knowledge';
import { listBacklogTasks, showBacklogTask } from '@ai-sdlc/pipeline-cli/backlog';
import {
  listWorktrees,
  worktreeDiffSummary,
  worktreeFileDiff,
} from '@ai-sdlc/pipeline-cli/worktrees';
import { listRfcs, rfcDetail, showRfc } from '@ai-sdlc/pipeline-cli/rfcs';
import { readRunDetail, readRunList, readRunTranscript } from '@ai-sdlc/pipeline-cli/runs';
import { readConfigFiles } from './config-files.js';
import { listMemory, showMemory } from '@ai-sdlc/pipeline-cli/memory';

type CommandRunner = NonNullable<Parameters<typeof readSessionStatus>[2]>;
type GitRun = NonNullable<NonNullable<Parameters<typeof worktreeDiffSummary>[2]>['git']>;

/** What the handlers need from the service. */
export interface HandlerContext {
  projectRoot: string;
  projectId: string;
  serviceVersion: string;
  contractVersion: string;
  /** Replaces the process runner of the hierarchy reads (tests). */
  run?: CommandRunner;
  /** Replaces `git` in the worktree diff reads (tests). */
  git?: GitRun;
  /** Home directory the memory folder is resolved from (tests). */
  home?: string;
  /** Who the service records as the author of a write. */
  operator: string;
  /** Replaces the seam functions the write calls reach (tests). */
  seam?: WriteContext['seam'];
  /** Replaces the program launcher of the two launch calls (tests). */
  launch?: WriteContext['launch'];
  /** Replaces the platform the launch calls choose their program by (tests). */
  platform?: WriteContext['platform'];
  /** Replaces the tmux socket the Terminal app attaches through (tests). */
  tmuxSocket?: WriteContext['tmuxSocket'];
  /** Tells the planner about a research request. */
  researchNotifier?: WriteContext['researchNotifier'];
}

type Params<N extends CallName> = z.output<(typeof calls)[N]['request']>;
type ReadProjectCallName = Exclude<ProjectCallName, keyof typeof writeHandlers>;
type Handlers = { [N in ReadProjectCallName]: (p: Params<N>, ctx: HandlerContext) => unknown };

/**
 * Every call is one call of a seam of `@ai-sdlc/pipeline-cli`, with the project root the service
 * was started for. The service implements no read of its own.
 */
const readHandlers: Handlers = {
  meta: (_p, ctx) => ({
    serviceVersion: ctx.serviceVersion,
    contractVersion: ctx.contractVersion,
    project: ctx.projectId,
    operator: ctx.operator,
  }),

  'resources.limits': (_p, ctx) => readLimits(target(ctx), { home: ctx.home, run: ctx.run }),

  'hierarchy.loadout': (_p, ctx) => readLoadout(target(ctx), ctx.run),
  'extensions.list': (p, ctx) => readExtensionPage(target(ctx), p, ctx.run),
  'extensions.show': (p, ctx) => readExtensionDetail(target(ctx), p.kind, p.id, ctx.run),

  'hierarchy.roster': (p, ctx) => readRoster(target(ctx), p),
  'hierarchy.status': (p, ctx) => readSessionStatus(target(ctx), p, ctx.run),
  'hierarchy.boardCounts': (_p, ctx) => readBoardCounts(target(ctx)),
  'hierarchy.boardItems': (p, ctx) => readBoardItems(target(ctx), p),
  'hierarchy.heldPrs': (p, ctx) => readHeldPrs(target(ctx), p),
  'hierarchy.watchdog': (_p, ctx) => ({ report: readWatchdogSummary(target(ctx)) ?? null }),
  'hierarchy.paneTail': (p, ctx) => ({
    tail: readPaneTail(target(ctx), p.session, p.lines, ctx.run) ?? null,
  }),

  'hierarchy.verdict': (p, ctx) => readTaskVerdict(target(ctx), p.taskId),
  'hierarchy.escalations': (p, ctx) => readUnansweredEscalations(target(ctx), p),
  'hierarchy.escalation': (p, ctx) => readTaskEscalation(target(ctx), p.taskId),
  'hierarchy.logTail': (p, ctx) => readTaskLogTail(target(ctx), p.taskId, p.lines),

  'decisions.list': (p, ctx) => listDecisionsPage({ projectRoot: ctx.projectRoot, ...p }),
  'decisions.show': (p, ctx) =>
    showDecision({ projectRoot: ctx.projectRoot, decisionId: p.decisionId }),

  'decisions.evidence': (p, ctx) =>
    showDecisionEvidence({ projectRoot: ctx.projectRoot, decisionId: p.decisionId }),

  'decisions.graph': (_p, ctx) => showDecisionGraph({ projectRoot: ctx.projectRoot }),

  'decisions.researchStatus': (p, ctx) =>
    readResearchState({ projectRoot: ctx.projectRoot, decisionId: p.decisionId }),

  'decisions.proposalStatus': (p, ctx) =>
    readProposalState({ projectRoot: ctx.projectRoot, decisionId: p.decisionId }),

  'knowledge.query': (p, ctx) => knowledgeQuery(ctx.projectRoot, p),
  'knowledge.related': (p, ctx) => {
    const { id, ...rest } = p;
    return readKnowledgeRelated(ctx.projectRoot, id, rest);
  },
  'knowledge.graph': (p, ctx) => readKnowledgeGraph(ctx.projectRoot, p),
  'knowledge.tree': (p, ctx) => knowledgeTree(ctx.projectRoot, p),
  'knowledge.get': (p, ctx) => ({ entry: knowledgeGet(ctx.projectRoot, p.id) }),

  'backlog.list': (p, ctx) => {
    const { state, ...page } = p;
    return listBacklogTasks(ctx.projectRoot, state, page);
  },
  'backlog.show': (p, ctx) => ({ task: showBacklogTask(ctx.projectRoot, p.taskId) }),

  'worktrees.list': (p, ctx) => listWorktrees(ctx.projectRoot, p),
  'worktrees.diffSummary': (p, ctx) =>
    worktreeDiffSummary(ctx.projectRoot, p.worktree, { maxFiles: p.maxFiles, git: ctx.git }),
  'worktrees.fileDiff': (p, ctx) =>
    worktreeFileDiff(ctx.projectRoot, p.worktree, p.file, { maxBytes: p.maxBytes, git: ctx.git }),

  'config.files': (p, ctx) => readConfigFiles(ctx.projectRoot, p),

  'rfcs.list': (p, ctx) => listRfcs(ctx.projectRoot, p),
  'rfcs.show': (p, ctx) => {
    const { id, ...range } = p;
    return showRfc(ctx.projectRoot, id, range);
  },

  'rfcs.detail': (p, ctx) => rfcDetail(ctx.projectRoot, p.id),

  'runs.list': (p, ctx) => readRunList(runsTarget(ctx), p),
  'runs.show': (p, ctx) => readRunDetail(runsTarget(ctx), p),
  'runs.transcript': (p, ctx) => readRunTranscript(runsTarget(ctx), p),

  'memory.list': (p, ctx) => listMemory(ctx.projectRoot, p, { home: ctx.home }),
  'memory.show': (p, ctx) => {
    const { file, ...range } = p;
    return showMemory(ctx.projectRoot, file, range, { home: ctx.home });
  },
};

function target(ctx: HandlerContext): ReadTarget {
  return { projectRoot: ctx.projectRoot };
}

function runsTarget(ctx: HandlerContext): { projectRoot: string; home?: string } {
  return { projectRoot: ctx.projectRoot, home: ctx.home };
}

/** Every call of one project: the reads, then the closed set of writes. */
export const handlers: { [N in ProjectCallName]: (p: Params<N>, ctx: HandlerContext) => unknown } =
  {
    ...readHandlers,
    ...writeHandlers,
  };
