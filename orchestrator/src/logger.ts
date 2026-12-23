/**
 * Structured logger with stage timing for the AI-SDLC pipeline.
 */

import { createFileLog } from '@ai-sdlc/reference/log';

export interface Logger {
  /** Mark the start of a named stage. */
  stage(name: string): void;
  /** Mark the end of a named stage and record its duration. */
  stageEnd(name: string): void;
  /** Log an informational message. */
  info(msg: string): void;
  /** Log an error message. */
  error(msg: string): void;
  /** Print a summary of all stage durations and total time. */
  summary(): void;
}

/** Console output, with a copy of each record in the shared log file (RFC-0071). */
export function createLogger(): Logger {
  const file = createFileLog('orchestrator');
  const starts = new Map<string, number>();
  const durations = new Map<string, number>();
  const pipelineStart = performance.now();

  return {
    stage(name: string) {
      starts.set(name, performance.now());
      console.log(`[ai-sdlc] \u25B8 ${name}`);
      file.info('stage start', { attrs: { stage: name } });
    },

    stageEnd(name: string) {
      const start = starts.get(name);
      if (start !== undefined) {
        const duration = Math.round(performance.now() - start);
        durations.set(name, duration);
        console.log(`[ai-sdlc] \u2713 ${name} (${duration}ms)`);
        file.info('stage end', { attrs: { stage: name, durationMs: duration } });
      }
    },

    info(msg: string) {
      console.log(`[ai-sdlc] ${msg}`);
      file.info(msg);
    },

    error(msg: string) {
      console.error(`[ai-sdlc] ERROR: ${msg}`);
      file.error(msg);
    },

    summary() {
      const total = Math.round(performance.now() - pipelineStart);
      console.log(`[ai-sdlc] --- Pipeline Summary ---`);
      for (const [name, ms] of durations) {
        console.log(`[ai-sdlc]   ${name}: ${ms}ms`);
      }
      console.log(`[ai-sdlc]   total: ${total}ms`);
      file.info('pipeline summary', {
        attrs: { stages: Object.fromEntries(durations), totalMs: total },
      });
    },
  };
}
