#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { readBuildInfo } from '@ai-sdlc/pipeline-cli/self-update-state';
import { createFileLog } from '@ai-sdlc/reference/log';
import { parseArgs } from './args.js';
import { watchForOrphaning } from './orphan.js';
import { exitOnNewBuild } from './self-restart.js';
import { startControlService } from './server.js';

// The process entry. Its behaviour is tested from a child process (no-writes.test.ts) and its
// argument handling in args.test.ts.
const args = parseArgs(process.argv.slice(2));
if ('error' in args) {
  process.stderr.write(`${args.error}\n`);
  process.exit(2);
}

// A crash leaves a record on disk; the monitor does not change how the process dies.
const log = createFileLog('control-service', { projectRoot: null });
process.on('uncaughtExceptionMonitor', (err) => log.error('service crashed', { err }));

// Read before anything else: a build put in place while the service starts is still a new one.
const buildInfoFile = fileURLToPath(new URL('./build-info.json', import.meta.url));
const startedBuild = readBuildInfo(buildInfoFile)?.builtAt;

const service = await startControlService({
  projectRoot: args.project,
  registryFile: args.registry,
  port: args.port,
  tokenFile: args.tokenFile,
});
process.stdout.write(
  `${JSON.stringify({ listening: service.address, tokenFile: service.tokenFile })}\n`,
);

const stop = (): void => {
  stopWatching();
  stopBuildWatch();
  void service.close().then(() => process.exit(0));
};
const stopWatching = watchForOrphaning(args, stop);
const stopBuildWatch = exitOnNewBuild({
  infoFile: buildInfoFile,
  started: startedBuild,
  drain: () => service.drain(),
  exit: stop,
});
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
