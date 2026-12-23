#!/usr/bin/env node
import { createFileLog } from '@ai-sdlc/reference/log';
import { parseArgs } from './args.js';
import { watchForOrphaning } from './orphan.js';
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
  void service.close().then(() => process.exit(0));
};
const stopWatching = watchForOrphaning(args, stop);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
