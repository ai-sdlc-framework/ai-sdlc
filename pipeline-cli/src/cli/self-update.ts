/** The `cli-self-update` program (AISDLC-1768): the request the main sync makes, the worker, the switch. */

import { spawn } from 'node:child_process';
import os from 'node:os';

import { controlConfigDir } from '../hierarchy/control-registry.js';
import { stripGitRedirects } from '../hierarchy/git-env.js';
import { setAutoUpdate } from '../hierarchy/self-update-state.js';
import {
  requestUpdate,
  runUpdate,
  type RequestDeps,
  type WorkerDeps,
} from '../hierarchy/self-update.js';

const USAGE = 'usage: cli-self-update request --root <dir> --from <sha> --to <sha> | on | off';

function startDetachedWorker(script: string) {
  return (root: string): void => {
    spawn(process.execPath, [script, 'run', '--root', root], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
      env: stripGitRedirects(process.env),
    }).unref();
  };
}

export function selfUpdateCli(
  argv: string[],
  script: string,
  out: (line: string) => void = (l) => void process.stdout.write(`${l}\n`),
  overrides: Partial<RequestDeps & WorkerDeps> = {},
): number {
  const flag = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const configDir = overrides.configDir ?? controlConfigDir();
  const root = flag('root');
  const [command] = argv;
  if (command === 'on' || command === 'off') {
    setAutoUpdate(configDir, command === 'on');
    out(`automatic rebuild is ${command}`);
    return 0;
  }
  if (command === 'request' && root) {
    const from = flag('from');
    const to = flag('to');
    if (from && to) {
      const outcome = requestUpdate(
        { root, from, to },
        { startWorker: startDetachedWorker(script), ...overrides, configDir },
      );
      out(`self-update: ${outcome}`);
      return 0;
    }
  }
  if (command === 'run' && root) {
    try {
      // Low priority; the builds inherit it.
      os.setPriority(19);
    } catch {
      /* not allowed here: build at normal priority */
    }
    runUpdate(root, { ...overrides, configDir });
    return 0;
  }
  process.stderr.write(`${USAGE}\n`);
  return 2;
}
