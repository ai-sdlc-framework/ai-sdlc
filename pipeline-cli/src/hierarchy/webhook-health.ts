/**
 * Webhook health on the dispatch tick (AISDLC-1157). The tick reads {@link WebhookHealth} once,
 * reports a class change to the planner (never every tick), and files one operational
 * escalation per episode that names the fix. The fix is the operator's: it touches their
 * account and network. Returning to healthy closes the episode.
 *
 * State is `<board-dir>/webhook-health.json`.
 */

import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  makeDecisionWithdrawnEvent,
  resolveEventLogPath,
  resolveEventsDir,
  withEventLogLock,
} from '../decisions/event-log.js';
import { isClosedLifecycle, listDecisions } from '../decisions/projection.js';
import { nextDecisionIdDurable } from '../decisions/remote-persist.js';
import { persistBoardDecisionLog } from './decision-sync.js';
import { desktopNotice } from './stall-notice.js';
import type { CommandRunner } from './types.js';
import type { WebhookClass, WebhookHealth } from './webhook.js';
import {
  REPAIR_MAX_ATTEMPTS,
  REPAIR_MIN_GAP_MIN,
  REPAIR_WINDOW_MIN,
  type RepairAttempt,
  type WebhookRepair,
} from './webhook-repair.js';

const STATE_FILE = 'webhook-health.json';

/** The command that restarts the feed, as documented in docs/operations/cli-hierarchy.md. */
const DEFAULT_WEBHOOK_PORT = 8765;

/** The restart command forwarding to `port` (the receiver's recorded port, else the default). */
export const webhookFixCommand = (port: number = DEFAULT_WEBHOOK_PORT): string =>
  `gh webhook forward --repo <owner>/<repo> --events pull_request,check_suite,check_run,workflow_run,status,pull_request_review --url http://127.0.0.1:${port}/webhooks/github`;

export const WEBHOOK_FIX_COMMAND = webhookFixCommand();

export interface WebhookEscalationInput {
  /** Episode key. */
  since: string;
  class: WebhookClass;
  summary: string;
  body: string;
}

/** Everything that touches the world, injected. */
export interface WebhookHealthTickDeps {
  boardDir: string;
  now: () => Date;
  /** The current reading; undefined when no webhook is expected (no secret). */
  health: () => WebhookHealth | undefined;
  /** Files the escalation and returns its decision id. */
  escalate?: (input: WebhookEscalationInput) => string | undefined;
  /** Withdraws the open webhook-health decisions (the remembered id, if any, is a hint only). */
  closeEpisode?: (decisionId: string | undefined, note: string) => void;
  /**
   * Withdraws the open records whose episode started before `lastEventAt`, whatever the state
   * file says, and returns how many stay open (AISDLC-1762).
   */
  closeStale?: (lastEventAt: string, note: string) => number;
  /** Changes whenever the catalog does: the cheap check before `closeStale` reads it. */
  catalogStamp?: () => string;
  /** The stall-notice channel (desktop notification and digest line). */
  notify?: (message: string) => void;
  /** Self-repair of the feed, tried before any decision is opened (AISDLC-1299). */
  repair?: WebhookRepair;
}

interface State {
  class: WebhookClass;
  /** Start of the open episode (class other than healthy). */
  since?: string;
  decisionId?: string;
  /** A decision was filed (or attempted) in this episode. */
  escalated?: boolean;
  /** Repair attempts of this episode inside the rate-limit window (AISDLC-1299). */
  attempts?: RepairAttempt[];
  /** The catalog stamp at which no webhook-health record was open. */
  checkedCatalog?: string;
}

export interface WebhookHealthTickResult {
  /** Present on a class change only. `needsAction: false` is the recovery line (AISDLC-1969). */
  report?: { text: string; needsAction: boolean };
  health?: WebhookHealth;
}

