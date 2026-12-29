/**
 * The control service's job on Linux (AISDLC-1850): a systemd unit of the user's service manager,
 * which needs no root. Settings are from systemd.unit(5), systemd.service(5), systemd.exec(5) and
 * systemd.kill(5).
 *
 * - `WantedBy=default.target` starts it when the user's manager starts, which is at login.
 *   Lingering is not turned on, so it does not run while the user is logged out.
 * - `Restart=always` with `StartLimitIntervalSec=0` starts it again however often it ends.
 * - `KillMode=process` ends the service alone on stop and restart. The default would also end
 *   what the service started, such as a tmux server with running sessions.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { controlServiceLabel, controlServiceUnitPath } from './control-registry.js';
import type { HierarchyDeps } from './types.js';

/** A double-quoted word of a unit file: C escapes, and `%` starts a specifier. */
const quote = (s: string): string => {
  if (/[\r\n]/.test(s)) throw new Error(`a unit file cannot hold a line break: ${s}`);
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;
};

export interface SystemdJob {
  /** node, the service entry and its arguments. */
  args: string[];
  env: Record<string, string>;
  home: string;
  configDir: string;
  logPath: string;
  /** Whether the files the job runs were just replaced. */
  copied: boolean;
}

export function renderUnit(job: Pick<SystemdJob, 'args' | 'env' | 'home' | 'logPath'>): string {
  // `$` is a variable in ExecStart only.
  const exec = job.args.map((a) => quote(a).replace(/\$/g, '$$$$')).join(' ');
  const environment = Object.entries(job.env)
    .map(([k, v]) => `Environment=${quote(`${k}=${v}`)}`)
    .join('\n');
  // Settings that take one path are read unquoted.
  const plain = (s: string): string => quote(s) && s.replace(/%/g, '%%');
  return `[Unit]
Description=AI-SDLC control service
StartLimitIntervalSec=0

[Service]
ExecStart=${exec}
${environment}
WorkingDirectory=${plain(job.home)}
Restart=always
RestartSec=2
KillMode=process
StandardOutput=append:${plain(job.logPath)}
StandardError=append:${plain(job.logPath)}

[Install]
WantedBy=default.target
`;
}

const systemctl = (deps: HierarchyDeps, home: string, ...args: string[]) => {
  try {
    return deps.run('systemctl', ['--user', ...args], { cwd: home });
  } catch {
    return undefined;
  }
};

/** Whether a systemd user manager answers: not in a container or under another init system. */
export function userManagerAnswers(deps: HierarchyDeps, home: string): boolean {
  return systemctl(deps, home, 'show-environment')?.status === 0;
}

function required(deps: HierarchyDeps, home: string, ...args: string[]): void {
  const r = systemctl(deps, home, ...args);
  if (r?.status !== 0) {
    throw new Error(`systemctl --user ${args.join(' ')} failed:\n${(r?.stderr ?? '').trim()}`);
  }
}

const unitName = (env: HierarchyDeps['env']): string => `${controlServiceLabel(env)}.service`;

/**
 * Write, enable and start the unit.
 * @throws when the user manager refuses it. A first install leaves no unit file then; an upgrade
 * keeps the earlier unit and tries to start it again.
 */
export function installSystemdJob(deps: HierarchyDeps, job: SystemdJob): 'installed' | 'unchanged' {
  const name = unitName(deps.env);
  const unit = controlServiceUnitPath(deps.env);
  const body = renderUnit(job);
  let existing: string | undefined;
  try {
    existing = readFileSync(unit, 'utf-8');
  } catch {
    /* not installed */
  }
  if (
    existing === body &&
    !job.copied &&
    systemctl(deps, job.home, 'is-enabled', name)?.status === 0 &&
    systemctl(deps, job.home, 'is-active', name)?.status === 0
  ) {
    deps.log(`control service job ${name} is unchanged`);
    return 'unchanged';
  }
  mkdirSync(path.dirname(unit), { recursive: true });
  mkdirSync(job.configDir, { recursive: true, mode: 0o700 });
  writeFileSync(unit, body, { mode: 0o600 });
  try {
    required(deps, job.home, 'daemon-reload');
    required(deps, job.home, 'enable', name);
    // Starts a stopped unit, and replaces a running one with what was just written.
    required(deps, job.home, 'restart', name);
  } catch (err) {
    if (existing !== undefined) {
      writeFileSync(unit, existing, { mode: 0o600 });
      const reloaded = systemctl(deps, job.home, 'daemon-reload')?.status === 0;
      systemctl(deps, job.home, 'enable', name);
      const restarted = systemctl(deps, job.home, 'restart', name)?.status === 0;
      // Without the reload the manager may still hold the refused unit.
      const outcome =
        reloaded && restarted
          ? 'the earlier service was started again'
          : `the earlier service was NOT started again; run \`systemctl --user daemon-reload\`, then \`systemctl --user restart ${name}\``;
      throw new Error(`the control service upgrade failed; ${outcome}. ${(err as Error).message}`, {
        cause: err,
      });
    }
    systemctl(deps, job.home, 'disable', '--now', name);
    rmSync(unit, { force: true });
    systemctl(deps, job.home, 'daemon-reload');
    throw new Error(`the control service job is NOT installed. ${(err as Error).message}`, {
      cause: err,
    });
  }
  deps.log(`control service job ${name} enabled and started; it starts at each login`);
  return 'installed';
}

/** Stop, disable and delete the unit; the registry stays. @throws when it cannot be stopped. */
export function removeSystemdJob(deps: HierarchyDeps, home: string): void {
  const unit = controlServiceUnitPath(deps.env);
  if (!existsSync(unit)) return;
  // Without this the unit file would go and the service would keep running.
  required(deps, home, 'disable', '--now', unitName(deps.env));
  rmSync(unit, { force: true });
  systemctl(deps, home, 'daemon-reload');
}
