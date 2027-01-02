/**
 * The decision behind a `human` workflow node (RFC-0056): filed in the decision catalog when
 * the run pauses, read again when the run is resumed.
 *
 * The event is written to the task worktree's store (a write never lands in the Pattern-C
 * parent). The ANSWER is read only from the main checkout's store, `origin/main` and the
 * decisions sync branch: the developer agent can write the task worktree, so only the
 * opening event is taken from there.
 *
 * @module workflow/human-decision
 */
import { createSystemChainDeps, emitRouted, reportPause } from '../decisions/escalation-chain.js';
import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  readDecisionEvents,
} from '../decisions/event-log.js';
import { isDecisionCatalogEnabled } from '../decisions/feature-flag.js';
import { foldDecisionEvents } from '../decisions/projection.js';
import {
  nextDecisionIdDurable,
  persistDecisionLog,
  remoteScopedDecisionEvents,
} from '../decisions/remote-persist.js';

/** The option that lets the run continue; every other answer stops it. */
export const PROCEED_OPTION = 'proceed';

export interface HumanPause {
  decisionId: string;
  scope: string;
}

export type HumanAnswer =
  | { kind: 'open' }
  | { kind: 'answered'; optionId: string }
  /** Closed without an answer (withdrawn, superseded, archived). */
  | { kind: 'closed'; lifecycle: string };

export interface FileHumanDecisionInput {
  taskId: string;
  nodeId: string;
  /** Loop pass: a node inside a loop asks again on every pass. */
  epoch: number;
  prompt?: string;
  /** The main checkout. */
  workDir: string;
  worktreePath: string;
  env: NodeJS.ProcessEnv;
  now: Date;
}

/** File one class-(c) decision for the operator and tell the dispatch session. */
export function fileHumanDecision(input: FileHumanDecisionInput): HumanPause {
  const { taskId, nodeId, epoch, worktreePath, env } = input;
  if (!isDecisionCatalogEnabled(env)) {
    throw new Error(
      `human node '${nodeId}' needs the decision catalog, which AI_SDLC_DECISION_CATALOG turns off`,
    );
  }
  const scope = `operator:workflow-human:${taskId}:${nodeId}:${epoch}`;
  const decisionId = nextDecisionIdDurable({
    workDir: worktreePath,
    alsoLocal: [input.workDir],
    env,
  });
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId,
      source: 'subagent-escalation',
      scope,
      summary: `${taskId} is paused at workflow node '${nodeId}'; continue the run?`,
      body: `taskId: ${taskId}\nsourceWorktree: ${worktreePath}${input.prompt ? `\n\n${input.prompt}` : ''}`,
      reversible: true,
      options: [
        { id: PROCEED_OPTION, description: 'Continue the run from this node' },
        { id: 'stop', description: 'Stop the run' },
      ],
      recommendedOptionId: PROCEED_OPTION,
      recommendationReason:
        'The workflow document puts this pause on the path; continue once what it asks for is checked.',
      contextRef: taskId,
      escalation: { route: 'operator', taskId, parked: false },
      by: `workflow-engine:${taskId}`,
      now: input.now,
    }),
    { workDir: worktreePath },
  );
  persistDecisionLog({ workDir: worktreePath, env });
  const chain = createSystemChainDeps(input.workDir);
  emitRouted(chain, { decisionId, route: 'operator', taskId });
  reportPause(chain, decisionId, taskId);
  return { decisionId, scope };
}

export function readHumanAnswer(
  pause: HumanPause,
  opts: { workDir: string; worktreePath: string; env: NodeJS.ProcessEnv },
): HumanAnswer {
  const isOpening = (e: { type: string; decisionId: string }): boolean =>
    e.type === 'decision-opened' && e.decisionId === pause.decisionId;
  const trusted = [
    ...readDecisionEvents({ workDir: opts.workDir }).events,
    ...remoteScopedDecisionEvents({ workDir: opts.workDir, env: opts.env }, pause.scope).events,
  ];
  const events = trusted.some(isOpening)
    ? trusted
    : [...readDecisionEvents({ workDir: opts.worktreePath }).events.filter(isOpening), ...trusted];
  const decision = foldDecisionEvents(events).get(pause.decisionId);
  if (!decision || decision.metadata.scope !== pause.scope) return { kind: 'open' };
  const { lifecycle, answeredOptionId } = decision.status;
  if (lifecycle === 'answered' && answeredOptionId) {
    return { kind: 'answered', optionId: answeredOptionId };
  }
  if (lifecycle === 'withdrawn' || lifecycle === 'superseded' || lifecycle === 'archived') {
    return { kind: 'closed', lifecycle };
  }
  return { kind: 'open' };
}
