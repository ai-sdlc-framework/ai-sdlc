// Install step: makes node-pty's prebuilt `spawn-helper` executable. pnpm can unpack it as 0644,
// and then every terminal fails with "posix_spawnp failed". Does nothing when node-pty or its
// prebuilds are absent (it is an optional dependency), and never fails the install.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** The `prebuilds` folder of the installed node-pty, or the one given as the first argument. */
function prebuildsDir() {
  if (process.argv[2]) return process.argv[2];
  try {
    const pkg = createRequire(import.meta.url).resolve('node-pty/package.json');
    return join(dirname(pkg), 'prebuilds');
  } catch {
    return null;
  }
}

try {
  const dir = prebuildsDir();
  if (dir && existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      const helper = join(dir, name, 'spawn-helper');
      if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111);
    }
  }
} catch {
  // an install step that cannot help must not block the install
}
