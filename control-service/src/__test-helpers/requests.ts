import type { CallRequest, ReadCallName } from '@ai-sdlc/control-contract';
import type { Fixture } from './fixture.js';

/** One valid request per read call (the write calls have their own tests). The type makes a call without an entry a compile error. */
export function requestsFor(fx: Fixture): { [N in ReadCallName]: CallRequest<N> } {
  return {
    meta: {},
    'projects.list': {},
    'resources.read': { span: '14d' },
    'resources.limits': {},
    'hierarchy.roster': {},
    'hierarchy.status': {},
    'hierarchy.boardCounts': {},
    'hierarchy.boardItems': {},
    'hierarchy.heldPrs': {},
    'hierarchy.verdict': { taskId: 'AISDLC-1' },
    'hierarchy.escalations': {},
    'hierarchy.escalation': { taskId: 'AISDLC-1' },
    'hierarchy.logTail': { taskId: 'AISDLC-1', lines: 5 },
    'hierarchy.watchdog': {},
    'hierarchy.paneTail': { session: 'ai-sdlc-executor-aisdlc-1', lines: 5 },
    'decisions.list': {},
    'decisions.show': { decisionId: 'DEC-0001' },
    'decisions.evidence': { decisionId: 'DEC-0001' },
    'decisions.researchStatus': { decisionId: 'DEC-0001' },
    'decisions.proposalStatus': { decisionId: 'DEC-0001' },
    'knowledge.query': { text: 'gateways' },
    'knowledge.related': { id: 'n1', depth: 2 },
    'knowledge.graph': { id: 'n1', depth: 2 },
    'knowledge.tree': { trunk: 'systems' },
    'knowledge.get': { id: 'n1' },
    'backlog.list': { state: 'open' },
    'backlog.show': { taskId: 'AISDLC-1' },
    'worktrees.list': {},
    'worktrees.diffSummary': { worktree: fx.worktree },
    'worktrees.fileDiff': { worktree: fx.worktree, file: 'changed.txt' },
    'config.files': {},
    'rfcs.list': {},
    'rfcs.show': { id: 'RFC-0001' },
    'rfcs.detail': { id: 'RFC-0001' },
    'memory.list': {},
    'memory.show': { file: 'note-0001.md' },
  };
}
