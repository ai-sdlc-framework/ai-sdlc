/**
 * Tokens per run and per agent type (RFC-0072 Phase 5, AISDLC-1907): the usage ledger joined to
 * the run record by session id and agent id at read time. Token counts only, never money. Read
 * only: the ledger and its records are not changed.
 *
 * @module runs/tokens
 */

import type { ModelCallRecord } from '@ai-sdlc/reference';

import type { Run } from './record.js';

export const TOKENS_NOT_RECORDED = 'not recorded' as const;

const CLASSES = ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output'] as const;

/** Tokens per class; `total` is their sum. */
export type TokenTotals = Record<(typeof CLASSES)[number] | 'total', number>;

export interface RunTokens {
  total: TokenTotals;
  byAgentType: Record<string, TokenTotals>;
}

const DAY_MS = 86_400_000;

function zero(): TokenTotals {
  return { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, total: 0 };
}

function add(into: TokenTotals, from: Partial<TokenTotals>): void {
  for (const name of CLASSES) {
    const n = Number(from[name]) || 0;
    into[name] += n;
    into.total += n;
  }
}

/** The sum of several totals, for the attempts of one task. */
export function sumTotals(totals: readonly TokenTotals[]): TokenTotals {
  const sum = zero();
  for (const t of totals) add(sum, t);
  return sum;
}

interface Claim {
  run: Run;
  atMs: number;
}

function claimOf(run: Run): Claim {
  const at = Date.parse(run.openedAt ?? run.sessions[0]?.ts ?? '');
  return { run, atMs: Number.isNaN(at) ? 0 : at };
}

function index(map: Map<string, Claim[]>, key: string, claim: Claim): void {
  const list = map.get(key) ?? [];
  if (!list.some((c) => c.run.runId === claim.run.runId)) list.push(claim);
  map.set(key, list);
}

/**
 * The one run a row belongs to, among claims in order of time: the latest claim at or before the
 * row. What came before the first claim is counted with that first run.
 */
function claimAt(claims: readonly Claim[], ts: number): Claim {
  let found = claims[0]!;
  for (const claim of claims) if (claim.atMs <= ts) found = claim;
  return found;
}

/** Collects ledger rows into the runs of the record. Each row counts for at most one run. */
export function tokenJoin(runs: readonly Run[]) {
  const bySession = new Map<string, Claim[]>();
  const byAgent = new Map<string, Claim[]>();
  for (const claim of runs.map(claimOf).sort((a, b) => a.atMs - b.atMs)) {
    for (const s of claim.run.sessions) index(bySession, s.sessionId, claim);
    for (const a of claim.run.agents) index(byAgent, a.agentId, claim);
  }
  const joined = new Map<string, RunTokens>();
  return {
    add(row: ModelCallRecord): void {
      // A recorded subagent belongs to its run; any other row follows its session.
      const claims =
        (row.agentId ? byAgent.get(row.agentId) : undefined) ?? bySession.get(row.sessionId);
      if (!claims) return;
      const { run } = claimAt(claims, Date.parse(row.ts));
      const recorded = row.agentId
        ? run.agents.find((a) => a.agentId === row.agentId)?.agentType
        : undefined;
      const type = recorded ?? row.agentRole;
      let tokens = joined.get(run.runId);
      if (!tokens) joined.set(run.runId, (tokens = { total: zero(), byAgentType: {} }));
      if (!Object.hasOwn(tokens.byAgentType, type)) tokens.byAgentType[type] = zero();
      add(tokens.total, row.tokens);
      add(tokens.byAgentType[type]!, row.tokens);
    },
    /** A run with no row is absent: its tokens are not recorded, which is not zero. */
    result: (): ReadonlyMap<string, RunTokens> => joined,
  };
}

const monthStart = (ms: number, offset = 0): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1);
};

/**
 * The ledger months the runs cover: from a day before the first claim to a day after the last
 * end, and with no upper bound while one of them has no recorded end.
 */
export function ledgerRange(wanted: readonly Run[]): { from?: Date; to?: Date } {
  const claims = wanted.map((r) => claimOf(r).atMs);
  const first = Math.min(...claims);
  const ends = wanted.map((r) => (r.closed ? Date.parse(r.closed.ts) : Number.NaN));
  const last = Math.max(...ends);
  return {
    ...(first > 0 ? { from: new Date(monthStart(first - DAY_MS)) } : {}),
    ...(Number.isFinite(last) ? { to: new Date(monthStart(last + DAY_MS, 1) - 1) } : {}),
  };
}

/**
 * The tokens of the `wanted` runs. `all` is the whole record, because a session shared with
 * another run is split by that run's claim.
 */
export async function readRunTokens(
  wanted: readonly Run[],
  all: readonly Run[],
  usageDir?: string,
): Promise<ReadonlyMap<string, RunTokens>> {
  const join = tokenJoin(all);
  if (wanted.length > 0) {
    const { readModelCalls } = await import('@ai-sdlc/reference');
    const opts = usageDir ? { dir: usageDir } : {};
    for await (const row of readModelCalls(ledgerRange(wanted), opts)) join.add(row);
  }
  const joined = join.result();
  // The join holds every run that got a row; a total over it must cover the wanted ones only.
  return new Map(
    wanted.flatMap(({ runId }) => {
      const tokens = joined.get(runId);
      return tokens ? [[runId, tokens] as const] : [];
    }),
  );
}

export function formatTotals(t: TokenTotals): string {
  return [...CLASSES, 'total' as const].map((name) => `${name}=${t[name]}`).join(' ');
}
