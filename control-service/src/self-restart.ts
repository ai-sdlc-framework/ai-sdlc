/**
 * Under the launchd job, the service ends once its own build has been replaced, and launchd (the
 * job keeps it alive) starts the new one (AISDLC-1768). Without the job nothing would start it
 * again, so it keeps running and `service status` says a newer build is waiting. The Windows job
 * (AISDLC-1849) and the systemd user unit on Linux (AISDLC-1850) start it again too.
 */

import { CONTROL_SERVICE_LABEL } from '@ai-sdlc/pipeline-cli/control-registry';
import { readBuildInfo } from '@ai-sdlc/pipeline-cli/self-update-state';

export const BUILD_POLL_MS = 5000;

export interface NewBuildOptions {
  /** The build record of the running output. */
  infoFile: string;
  /** Resolves when no write is in progress. */
  drain: () => Promise<void>;
  exit: () => void;
  env?: NodeJS.ProcessEnv;
  intervalMs?: number;
  /** When the running build was made, when the caller read it before starting. */
  started?: string;
}

/** Returns the function that ends the watch. */
export function exitOnNewBuild(opts: NewBuildOptions): () => void {
  // launchd names the job a process runs under in XPC_SERVICE_NAME; the Windows task's command
  // line and the Linux unit set AI_SDLC_SERVICE_JOB.
  const env = opts.env ?? process.env;
  if (![env.XPC_SERVICE_NAME, env.AI_SDLC_SERVICE_JOB].includes(CONTROL_SERVICE_LABEL)) {
    return () => undefined;
  }
  const started = 'started' in opts ? opts.started : readBuildInfo(opts.infoFile)?.builtAt;
  const timer = setInterval(() => {
    // Missing while the output is being swapped: looked at again at the next turn.
    const now = readBuildInfo(opts.infoFile)?.builtAt;
    if (now === undefined || now === started) return;
    clearInterval(timer);
    void opts.drain().then(opts.exit);
  }, opts.intervalMs ?? BUILD_POLL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
