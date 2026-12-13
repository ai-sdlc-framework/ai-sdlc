/** A process runner that answers like tmux and keeps a list of what was asked. */
export interface Asked {
  file: string;
  args: readonly string[];
}

export function fakeRunner(opts: { paneLines?: number; sessions?: string[] } = {}) {
  const asked: Asked[] = [];
  const run = (file: string, args: readonly string[]) => {
    asked.push({ file, args });
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    if (args[0] === 'list-windows') return ok(`${(opts.sessions ?? []).join('\n')}\n`);
    if (args[0] === 'capture-pane') {
      const n = opts.paneLines ?? 1000;
      return ok(Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    }
    return ok();
  };
  return { run, asked };
}
