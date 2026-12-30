/**
 * `cli-hierarchy extensions [show <kind> <id>]` (AISDLC-1908): what a session of this project can
 * load, as JSON. It reads only.
 */

import {
  listExtensions,
  showExtension,
  type ExtensionDeps,
  type ExtensionDetail,
  type ExtensionList,
} from '../hierarchy/extensions.js';

export const EXTENSIONS_USAGE = `Usage:
  cli-hierarchy extensions
  cli-hierarchy extensions show <kind> <id>
`;

/** Run `extensions`. `args` is everything after the subcommand. Returns the exit code. */
export function runExtensionsCommand(
  args: readonly string[],
  deps: ExtensionDeps & { log: (line: string) => void },
): number {
  // `--board-dir <path>` is already in the deps.
  const words = args.filter((a, i) => a !== '--board-dir' && args[i - 1] !== '--board-dir');
  const [verb, kind, id, ...rest] = words.filter((a) => a !== '--json');
  let result: ExtensionList | ExtensionDetail;
  if (verb === undefined || (verb === 'list' && kind === undefined)) {
    result = listExtensions(deps);
  } else if (verb === 'show' && kind !== undefined && id !== undefined && rest.length === 0) {
    result = showExtension(deps, kind, id);
  } else {
    process.stderr.write(`cli-hierarchy extensions: unknown arguments\n\n${EXTENSIONS_USAGE}`);
    return 2;
  }
  deps.log(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}