function readState(boardDir: string): State {
  try {
    return JSON.parse(readFileSync(path.join(boardDir, STATE_FILE), 'utf-8')) as State;
  } catch {
    return { class: 'healthy' };
  }
}

/** What self-repair did about the stale hook: a removal is claimed only when one happened. */
function hookOutcome(attempts: RepairAttempt[]): string {
  const removed = attempts.reduce((n, a) => n + (a.removedHooks ?? 0), 0);
  if (removed > 0) return `Self-repair removed ${removed} stale forwarder hook(s)`;
  const reason = [...attempts].reverse().find((a) => a.hookNote)?.hookNote;
  return `Self-repair removed no stale forwarder hook (${reason ?? 'no hook check ran'})`;
}

/** The escalation body: the cause, the fix and who runs it. */
export function formatWebhookEscalationBody(
  h: WebhookHealth,
  repairs?: { attempts: RepairAttempt[]; logTail?: string; reason?: string },
): string {
  const tried = repairs
    ? [
        repairs.attempts.length > 0
          ? `Self-repair tried ${repairs.attempts.length} time(s) and the feed is still not delivering: ${repairs.attempts
              .map(
                (a) =>
                  `${a.at} ${a.action} ${a.ok ? 'ok' : 'failed'}${a.detail ? ` (${a.detail})` : ''}`,
              )
              .join('; ')}.`
          : 'Self-repair did not run.',
        ...(repairs.reason ? [`Reason: ${repairs.reason}.`] : []),
        `Forwarder log tail (secrets redacted): ${repairs.logTail || '(empty)'}`,
      ]
    : [];
  return [
    `Webhook health is ${h.class}: ${h.reasons.join('; ') || 'see signals'}.`,
    `Signals: ${JSON.stringify(h.signals)}.`,
    'Dispatch keeps working by polling gh (about 2,700 calls an hour), which is the rate-limit pressure.',
    `${hookOutcome(repairs?.attempts ?? [])}; deliveries are not restored. To fix by hand, restart the feed with \`${webhookFixCommand(h.signals.receiverPort)}\` ` +
      'and record it with `cli-hierarchy webhook up --feed gh-forward`, or re-register the repository hook ' +
      '(secret equal to the one the receiver uses, see docs/operations/cli-hierarchy.md). If the receiver itself is down run `cli-hierarchy webhook up`.',
    ...tried,
  ].join(' ');
}

const withinMin = (iso: string, nowMs: number, min: number): boolean =>
  nowMs - Date.parse(iso) < min * 60_000;

