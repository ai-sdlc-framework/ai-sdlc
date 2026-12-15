import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { evaluateTmuxCommand } = createRequire(import.meta.url)('./tmux-server-guard.js');
const d = (c) => evaluateTmuxCommand(c, {}).decision;

describe('tmux-server-guard', () => {
  it('denies', () => {
    for (const c of [
      'tmux kill-server',
      'tmux kill-session -t =x',
      'export TMUX_TMPDIR=$(mktemp -d); tmux new-session -d -s s cat; tmux kill-server',
      'cd /tmp && tmux kill-ses -t x',
      '/opt/homebrew/bin/tmux kill-server',
      'TMUX_TMPDIR=/tmp/x tmux kill-server',
      'env -u TMUX tmux kill-server',
      'command tmux kill-server',
      'tmux -u kill-server',
      'tmux ls\ntmux kill-server',
      "tmux -f 'a b' kill-server",
    ]) {
      assert.equal(d(c), 'deny', c);
    }
    assert.match(evaluateTmuxCommand('tmux kill-server', {}).reason, /Name a private socket/);
  });
  it('allows a named socket', () => {
    for (const c of [
      'tmux -L test kill-server',
      'tmux -S /tmp/x/sock kill-session -t =a',
      'env -u TMUX tmux -L t kill-server',
      'tmux -Ltest kill-server',
    ]) {
      assert.equal(d(c), 'allow', c);
    }
  });
  it('is none for everything else', () => {
    for (const c of [
      'echo "tmux kill-server"',
      "cat <<'EOF'\ntmux kill-server\nEOF",
      'cat <<-EOF\n\ttmux kill-server\n\tEOF\necho hi',
      'grep -rn kill-server .',
      'git commit -m "guard tmux kill-server"',
      'tmux ls',
      'tmux attach -t =a',
      'tmux new-session -d -s a',
      'tmux kill-pane -t a',
      'tmux kill-s',
      'echo "tmux kill-server',
      '# tmux kill-server',
      'tmux',
      'cat <<<x',
      '',
    ]) {
      assert.equal(d(c), 'none', c);
    }
    assert.equal(evaluateTmuxCommand(undefined, {}).decision, 'none');
  });
});
