import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * The files under `.ai-sdlc/` that are plain configuration, by name. The list is fixed here: a name
 * outside it is refused, so the call can never read a secret, a token file or any other path.
 */
export const CONFIG_FILE_NAMES = [
  'agent-role.yaml',
  'autonomy-policy.yaml',
  'capabilities.yaml',
  'config-version.yaml',
  'dor-config.yaml',
  'gates.yaml',
  'judgment-config.yaml',
  'lifecycle-approvers.yaml',
  'model-routing.yaml',
  'patch-coverage.yaml',
  'pipeline.yaml',
  'pr-lifecycle.yaml',
  'quality-gate.yaml',
  'review-config.yaml',
  'trusted-reviewers.yaml',
] as const;

/** The most bytes of one file the call returns, whatever the request asks for. */
export const MAX_CONFIG_FILE_BYTES = 64 * 1024;

interface ConfigFile {
  name: string;
  present: boolean;
  text: string;
  bytes: number;
  truncated: boolean;
}

export type ConfigFilesResult =
  { ok: true; files: ConfigFile[]; maxBytes: number } | { ok: false; reason: 'not-a-config-file' };

const names: readonly string[] = CONFIG_FILE_NAMES;

function absent(name: string): ConfigFile {
  return { name, present: false, text: '', bytes: 0, truncated: false };
}

/** Reads one listed file, up to `limit` bytes. A symlink, a non-file or an unreadable file is absent. */
function readOne(dir: string, name: string, limit: number): ConfigFile {
  try {
    const file = path.join(dir, name);
    if (!lstatSync(file).isFile()) return absent(name);
    if (path.dirname(realpathSync(file)) !== realpathSync(dir)) return absent(name);
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, limit));
      const n = readSync(fd, buf, 0, buf.length, 0);
      return {
        name,
        present: true,
        text: buf.subarray(0, n).toString('utf8'),
        bytes: n,
        truncated: size > n,
      };
    } finally {
      closeSync(fd);
    }
  } catch {
    return absent(name);
  }
}

/** The configuration files of a project, or the one named; a name outside the fixed list is refused. */
export function readConfigFiles(
  projectRoot: string,
  req: { name?: string; maxBytes?: number },
): ConfigFilesResult {
  if (req.name !== undefined && !names.includes(req.name)) {
    return { ok: false, reason: 'not-a-config-file' };
  }
  const limit = Math.min(req.maxBytes ?? MAX_CONFIG_FILE_BYTES, MAX_CONFIG_FILE_BYTES);
  const dir = path.join(projectRoot, '.ai-sdlc');
  const wanted = req.name === undefined ? CONFIG_FILE_NAMES : [req.name];
  return { ok: true, files: wanted.map((n) => readOne(dir, n, limit)), maxBytes: limit };
}