/** Run once per tick. Its failure must not stop the loop; the caller wraps it. */
export function runWebhookHealthTick(deps: WebhookHealthTickDeps): WebhookHealthTickResult {
  const h = deps.health();
  if (!h) return {};
  const state = readState(deps.boardDir);
  const nowIso = deps.now().toISOString();
  const nowMs = deps.now().getTime();

  // Unverified says nothing either way: it neither opens nor closes an episode (AISDLC-1345).
  if (h.class === 'unverified') return { health: h };

  if (h.class === 'healthy') {
    if (h.class === state.class) {
      closeLeftoverRecords(deps, h, state, nowIso);
      return { health: h };
    }
    // Close only on proof: an event received after the episode started.
    const at = h.signals.lastEventAt ? Date.parse(h.signals.lastEventAt) : NaN;
    if (state.since && !(at > Date.parse(state.since))) return { health: h };
    // Every open webhook-health record is withdrawn, not only the one this file remembers.
    // The attempt count is not carried over: a delivery resets it.
    deps.closeEpisode?.(state.decisionId, `webhook health recovered at ${nowIso}`);
    writeState(deps.boardDir, { class: 'healthy' });
    return {
      health: h,
      report: {
        needsAction: false,
        text: `webhook health: healthy again (was ${state.class} since ${state.since ?? 'unknown'})`,
      },
    };
  }

  const filed = !!(state.escalated || state.decisionId);
  const next: State = { class: h.class, since: state.since ?? nowIso };
  if (state.decisionId) next.decisionId = state.decisionId;
  if (filed) next.escalated = true;
  const attempts = (state.attempts ?? []).filter((a) => withinMin(a.at, nowMs, REPAIR_WINDOW_MIN));
  if (attempts.length > 0) next.attempts = attempts;

  // Repair first; a decision only once the attempts are used up or the repair is blocked.
  let escalate = !filed;
  let reason: string | undefined;
  if (deps.repair?.eligible(h)) {
    escalate = false;
    const last = attempts[attempts.length - 1];
    if (last?.action === 'blocked') {
      escalate = !filed;
      reason = last.detail;
    } else if (attempts.length >= REPAIR_MAX_ATTEMPTS) {
      if (!last || !withinMin(last.at, nowMs, REPAIR_MIN_GAP_MIN)) {
        escalate = !filed;
        reason = `${REPAIR_MAX_ATTEMPTS} repairs in ${REPAIR_WINDOW_MIN} minutes did not restore deliveries`;
      }
    } else if (!last || !withinMin(last.at, nowMs, REPAIR_MIN_GAP_MIN)) {
      const attempt = deps.repair.run();
      attempts.push(attempt);
      next.attempts = attempts;
      if (attempt.action === 'blocked') {
        escalate = !filed;
        reason = attempt.detail;
      }
    }
  }

  const changed = h.class !== state.class;
  // The episode start is saved before a decision is opened: a pass cut off in between still
  // leaves a state that the next healthy pass closes (AISDLC-1762).
  if (escalate) writeState(deps.boardDir, next);
  const reasonText = h.reasons.join('; ');
  const repoTag = h.repo ? ` (${h.repo})` : '';
  if (escalate) {
    const id = deps.escalate?.({
      since: next.since!,
      class: h.class,
      summary: `Webhook health ${h.class}${repoTag}: ${reasonText}`,
      body: formatWebhookEscalationBody(
        h,
        deps.repair?.eligible(h)
          ? {
              attempts,
              logTail: deps.repair.logTail(),
              ...(reason ? { reason } : {}),
            }
          : undefined,
      ),
    });
    next.escalated = true;
    if (id) next.decisionId = id;
    deps.notify?.(`Webhook ${h.class}${repoTag}: ${reasonText}`);
  }
  writeState(deps.boardDir, next);
  return {
    health: h,
    ...(changed
      ? {
          report: {
            needsAction: true,
            text: `webhook health: ${state.class} to ${h.class}: ${reasonText}`,
          },
        }
      : {}),
  };
}

/** A record left open although the state file reads healthy (AISDLC-1762). */
function closeLeftoverRecords(
  deps: WebhookHealthTickDeps,
  h: WebhookHealth,
  state: State,
  nowIso: string,
): void {
  const { lastEventAt } = h.signals;
  if (!deps.closeStale || !lastEventAt) return;
  const stamp = deps.catalogStamp?.();
  if (stamp !== undefined && stamp === state.checkedCatalog) return;
  const open = deps.closeStale(lastEventAt, `webhook health recovered at ${nowIso}`);
  if (open === 0 && stamp !== undefined) {
    writeState(deps.boardDir, { class: 'healthy', checkedCatalog: stamp });
  }
}

function writeState(boardDir: string, state: State): void {
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(path.join(boardDir, STATE_FILE), JSON.stringify(state) + '\n');
}

/** Scope of the escalation; one open record at a time, the episode start lives in the body. */
export const WEBHOOK_HEALTH_SCOPE = 'webhook-health';

