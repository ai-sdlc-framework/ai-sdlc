/**
 * Files statistical soul drift into the decision catalog after an admission
 * (RFC-0028 §7.2 rule 2). Advisory only: every failure is reported on stderr
 * and swallowed, so the verdict and the exit code never depend on it.
 */

import { DEFAULT_RECOVERY_MS, evaluateSoulDrift, type StateStore } from '@ai-sdlc/orchestrator';
import {
  appendDecisionEvent,
  isClosedLifecycle,
  isDecisionCatalogEnabled,
  listDecisions,
  makeDecisionOpenedEvent,
  nextDecisionIdDurable,
  persistDecisionLog,
  withEventLogLock,
} from '@ai-sdlc/pipeline-cli/decisions';
import { now as clockNow } from './clock.js';

export interface FileSoulDriftOptions {
  stateStore: StateStore;
  workDir: string;
  /** The admitting soul, reported even before it has samples. */
  soulId?: string;
  now?: Date;
}

/** Returns the ids of the decisions filed by this run. */
export function fileSoulDrift(opts: FileSoulDriftOptions): string[] {
  const filed: string[] = [];
  try {
    const { workDir } = opts;
    const at = opts.now ?? clockNow();
    const { statuses, requests } = evaluateSoulDrift(opts.stateStore, {
      soulId: opts.soulId,
      now: at,
    });
    for (const s of statuses) {
      if (s.status === 'calibrating') {
        console.error(`Soul drift: ${s.soulId} is calibrating. ${s.reason}`);
      }
    }
    if (!isDecisionCatalogEnabled()) return filed;

    for (const { request } of requests) {
      // The text before the reason names the drift class and the soul.
      const key = `${request.summary.split(' — ')[0]} — `;
      withEventLogLock({ workDir }, () => {
        // The pause runs from the answer, or from the other event that closed it.
        const recovering = (closed: string): boolean =>
          at.getTime() - Date.parse(closed) < DEFAULT_RECOVERY_MS;
        const covered = listDecisions({ workDir }).decisions.some(
          (d) =>
            d.metadata.scope === request.scope &&
            d.spec.summary.startsWith(key) &&
            (!isClosedLifecycle(d.status.lifecycle) ||
              recovering(d.status.answeredAt ?? d.metadata.updated)),
        );
        if (covered) return;
        const decisionId = nextDecisionIdDurable({ workDir });
        appendDecisionEvent(
          makeDecisionOpenedEvent({
            ...request,
            decisionId,
            recommendedOptionId: 'defer',
            recommendationReason:
              'The signal alone does not show whether the change was intended; read the scoring rows first.',
            by: 'framework',
            now: at,
          }),
          { workDir },
        );
        filed.push(decisionId);
      });
    }
    if (filed.length > 0) {
      persistDecisionLog({ workDir });
      console.error(`Soul drift: filed ${filed.join(', ')}`);
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`Warning: soul drift evaluation failed — ${detail}`);
  }
  return filed;
}
