/**
 * Side-effect entry imported first by every `pipeline-cli/bin/cli-*.mjs` shim (AISDLC-1414): times
 * the process as one `command` span (see `telemetry/timings`). The start is the process start, so
 * Node startup and module loading count. The command also writes one record to the shared log.
 *
 * @module cli/command-span
 */

import { performance } from 'node:perf_hooks';

import { applyClaimTrace } from '../telemetry/claim-trace.js';
import { installCommandLog } from '../telemetry/command-log.js';
import { installCommandSpan } from '../telemetry/timings.js';

try {
  applyClaimTrace();
} catch {
  // the trace id never stops the command
}

try {
  installCommandSpan(process, { startMs: Math.round(performance.timeOrigin) });
} catch {
  // timing is best effort and never stops the command
}

try {
  installCommandLog(process, { startMs: Math.round(performance.timeOrigin) });
} catch {
  // logging is best effort too
}