/** Open webhook-health decisions in the store (older records carry `webhook-health:<since>`). */
function openWebhookDecisions(workDir: string): { id: string; since: string }[] {
  const out: { id: string; since: string }[] = [];
  for (const d of listDecisions({ workDir }).decisions) {
    const scope = d.metadata.scope ?? '';
    if (scope !== WEBHOOK_HEALTH_SCOPE && !scope.startsWith(`${WEBHOOK_HEALTH_SCOPE}:`)) continue;
    if (isClosedLifecycle(d.status.lifecycle)) continue;
    const since = /Episode since (\S+)\.\s*$/.exec(d.spec.body ?? '')?.[1];
    out.push({ id: d.metadata.id, since: since ?? d.metadata.created });
  }
  return out;
}

function mtimeStamp(file: string): string {
  try {
    const s = statSync(file);
    return `${s.mtimeMs}/${s.size}`;
  } catch {
    return '-';
  }
}

/** File and close the operational escalation in the decision catalog (the `cli-decisions escalate --route operational` record). */
export function catalogWebhookEscalation(
  workDir: string,
  boardDir?: string,
): Pick<WebhookHealthTickDeps, 'escalate' | 'closeEpisode' | 'closeStale' | 'catalogStamp'> {
  const withdraw = (ids: string[], note: string): void => {
    for (const decisionId of ids) {
      appendDecisionEvent(
        // Nobody answered it: the condition cleared (AISDLC-1654).
        makeDecisionWithdrawnEvent({ decisionId, reason: note, by: 'framework' }),
        { workDir },
      );
    }
    persistBoardDecisionLog({ workDir, ...(boardDir ? { boardDir } : {}) });
  };
  return {
    escalate: (input) => {
      // Look up, allocate and append under one lock so two ticks cannot open two records
      // or take the same id (listDecisions takes no lock, so this is not reentrant-unsafe).
      const decisionId = withEventLogLock({ workDir }, () => {
        const existing = openWebhookDecisions(workDir);
        if (existing.length > 0) return existing[0]!.id;
        const id = nextDecisionIdDurable({ workDir });
        appendDecisionEvent(
          makeDecisionOpenedEvent({
            decisionId: id,
            source: 'ad-hoc',
            scope: WEBHOOK_HEALTH_SCOPE,
            summary: input.summary,
            body: `${input.body} Episode since ${input.since}.`,
            reversible: true,
            options: [
              {
                id: 'restart-feed',
                description: 'Restart the forwarder or re-register the hook',
              },
              { id: 'accept-poll-only', description: 'Stay poll-only and accept the gh call rate' },
            ],
            recommendedOptionId: 'restart-feed',
            recommendationReason: 'It restores event delivery without raising the gh call rate.',
            escalation: { route: 'operational', taskId: WEBHOOK_HEALTH_SCOPE, parked: false },
            by: 'operator-dispatch',
          }),
          { workDir },
        );
        return id;
      });
      persistBoardDecisionLog({ workDir, ...(boardDir ? { boardDir } : {}) });
      return decisionId;
    },
    closeEpisode: (_decisionId, note) => {
      withdraw(
        openWebhookDecisions(workDir).map((d) => d.id),
        note,
      );
    },
    closeStale: (lastEventAt, note) => {
      const open = openWebhookDecisions(workDir);
      const stale = open.filter((d) => Date.parse(lastEventAt) > Date.parse(d.since));
      if (stale.length > 0) {
        withdraw(
          stale.map((d) => d.id),
          note,
        );
      }
      return open.length - stale.length;
    },
    catalogStamp: () =>
      `${mtimeStamp(resolveEventsDir(workDir))}:${mtimeStamp(resolveEventLogPath(workDir))}`,
  };
}

/** The stall-notice channel: a desktop notification and one digest line. */
export function stallChannelNotifier(
  boardDir: string,
  run: CommandRunner,
  now: () => Date,
): (message: string) => void {
  return (message) => {
    desktopNotice(run, message);
    mkdirSync(boardDir, { recursive: true });
    appendFileSync(path.join(boardDir, 'stall-digest.log'), `${now().toISOString()} ${message}\n`);
  };
}
