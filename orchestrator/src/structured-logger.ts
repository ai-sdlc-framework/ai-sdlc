/**
 * Structured logger adapter — wraps the reference implementation's
 * structured loggers to satisfy the Logger interface with timing.
 */

import {
  createConsoleLogger,
  createBufferLogger,
  type StructuredLogger,
  type LogEntry,
} from '@ai-sdlc/reference';
import { createFileLog } from '@ai-sdlc/reference/log';
import type { Logger } from './logger.js';

/**
 * Create a Logger backed by the reference createConsoleLogger.
 */
export function createStructuredConsoleLogger(name = 'ai-sdlc'): Logger {
  const structured = withFileLog(createConsoleLogger(name));
  return wrapStructuredLogger(structured);
}

/**
 * Create a Logger backed by the reference createBufferLogger.
 * Captured entries can be retrieved for assertions.
 */
export function createStructuredBufferLogger(name = 'ai-sdlc'): Logger & {
  getEntries(): LogEntry[];
  clear(): void;
} {
  const buffer = createBufferLogger(name);
  const logger = wrapStructuredLogger(buffer);

  return {
    ...logger,
    getEntries() {
      return [...buffer.getEntries()];
    },
    clear() {
      buffer.clear();
    },
  };
}

/** The console logger, with a copy of each record in the shared log file (RFC-0071). */
function withFileLog(console: StructuredLogger): StructuredLogger {
  const file = createFileLog('orchestrator');
  return {
    debug(msg, attrs) {
      console.debug(msg, attrs);
      file.debug(msg, { attrs });
    },
    info(msg, attrs) {
      console.info(msg, attrs);
      file.info(msg, { attrs });
    },
    warn(msg, attrs) {
      console.warn(msg, attrs);
      file.warn(msg, { attrs });
    },
    error(msg, attrs, err) {
      console.error(msg, attrs, err);
      file.error(msg, { attrs, err });
    },
  };
}

function wrapStructuredLogger(structured: StructuredLogger): Logger {
  const starts = new Map<string, number>();
  const durations = new Map<string, number>();
  const pipelineStart = performance.now();

  return {
    stage(name: string) {
      starts.set(name, performance.now());
      structured.info(`stage:start:${name}`, { stage: name });
    },

    stageEnd(name: string) {
      const start = starts.get(name);
      if (start !== undefined) {
        const duration = Math.round(performance.now() - start);
        durations.set(name, duration);
        structured.info(`stage:end:${name}`, { stage: name, durationMs: duration });
      }
    },

    info(msg: string) {
      structured.info(msg);
    },

    error(msg: string) {
      structured.error(msg);
    },

    summary() {
      const total = Math.round(performance.now() - pipelineStart);
      const stageTimings: Record<string, number> = {};
      for (const [name, ms] of durations) {
        stageTimings[name] = ms;
      }
      structured.info('pipeline-summary', { stages: stageTimings, totalMs: total });
    },
  };
}

export { createConsoleLogger, createBufferLogger };
