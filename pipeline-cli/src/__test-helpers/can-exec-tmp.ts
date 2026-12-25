/**
 * False where a script written to the temp directory cannot be executed. The
 * fork PR sandbox mounts every writable path `noexec` (AISDLC-1760), so tests
 * that run a fake `gh`, a fake formatter or a git hook from there skip in it.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function canExecIn(parent: string): boolean {
  const dir = mkdtempSync(join(parent, 'exec-probe-'));
  try {
    const script = join(dir, 'probe.sh');
    writeFileSync(script, '#!/bin/sh\n', { mode: 0o755 });
    execFileSync(script, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const CAN_EXEC_TMP = canExecIn(tmpdir());
