/**
 * `ai-sdlc-pipeline codex-run --task <id>` (RFC-0074, AISDLC-1920): run one task
 * in Codex to a draft pull request. Start it outside every sandbox.
 *
 * @module cli/codex-run
 */

import { resolve } from 'node:path';
import type { ArgumentsCamelCase, CommandModule } from 'yargs';

import { codexRunStatePath, runCodexTask } from '../codex/driver.js';
import { buildContext } from './next-step.js';

export function codexRunCommand(): CommandModule {
  return {
    command: 'codex-run',
    describe: 'RFC-0074: run one task in Codex, one sandboxed process per agent.',
    builder: (y) =>
      y
        .option('task', { type: 'string', demandOption: true, describe: 'Backlog task id.' })
        .option('codex-reviews', {
          type: 'boolean',
          default: true,
          describe: 'Store a read-only Codex review beside each review; it counts for nothing.',
        }),
    handler: async (argv: ArgumentsCamelCase<Record<string, unknown>>) => {
      const workDir = resolve((argv['work-dir'] as string | undefined) ?? process.cwd());
      const task = argv.task as string;
      // Step libraries log with console.log; stdout must stay one JSON document.
      const realLog = console.log;
      console.log = (...a: unknown[]) => console.error(...a);
      let instruction;
      try {
        instruction = await runCodexTask({
          task,
          ctx: buildContext(workDir, codexRunStatePath(process.env, task, workDir)),
          codexReviews: argv.codexReviews as boolean,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        instruction = { action: 'stop', taskId: task, outcome: 'aborted', reason, prUrl: null };
      } finally {
        console.log = realLog;
      }
      process.stdout.write(JSON.stringify(instruction, null, 2) + '\n');
      if (instruction.action === 'stop') process.exit(1);
    },
  };
}
