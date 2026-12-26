// Records which commit this build of the service is of (AISDLC-1768). The service reads it at
// start and exits when it changes under the launchd job.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

let commit = '';
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
} catch {
  // Not a checkout (an installed package): there is nothing to record.
}
if (commit) {
  writeFileSync(
    new URL('../dist/build-info.json', import.meta.url),
    `${JSON.stringify({ commit, builtAt: new Date().toISOString() })}\n`,
  );
}
