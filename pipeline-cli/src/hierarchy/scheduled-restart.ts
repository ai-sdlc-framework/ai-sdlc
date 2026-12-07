/**
 * The scheduled `restart --all` (AISDLC-1522): a stopgap launchd job that recycles the hierarchy
 * on a schedule until the liveness restarts of the gap watchdog RFC ship. It adds no restart logic: the
 * job runs `restart --all --include-planner --scheduled`, and `--scheduled` appends one line to
 * `<board>/scheduled-restart.log` and reports a failed run (one planner message, one escalation file).
 * It never runs `down`. The schedule comes from `hierarchy.scheduledRestart` in
 * `.ai-sdlc/pr-lifecycle.yaml`; with none set nothing is installed.
 */

import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { pipelineCliBin } from '../bin-dir.js';
import { notifyEscalation, writeEscalationFile } from './escalation-file.js';
import type { PlannerNotifier } from './planner-notify.js';
import type { ScheduledRestartSchedule } from './pr-lifecycle-config.js';
import type { RestartAllResult } from './restart.js';
import type { HierarchyDeps } from './types.js';
import {
  agentDomain,
  agentPath,
  FORWARDER_LABEL_PREFIX,
  forwarderLabel,
  forwarderPlistPath,
} from './webhook-forwarder.js';

export const SCHEDULED_RESTART_LOG = 'scheduled-restart.log';
export const SCHEDULED_RESTART_TASK_ID = 'scheduled-restart';
/** A run may start this late after its interval before status warns. */
export const SCHEDULE_GRACE_MS = 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const uid = (): number => (typeof process.getuid === 'function' ? process.getuid() : 0);
const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const restartJobLabel = (deps: HierarchyDeps): string =>
  forwarderLabel(deps).replace(FORWARDER_LABEL_PREFIX, 'com.ai-sdlc.restart');

/** The interval the schedule promises between two runs, in milliseconds. */
export const scheduleIntervalMs = (s: ScheduledRestartSchedule): number =>
  s.everyHours !== undefined ? s.everyHours * HOUR_MS : 24 * HOUR_MS;

/** The job argv: restart everything including the planner, with an absolute board directory. No `down`. */
export function restartJobArgs(deps: HierarchyDeps): string[] {
  return [
    process.execPath,
    deps.binPath ?? pipelineCliBin('cli-hierarchy.mjs'),
    'restart',
    '--all',
    '--include-planner',
    '--board-dir',
    path.resolve(deps.boardDir),
    '--scheduled',
  ];
}

/** The command line to schedule by hand on a platform without launchd. */
export const restartCommandLine = (deps: HierarchyDeps): string =>
  `cd ${path.resolve(deps.cwd)} && ${restartJobArgs(deps).join(' ')}`;

