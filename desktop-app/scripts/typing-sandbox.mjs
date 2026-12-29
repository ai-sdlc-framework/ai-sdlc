// A throwaway control service and tmux session for the typing checks (AISDLC-1706): its own
// project, token, log folder and tmux socket, all under one new directory. It reaches nothing of
// the person who runs it. Needs the built control service (`pnpm build`) and `tmux`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SESSION = 'ai-sdlc-executor-aisdlc-1';
export const PROJECT = 'typing-check';

/**
 * Prints `got:<line>` for each line it reads, so only input that reached it shows that. The
 * terminal's own echo stays on: a person must see what they type.
 */
const ECHO = `while IFS= read -r line; do printf 'got:%s\\n' "$line"; done`;

/**
 * No key of an attached terminal is a tmux command: with a prefix, whoever can type in the app could
 * open a window with a shell, or a command prompt (AISDLC-1900).
 */
const NO_KEYS = [
  ['set-option', '-g', 'prefix', 'None'],
  ['set-option', '-g', 'prefix2', 'None'],
  ...['root', 'prefix', 'copy-mode', 'copy-mode-vi'].map((t) => ['unbind-key', '-a', '-T', t]),
].flatMap((command) => [...command, ';']);

/** Starts the sandbox. `port` 0 picks a free one; `service` adds options of the control service. */
export async function startSandbox({ port = 0, service: more = {} } = {}) {
  // Short: a socket path has a small limit.
  const dir = realpathSync(mkdtempSync('/tmp/dat-'));
  const root = join(dir, PROJECT);
  const home = join(dir, 'home');
  const config = join(dir, 'config');
  const tmuxDir = join(dir, 'tmux');
  const board = join(root, '.ai-sdlc', 'dispatch');
  const socketDir = join(tmuxDir, `tmux-${process.getuid()}`);
  for (const d of [home, config, board]) mkdirSync(d, { recursive: true });
  mkdirSync(socketDir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(board, 'hierarchy.json'),
    JSON.stringify({
      schemaVersion: 'v1',
      sessions: [
        {
          role: 'executor',
          name: SESSION,
          tmuxSession: SESSION,
          tmuxWindow: SESSION,
          taskId: 'AISDLC-1',
          paneId: '%0',
          pid: process.pid,
          model: 'sonnet',
          permissionMode: 'default',
          startedAt: new Date().toISOString(),
          status: 'running',
        },
      ],
    }),
  );

  // The service takes tmux's server from the environment: the private directory, never `TMUX`.
  const before = { ...process.env };
  delete process.env.TMUX;
  process.env.TMUX_TMPDIR = tmuxDir;
  process.env.AI_SDLC_LOG_DIR = join(dir, 'logs');
  const socket = join(socketDir, 'default');
  const tmux = (...args) =>
    spawnSync('tmux', ['-S', socket, '-f', '/dev/null', ...args], { encoding: 'utf8' });
  let service;
  const close = async () => {
    await service?.close();
    tmux('kill-server');
    for (const key of ['TMUX', 'TMUX_TMPDIR', 'AI_SDLC_LOG_DIR']) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    if (dir.includes('/dat-')) rmSync(dir, { recursive: true, force: true });
  };

  try {
    const made = tmux('new-session', '-d', '-s', SESSION, '-x', '120', '-y', '40', ECHO);
    if (made.status !== 0) throw new Error(`tmux did not start: ${made.error ?? made.stderr}`);
    const locked = tmux(...NO_KEYS.slice(0, -1));
    if (locked.status !== 0) throw new Error(`tmux kept its keys: ${locked.stderr}`);
    const { startControlService } = await import('../../control-service/dist/index.js');
    service = await startControlService({
      projectRoot: root,
      projectId: PROJECT,
      port,
      tokenFile: join(config, 'ai-sdlc', 'control-service.token'),
      home,
      // Absent until a check writes it; then the service serves those projects too.
      registryFile: join(config, 'projects.json'),
      operator: 'operator:typing-check',
      ...more,
    });
  } catch (e) {
    await close();
    throw e;
  }
  return {
    dir,
    home,
    config,
    service,
    tmux,
    close,
    /** Whether a terminal is attached to the session now, on this sandbox's tmux server. */
    attached: () =>
      tmux('list-clients', '-t', `=${SESSION}`, '-F', '#{client_pid}').stdout.trim() !== '',
    /** What the session's screen and history hold. */
    screen: () => tmux('capture-pane', '-p', '-J', '-S', '-500', '-t', `=${SESSION}:`).stdout,
  };
}
