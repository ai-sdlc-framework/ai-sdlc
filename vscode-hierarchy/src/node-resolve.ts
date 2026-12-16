/**
 * Resolution of the node executable the terminals run (AISDLC-1643). VS Code launched
 * from the Dock does not have a node installed through nvm/asdf/volta on its PATH, so a
 * bare `node` cannot be launched. Order: the `nodePath` setting, else the user's
 * interactive login shell. No VS Code types here; the adapter injects the effects.
 */

import { execFile } from 'node:child_process';
import path from 'node:path';

/** What a terminal needs to run the bin. */
export interface NodeRuntime {
  /** Absolute node executable. */
  node: string;
  /** PATH for the terminal, so `attach` also finds tools such as tmux. */
  path: string;
}

/** Setting named in the failure message. */
export const NODE_SETTING = 'aiSdlc.hierarchy.nodePath';

const MARK = '__AISDLC_NODE__';

/** Single quotes keep this intact in sh, bash, zsh and fish. */
const PROBE = `node -p '"${MARK}" + process.execPath + "${MARK}" + process.env.PATH + "${MARK}"'`;

/**
 * Output of the probe run in an interactive login shell (`-i` because nvm is usually set
 * up in `.zshrc`/`.bashrc`). Never rejects; a failed or hung shell yields its partial output.
 */
export function loginShellLookup(shell: string, cwd: string, timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve) => {
    try {
      const child = execFile(
        shell,
        ['-ilc', PROBE],
        // Interactive shells ignore SIGTERM.
        { cwd, timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf-8' },
        (_error, stdout) => resolve(stdout),
      );
      child.stdin?.end();
    } catch {
      resolve('');
    }
  });
}

/** Extract the runtime from probe output, ignoring whatever the shell rc files print. */
export function parseProbe(output: string): NodeRuntime | undefined {
  const [, node, shellPath] = output.split(MARK);
  if (!node || !path.isAbsolute(node)) return undefined;
  return { node, path: shellPath ?? '' };
}

/** Effects of the resolver. */
export interface NodeResolverDeps {
  /** The `nodePath` setting, read fresh. */
  setting(): string;
  isExecutable(file: string): boolean;
  /** Probe output of the login shell. */
  lookup(): Promise<string>;
  /** PATH of the extension host. */
  hostPath: string;
  /** Show the one actionable error. */
  onError(message: string): void;
}

/** Resolves node once and caches the outcome, so a failure is reported once. */
export class NodeResolver {
  private pending: Promise<NodeRuntime | undefined> | undefined;
  private runtime: NodeRuntime | undefined;
  private failed = false;

  constructor(private readonly deps: NodeResolverDeps) {}

  /** The resolved runtime, or undefined before resolution or after a failure. */
  current(): NodeRuntime | undefined {
    return this.runtime;
  }

  /** Forget the outcome (the setting changed). */
  reset(): void {
    this.pending = undefined;
    this.runtime = undefined;
    this.failed = false;
  }

  /** Forget a failed outcome only, so an explicit command tries again. */
  retryIfFailed(): void {
    if (this.failed) this.reset();
  }

  resolve(): Promise<NodeRuntime | undefined> {
    if (this.pending) return this.pending;
    const pending: Promise<NodeRuntime | undefined> = this.attempt().then((outcome) => {
      // A reset while resolving makes this outcome stale.
      if (this.pending !== pending) return undefined;
      if (typeof outcome === 'string') {
        this.failed = true;
        this.deps.onError(outcome);
        return undefined;
      }
      this.runtime = outcome;
      return outcome;
    });
    this.pending = pending;
    return pending;
  }

  /** The runtime, or the failure message. */
  private async attempt(): Promise<NodeRuntime | string> {
    const setting = this.deps.setting().trim();
    if (setting !== '' && (!path.isAbsolute(setting) || !this.deps.isExecutable(setting))) {
      return `AI-SDLC: the setting ${NODE_SETTING} ("${setting}") is not an absolute path to an executable node. Fix it, or clear it to use the node of your login shell.`;
    }
    const found = parseProbe(await this.deps.lookup());
    if (setting !== '') {
      const rest = found?.path || this.deps.hostPath;
      return { node: setting, path: [path.dirname(setting), rest].join(path.delimiter) };
    }
    if (!found || !this.deps.isExecutable(found.node)) {
      return `AI-SDLC: node was not found through your login shell, so no agent terminals were opened. Set ${NODE_SETTING} to the absolute path of node.`;
    }
    return { node: found.node, path: found.path || this.deps.hostPath };
  }
}
