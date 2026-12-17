/**
 * System dependencies of `cli-hierarchy demo`, loaded only by that subcommand (AISDLC-1658).
 *
 * @module cli/hierarchy-demo-deps
 */

import { accessSync, constants, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { now as clockNow } from '../clock.js';
import { type DemoDeps } from '../hierarchy/demo.js';
import { createSystemRunner, hierarchyStatus, type HierarchyDeps } from '../hierarchy/index.js';
import { findTaskFileRelative } from '../dor/dispatch-readiness.js';

/** The system-backed dependencies of `cli-hierarchy demo` (AISDLC-1079). */
export function createDemoDeps(deps: HierarchyDeps, overrides: Partial<DemoDeps> = {}): DemoDeps {
  const run = createSystemRunner();
  const binDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin');
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  const err = (line: string): void => void process.stderr.write(`${line}\n`);
  return {
    run,
    out,
    err,
    now: () => clockNow().getTime(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    which: (tool) =>
      (process.env['PATH'] ?? '').split(path.delimiter).some((dir) => {
        try {
          accessSync(path.join(dir, tool), constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }),
    idleExecutors: () =>
      hierarchyStatus(deps, { rosterOnly: true }).rows.filter(
        (r) => r.entry.role === 'executor' && r.state === 'idle',
      ).length,
    taskState: (taskId) => {
      const file = findTaskFileRelative(taskId, deps.cwd);
      if (!file) return null;
      const head = readFileSync(path.join(deps.cwd, file), 'utf-8').split('\n---')[0] ?? '';
      return {
        status: /^status:\s*(.+?)\s*$/m.exec(head)?.[1]?.replace(/^['"]|['"]$/g, '') ?? '',
        dispatchable: !/^dispatchable:\s*false\s*$/m.test(head),
      };
    },
    cleanCheckout: (ignore) => {
      const args = ['status', '--porcelain', '--untracked-files=all'];
      if (ignore) {
        const rel = path.relative(deps.cwd, path.resolve(deps.cwd, ignore));
        // A demo output directory inside the checkout must not dirty it on rerun.
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          args.push('--', '.', `:(exclude)${rel}`);
        }
      }
      return run('git', args, { cwd: deps.cwd }).stdout.trim() === '';
    },
    record: (args) => spawnSync('asciinema', args, { stdio: 'inherit', cwd: deps.cwd }).status ?? 1,
    binDir,
    cwd: deps.cwd,
    media: {
      run: (cmd, args) => {
        const r = run(cmd, args, { cwd: deps.cwd });
        return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
      out,
      err,
    },
    ...overrides,
  };
}
