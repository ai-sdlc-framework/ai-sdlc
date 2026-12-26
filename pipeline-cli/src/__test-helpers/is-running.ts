/**
 * Whether a process is still running. A killed orphan that nothing has reaped
 * (a container without an init process, AISDLC-1760) is a zombie: signal 0
 * still reaches it, but it runs nothing.
 */
import { readFileSync } from 'node:fs';

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    // `<pid> (<comm>) <state> ...`; the command name may itself contain ')'.
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  } catch {
    return true; // no /proc (macOS): signal 0 is the answer
  }
}
