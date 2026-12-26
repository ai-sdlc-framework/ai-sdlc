/**
 * The `decisions.graph` read (AISDLC-1746). Like `decisions-answer`, it lives beside the CLI entry,
 * so the entry does not load it at startup (AISDLC-1658).
 *
 * @module cli/decisions-graph
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildDecisionGraph,
  type DecisionGraph,
  type GraphLedger,
} from '../decisions/decision-graph.js';
import { boundStructure } from '../decisions/evidence-ledger.js';
import { listDecisions, rankDecisions } from '../decisions/projection.js';
import { decisionLedgerRel } from './decisions-ledger.js';

/** What the decision map reads of one ledger; a missing or unreadable one records nothing. */
function graphLedgerOf(projectRoot: string, decisionId: string): GraphLedger {
  try {
    const file = join(projectRoot, decisionLedgerRel(decisionId));
    const ledger = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    const structure = boundStructure(ledger?.structure);
    return {
      ...(structure ? { structure } : {}),
      ...(typeof ledger?.draft === 'string' ? { draft: ledger.draft } : {}),
    };
  } catch {
    return {};
  }
}

/** The decision map. Reads the catalog and the ledgers and writes nothing. */
export function showDecisionGraph(opts: { projectRoot: string }): DecisionGraph {
  const { decisions } = listDecisions({ workDir: opts.projectRoot });
  return buildDecisionGraph(rankDecisions(decisions), (id) => graphLedgerOf(opts.projectRoot, id));
}
