/**
 * Research section (RFC-0033 section 6.5). It lists and quotes dated decision
 * records; no model and no template writes any of it (DEC-0610).
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { decisionLedgerRel, type Decision } from '@ai-sdlc/pipeline-cli/governance-inputs';
import type { DecisionLog } from './sources.js';
import { NO_DATA, RESEARCH_RULE, type DecisionRecordEntry, type ResearchSection } from './types.js';

const ANSWER_EVENTS: readonly string[] = ['operator-answered', 'overridden', 'auto-expired'];

function firstAnswerAt(decision: Decision): string | undefined {
  return decision.decisionLog
    .filter((e) => ANSWER_EVENTS.includes(e.type))
    .map((e) => e.ts)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

function matchesRule(decision: Decision, repoRoot: string): boolean {
  return (
    decision.metadata.source === 'rfc-open-question' &&
    decision.status.lifecycle === 'answered' &&
    existsSync(join(repoRoot, decisionLedgerRel(decision.metadata.id)))
  );
}

export function researchSection(
  log: DecisionLog,
  repoRoot: string,
  start: number,
  end: number,
): ResearchSection {
  // No recorded signal cluster source exists yet.
  const base = { rule: RESEARCH_RULE, signalClusters: NO_DATA } as const;
  if (log.row.state !== 'present') {
    return { ...base, leftOutCount: NO_DATA, decisionRecords: NO_DATA };
  }
  const listed: DecisionRecordEntry[] = [];
  let leftOut = 0;
  for (const decision of log.decisions) {
    const answeredAt = firstAnswerAt(decision);
    if (answeredAt === undefined) continue;
    const time = Date.parse(answeredAt);
    if (time < start || time >= end) continue;
    if (!matchesRule(decision, repoRoot)) {
      leftOut += 1;
      continue;
    }
    listed.push({
      id: decision.metadata.id,
      openedAt: decision.metadata.created,
      answeredAt,
      quote: decision.spec.summary,
    });
  }
  listed.sort((a, b) => a.answeredAt.localeCompare(b.answeredAt) || a.id.localeCompare(b.id));
  return { ...base, leftOutCount: leftOut, decisionRecords: listed };
}
