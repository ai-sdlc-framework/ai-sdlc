import { DEFAULT_PORT } from '@ai-sdlc/control-contract';

export interface Args {
  project?: string;
  /** The project registry file; at least one of `project` and `registry` is given. */
  registry?: string;
  port: number;
  tokenFile?: string;
}

export const USAGE =
  'usage: ai-sdlc-control-service [--project <root>] [--registry <file>] [--port <n>] [--token-file <path>]';

/** Reads `--project`, `--registry`, `--port` and `--token-file`; returns the usage text when the input is not usable. */
export function parseArgs(argv: readonly string[]): Args | { error: string } {
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const project = arg('project');
  const registry = arg('registry');
  if (!project && !registry) return { error: USAGE };
  const raw = arg('port');
  const port = raw === undefined ? DEFAULT_PORT : Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) return { error: USAGE };
  return { project, registry, port, tokenFile: arg('token-file') };
}