export function renderRestartPlist(
  args: string[],
  cwd: string,
  logPath: string,
  envPath: string,
  label: string,
  schedule: ScheduledRestartSchedule,
): string {
  const argv = args.map((a) => `    <string>${xml(a)}</string>`).join('\n');
  const when =
    schedule.everyHours !== undefined
      ? `<key>StartInterval</key><integer>${schedule.everyHours * 3600}</integer>`
      : `<key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${schedule.hour ?? 0}</integer><key>Minute</key><integer>${schedule.minute ?? 0}</integer></dict>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${argv}
  </array>
  <key>WorkingDirectory</key><string>${xml(cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(envPath)}</string></dict>
  ${when}
  <key>StandardOutPath</key><string>${xml(logPath)}</string>
  <key>StandardErrorPath</key><string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

export function describeSchedule(s: ScheduledRestartSchedule): string {
  if (s.everyHours !== undefined) return `every ${s.everyHours} hour(s)`;
  const mm = String(s.minute ?? 0).padStart(2, '0');
  return `daily at ${String(s.hour ?? 0).padStart(2, '0')}:${mm}`;
}

/** Install (or reinstall) the job; prints what it did. Returns the exit code. */
export function installScheduledRestart(
  deps: HierarchyDeps,
  schedule: ScheduledRestartSchedule | undefined,
  platform: NodeJS.Platform = process.platform,
): number {
  if (!schedule) {
    deps.log(
      'no schedule set (hierarchy.scheduledRestart in .ai-sdlc/pr-lifecycle.yaml): nothing installed',
    );
    return 0;
  }
  if (platform !== 'darwin') {
    deps.log('no launchd here: schedule this command yourself (cron, a systemd timer):');
    deps.log(`  ${restartCommandLine(deps)}`);
    return 0;
  }
  const label = restartJobLabel(deps);
  const plist = forwarderPlistPath(deps, label);
  mkdirSync(path.dirname(plist), { recursive: true });
  mkdirSync(deps.boardDir, { recursive: true });
  writeFileSync(
    plist,
    renderRestartPlist(
      restartJobArgs(deps),
      path.resolve(deps.cwd),
      path.join(deps.boardDir, 'scheduled-restart.out'),
      agentPath(deps),
      label,
      schedule,
    ),
    { mode: 0o600 },
  );
  deps.run('launchctl', ['bootout', agentDomain(label)], { cwd: deps.cwd });
  const r = deps.run('launchctl', ['bootstrap', `gui/${uid()}`, plist], { cwd: deps.cwd });
  if (r?.status !== 0) {
    deps.log(`launchctl bootstrap failed, the job is NOT loaded: ${(r?.stderr ?? '').trim()}`);
    return 1;
  }
  deps.log(`scheduled restart ${label} installed (${describeSchedule(schedule)})`);
  return 0;
}

/** Unload the job and delete its plist; running it twice is harmless. */
export function removeScheduledRestart(
  deps: HierarchyDeps,
  platform: NodeJS.Platform = process.platform,
): number {
  if (platform !== 'darwin') {
    deps.log('no launchd here: remove the job from the scheduler you used');
    return 0;
  }
  const label = restartJobLabel(deps);
  deps.run('launchctl', ['bootout', agentDomain(label)], { cwd: deps.cwd });
  rmSync(forwarderPlistPath(deps, label), { force: true });
  deps.log(`scheduled restart ${label} removed`);
  return 0;
}

export interface ScheduledRunRecord {
  at: string;
  exitCode: number;
  restarted: string[];
  deferred: string[];
  skipped: string[];
  failed: string[];
  error?: string;
}

/** The last line of the log, or undefined when there is none or it is unreadable. */
export function readLastScheduledRun(boardDir: string): ScheduledRunRecord | undefined {
  try {
    const lines = readFileSync(path.join(boardDir, SCHEDULED_RESTART_LOG), 'utf-8')
      .split('\n')
      .filter(Boolean);
    const last = JSON.parse(lines[lines.length - 1] ?? '') as ScheduledRunRecord;
    return typeof last.at === 'string' ? last : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Append one line for a scheduled run and, when it exited non-zero, tell the planner once and write an
 * escalation file. Never throws: no planner running still leaves the file.
 */
export function recordScheduledRun(
  deps: HierarchyDeps,
  outcome: { result?: RestartAllResult; exitCode: number; error?: string },
  notify: PlannerNotifier,
): ScheduledRunRecord {
  const { result, exitCode, error } = outcome;
  const record: ScheduledRunRecord = {
    at: deps.now().toISOString(),
    exitCode,
    restarted: (result?.restarted ?? []).map((r) => r.name),
    deferred: result?.deferred ?? [],
    skipped: result?.skipped ?? [],
    failed: (result?.failed ?? []).map((f) => f.name),
    ...(error ? { error } : {}),
  };
  try {
    mkdirSync(deps.boardDir, { recursive: true });
    appendFileSync(path.join(deps.boardDir, SCHEDULED_RESTART_LOG), JSON.stringify(record) + '\n');
  } catch {
    /* a log that cannot be written must not hide the report below */
  }
  if (exitCode !== 0) {
    const detail = error ?? `failed: ${record.failed.join(', ') || 'none named'}`;
    const message = `scheduled restart --all exited ${exitCode} (${detail}); log ${path.join(deps.boardDir, SCHEDULED_RESTART_LOG)}`;
    try {
      const { file } = writeEscalationFile({
        boardDir: deps.boardDir,
        taskId: SCHEDULED_RESTART_TASK_ID,
        message,
        now: deps.now(),
        run: deps.run,
      });
      notifyEscalation(deps.boardDir, SCHEDULED_RESTART_TASK_ID, message, file, deps.now(), notify);
    } catch {
      /* reporting is best effort; the log line above is the record */
    }
  }
  return record;
}

/** `status` lines: the last scheduled run, its result and a warning when it is overdue. */
export function formatScheduledRestartStatus(
  boardDir: string,
  schedule: ScheduledRestartSchedule | undefined,
  now: Date,
): string[] {
  const last = readLastScheduledRun(boardDir);
  if (!schedule && !last) return [];
  const lines: string[] = [];
  if (last) {
    const result =
      last.exitCode === 0
        ? 'ok'
        : `exit ${last.exitCode}${last.failed.length ? `, failed ${last.failed.join(', ')}` : ''}${last.error ? `, ${last.error}` : ''}`;
    lines.push(
      `scheduled restart: last run ${last.at} (${result}; restarted ${last.restarted.length}, deferred ${last.deferred.length}, skipped ${last.skipped.length}, failed ${last.failed.length})`,
    );
  } else {
    lines.push('scheduled restart: no run recorded');
  }
  if (schedule) {
    const allowed = scheduleIntervalMs(schedule) + SCHEDULE_GRACE_MS;
    const age = last ? now.getTime() - Date.parse(last.at) : undefined;
    if (age === undefined || !(age <= allowed)) {
      lines.push(
        `WARNING: no scheduled restart ran within ${describeSchedule(schedule)} (plus 1 hour); check the job with 'cli-hierarchy scheduled-restart show'`,
      );
    }
  }
  return lines;
}

/** `show`: the schedule, whether the job is installed, and the last run. */
export function showScheduledRestart(
  deps: HierarchyDeps,
  schedule: ScheduledRestartSchedule | undefined,
): string[] {
  const label = restartJobLabel(deps);
  let installed = false;
  try {
    readFileSync(forwarderPlistPath(deps, label), 'utf-8');
    installed = true;
  } catch {
    /* not installed */
  }
  return [
    `schedule: ${schedule ? describeSchedule(schedule) : 'none set (hierarchy.scheduledRestart)'}`,
    `job: ${installed ? `installed (${label})` : 'not installed'}`,
    `command: ${restartJobArgs(deps).join(' ')}`,
    ...formatScheduledRestartStatus(deps.boardDir, schedule, deps.now()),
  ];
}
