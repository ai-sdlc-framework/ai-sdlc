// Generated from ai-sdlc-plugin/hooks/lib/executor-permission.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Executor permission-prompt answers (AISDLC-1549).
 *
 * No human watches an executor pane, so a permission prompt there stalls the drain (AISDLC-1539.7
 * waited 16 hours on a dangerous-rm prompt). The PermissionRequest hook answers every prompt at
 * once: allow what is provably confined to the task's own space, deny the rest with a rewrite hint.
 *
 * Pure functions: `decideExecutorPrompt` takes the hook payload plus an environment description
 * and returns `{ decision, reason, kind }`. The caller owns reading stdin, logging and printing.
 */

'use strict';

const { homedir } = require('os');
const { posix } = require('path');
const { realpathSync } = require('fs');

const RM_NAMES = new Set(['rm', 'rmdir']);

/** Words a command may carry before the real command word. */
const PREFIX_WORDS = new Set(['command', 'builtin', 'exec', 'time']);

/** Non-removal commands a confined compound may carry; everything else is denied (AISDLC-1549). */
const SAFE_COMMANDS = new Set(['mkdir', 'ls', 'pwd', 'true', 'false', 'test', '[']);

/**
 * Split a shell command into segments. Each segment is `{ words, sepAfter }` where `words` are
 * unquoted tokens and `sepAfter` is the operator that ends it (`&&`, `||`, `;`, `|`, `&` or '').
 * Heredoc bodies are skipped. A token holding a substitution or expansion keeps a `dynamic` flag.
 * @param {string} command
 */
function splitSegments(command) {
  const segments = [];
  let words = [];
  let cur = '';
  let has = false;
  let dynamic = false;
  const heredocs = [];
  let hasComment = false;
  let hasHeredoc = false;
  const push = () => {
    if (has) words.push({ text: cur, dynamic });
    cur = '';
    has = false;
    dynamic = false;
  };
  const endSegment = (sep) => {
    push();
    if (words.length > 0 || sep) segments.push({ words, sepAfter: sep });
    words = [];
  };
  const n = command.length;
  let i = 0;
  while (i < n) {
    const c = command[i];
    if (c === '#' && !has) {
      // An unquoted word-leading `#` starts a shell comment the hook cannot tokenize like the shell.
      hasComment = true;
    }
    if (c === "'") {
      const j = command.indexOf("'", i + 1);
      const end = j === -1 ? n : j;
      cur += command.slice(i + 1, end);
      has = true;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      i++;
      has = true;
      while (i < n && command[i] !== '"') {
        if (command[i] === '\\' && command[i + 1] === '\n') {
          // Line continuation: the shell drops backslash-newline (AISDLC-1549).
          i += 2;
          continue;
        }
        if (command[i] === '\\' && i + 1 < n) {
          cur += command[i + 1];
          i += 2;
          continue;
        }
        if (command[i] === '$' || command[i] === '`') dynamic = true;
        cur += command[i];
        i++;
      }
      i++;
      continue;
    }
    if (c === '\\' && command[i + 1] === '\n') {
      // Line continuation: the shell drops backslash-newline, joining the pieces of a word.
      i += 2;
      continue;
    }
    if (c === '\\' && i + 1 < n) {
      cur += command[i + 1];
      has = true;
      i += 2;
      continue;
    }
    if (c === '$' || c === '`') {
      dynamic = true;
      cur += c;
      has = true;
      i++;
      continue;
    }
    if (c === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      const m = /^<<-?\s*(?:'([^'\n]+)'|"([^"\n]+)"|([^\s;&|<>()'"]+))/.exec(command.slice(i));
      if (m) {
        hasHeredoc = true;
        heredocs.push(m[1] ?? m[2] ?? m[3]);
        i += m[0].length;
        continue;
      }
    }
    if (c === '\n') {
      endSegment(';');
      i++;
      if (heredocs.length > 0) {
        for (const tag of heredocs.splice(0)) {
          let guard = 0;
          while (i < n && guard++ < 100000) {
            let e = command.indexOf('\n', i);
            if (e === -1) e = n;
            const line = command.slice(i, e).trim();
            i = Math.min(e + 1, n);
            if (line === tag) break;
          }
        }
      }
      continue;
    }
    if (c === '&' && command[i + 1] === '&') {
      endSegment('&&');
      i += 2;
      continue;
    }
    if (c === '|') {
      if (command[i + 1] === '|') {
        endSegment('||');
        i += 2;
      } else {
        endSegment('|');
        i++;
      }
      continue;
    }
    if (c === ';') {
      endSegment(';');
      i++;
      continue;
    }
    if (c === '&') {
      endSegment('&');
      i++;
      continue;
    }
    if (c === '(' || c === ')' || c === '{' || c === '}') {
      // Grouping and subshells: the contents cannot be tracked, so mark the whole command dynamic.
      if (c === '(' || c === ')') dynamic = true;
    }
    if (c === ' ' || c === '\t') {
      push();
      i++;
      continue;
    }
    cur += c;
    has = true;
    i++;
  }
  endSegment('');
  segments.hasComment = hasComment;
  segments.hasHeredoc = hasHeredoc;
  return segments;
}

/** Index of the command word, skipping `VAR=value` assignments and neutral prefixes. */
function commandIndex(words) {
  let k = 0;
  while (k < words.length) {
    const w = words[k].text;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || PREFIX_WORDS.has(w)) k++;
    else break;
  }
  return k;
}

/** True when `target` is `root` or lies strictly beneath it. */
function inside(target, root) {
  return target === root || target.startsWith(root.endsWith('/') ? root : `${root}/`);
}

/**
 * Realpath the deepest existing part of an absolute path and re-attach the rest, so a symlink
 * inside a confined directory that points outside is judged by where it leads (AISDLC-1549).
 */
function realResolve(abs) {
  let head = abs;
  let tail = '';
  for (let guard = 0; guard < 4096; guard++) {
    try {
      const real = realpathSync(head);
      return tail ? posix.join(real, tail) : real;
    } catch {
      const parent = posix.dirname(head);
      if (parent === head) return abs;
      tail = tail ? `${posix.basename(head)}/${tail}` : posix.basename(head);
      head = parent;
    }
  }
  return abs;
}

/** True when a path word holds a brace, `..` or a glob: the shell may expand it elsewhere. */
function unstablePath(text) {
  return text.includes('{') || text.includes('..') || /[*?[]/.test(text);
}

/** Basename of a command word, so `/bin/rm` is treated as `rm`. */
function baseName(text) {
  return text.includes('/') ? text.slice(text.lastIndexOf('/') + 1) : text;
}

/**
 * Resolve one path word against `cwd`. Returns the absolute path, or null when it cannot be
 * resolved statically (a variable, a substitution, a relative path with an unknown cwd).
 */
function resolvePath(word, cwd, home) {
  if (word.dynamic || /[$`]/.test(word.text)) return null;
  let t = word.text;
  if (t === '~' || t.startsWith('~/')) t = posix.join(home, t.slice(1));
  else if (t.startsWith('~')) return null;
  if (!t.startsWith('/')) {
    if (cwd === null) return null;
    t = posix.join(cwd, t);
  }
  const norm = posix.normalize(t);
  return norm.length > 1 && norm.endsWith('/') ? norm.slice(0, -1) : norm;
}

/**
 * Decide an `rm`/`rmdir` command. Returns `{ ok: true }` when every removal target is confined,
 * `{ ok: false }` otherwise, or `null` when the command holds no removal at all.
 * @param {string} command
 * @param {{cwd: string|null, worktree: string|null, tempDirs: string[], scratch: string|null, home: string}} env
 */
function analyzeRemoval(command, env) {
  // A heredoc delimiter the hook tokenizes differently from the shell hides body lines the shell
  // runs (<<"E"OF, <<E\\OF): deny any rm-bearing command that holds a heredoc (AISDLC-1549).
  if (/<<(?!<)/.test(command) && /(^|[^A-Za-z0-9_-])(rm|rmdir)([^A-Za-z0-9_-]|$)/.test(command)) {
    return { ok: false };
  }
  const segments = splitSegments(command);
  const commentSeen = segments.hasComment === true;
  const homeDir = env.home || homedir();
  let cwd = env.cwd ? posix.normalize(env.cwd) : null;
  let tainted = false;
  let sawRm = false;
  let confined = true;
  let cdSeen = false;
  let prevSep = '';
  const allowedRoots = [env.worktree, env.scratch]
    .filter(Boolean)
    .map((r) => realResolve(posix.normalize(r)));
  const tempRoots = env.tempDirs.map((d) => realResolve(posix.normalize(d)));

  const targetOk = (rawAbs) => {
    if (rawAbs === null) return false;
    const abs = realResolve(rawAbs);
    if (allowedRoots.some((r) => inside(abs, r))) return true;
    // Temp: strictly inside a subdirectory of a temp root, never the root itself.
    return tempRoots.some((r) => abs !== r && inside(abs, r));
  };

  for (const seg of segments) {
    const before = prevSep;
    prevSep = seg.sepAfter;
    const k = commandIndex(seg.words);
    const head = seg.words[k];
    // A substitution or grouping in any word of any segment runs code the static check cannot
    // see (`ls $(rm${IFS}-rf${IFS}~)`): the whole chain is unconfined (AISDLC-1549).
    if (seg.words.some((w) => w.dynamic || /[$`()]/.test(w.text))) confined = false;
    // An assignment-only `HOME=...` segment changes where `cd`/`~` lead: unconfined.
    if (seg.words.some((w) => /^HOME=/.test(w.text))) confined = false;
    if (!head) continue;
    const name = baseName(head.text);
    // An rm word anywhere but the command position (xargs rm, bash -c "rm ...", find -delete).
    const hidden = seg.words.some(
      (w, idx) =>
        (idx !== k && RM_NAMES.has(baseName(w.text))) ||
        /(^|[\s;&|`($/])(rm|rmdir)(\s|\)|$)/.test(w.text),
    );
    if (name === 'cd' || name === 'pushd') {
      const arg = seg.words[k + 1];
      cdSeen = true;
      // Only an absolute (or `~`) argument is modelled: `cd -` follows $OLDPWD, and a relative
      // name is searched in $CDPATH, which an inline `VAR=` prefix can set (AISDLC-1549).
      const absolute = arg && (arg.text.startsWith('/') || /^~(\/|$)/.test(arg.text));
      if (arg && arg.text.includes('\n')) cwd = null;
      else if (name === 'pushd' || k > 0 || seg.words.length > k + 2) cwd = null;
      else if (arg && (!absolute || unstablePath(arg.text))) cwd = null;
      else if (!arg) cwd = homeDir;
      else cwd = resolvePath(arg, cwd, homeDir);
      if (seg.sepAfter !== '&&') tainted = true;
      continue;
    }
    if (RM_NAMES.has(name)) {
      sawRm = true;
      // A `cd` earlier in the chain only holds when every link up to this rm is `&&`.
      if (tainted || head.dynamic || (cdSeen && before !== '&&' && before !== '')) {
        confined = false;
        continue;
      }
      const operands = [];
      let afterDashes = false;
      for (const w of seg.words.slice(k + 1)) {
        if (!afterDashes && w.text === '--') {
          afterDashes = true;
          continue;
        }
        if (!afterDashes && w.text.startsWith('-') && w.text.length > 1) continue;
        operands.push(w);
      }
      if (operands.length === 0) {
        confined = false;
        continue;
      }
      // A redirect word in an rm segment can write or read outside the confined targets: deny.
      if (seg.words.slice(k + 1).some((w) => /[<>]/.test(w.text))) {
        confined = false;
        continue;
      }
      for (const op of operands) {
        // zsh expands a leading `=cmd` to the path of cmd, which the static check cannot see.
        if (op.text.includes('\n') || op.text.startsWith('=')) {
          confined = false;
          continue;
        }
        // Brace expansion and `..` change what the shell removes after our static check: refuse.
        // A glob may only sit in the last path component, so nothing after it escapes the check.
        const gi = op.text.search(/[*?[]/);
        if (
          op.text.includes('{') ||
          op.text.includes('..') ||
          (gi !== -1 && op.text.slice(gi).includes('/'))
        ) {
          confined = false;
          continue;
        }
        // A glob must expand below a confined directory: judge the path up to the first glob char.
        const idx = op.text.search(/[*?[]/);
        let judged = op;
        if (idx !== -1) {
          const base = op.text.slice(0, idx);
          const dir =
            base.endsWith('/') || base === '' ? base : base.slice(0, base.lastIndexOf('/') + 1);
          if (dir === '' && base !== '') {
            judged = { text: '.', dynamic: false };
          } else {
            judged = { text: dir === '' ? '.' : dir, dynamic: op.dynamic };
          }
          // `rm *` in a directory expands inside it; the directory itself must be confined and
          // strictly below a temp root (checked by targetOk).
        }
        const abs = resolvePath(judged, cwd, homeDir);
        if (!targetOk(abs)) confined = false;
        // The worktree root itself and a bare home or filesystem root are never removable.
        if (abs !== null && env.worktree && abs === posix.normalize(env.worktree) && idx === -1) {
          confined = false;
        }
      }
      continue;
    }
    if (hidden) sawRm = true;
    // Any other command (or a redirect) is not covered by the rm decision: deny the whole chain.
    const redirects = seg.words.some((w) => /[<>]/.test(w.text));
    if (hidden || redirects || !SAFE_COMMANDS.has(name)) confined = false;
  }
  // A heredoc delimiter the hook reads differently from the shell hides body lines the shell runs;
  // quoting or escaping can also hide the rm word from a raw-text test (r\\m, r''m, "r"m).
  if (segments.hasHeredoc === true) {
    const bare = command.replace(/[\\'"]/g, '');
    if (sawRm || /(^|[^A-Za-z0-9_-])(rm|rmdir)([^A-Za-z0-9_-]|$)/.test(bare)) return { ok: false };
  }
  if (!sawRm) return null;
  return { ok: confined && !commentSeen };
}

/** Short single-line form of a tool input for logs and messages. */
function summarizeInput(toolName, toolInput) {
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {};
  const raw =
    typeof input.command === 'string'
      ? input.command
      : typeof input.file_path === 'string'
        ? input.file_path
        : JSON.stringify(input);
  const one = String(raw || toolName)
    .replace(/\s+/g, ' ')
    .trim();
  return one.length > 120 ? `${one.slice(0, 117)}...` : one;
}

const RM_DENY = (worktree) =>
  `Executor prompt auto-denied: rm targets must be explicit paths inside ${worktree || 'the task worktree'} or a temp subdirectory, and a cd before rm must be joined with &&. Rewrite the command.`;

const GENERIC_DENY = (tool, summary) =>
  `Executor prompt auto-denied (no human watches executor panes): ${tool} ${summary}. Use a command that runs without a prompt, or report the step in the verdict notes.`;

/**
 * Decide an executor permission request.
 * @param {{tool_name?: string, tool_input?: object}} input hook payload
 * @param {{cwd: string|null, worktree: string|null, tempDirs: string[], scratch: string|null, home: string}} env
 * @returns {{decision: 'allow'|'deny', reason: string, kind: 'rm'|'other'|'ask-user-question', summary: string}}
 */
function decideExecutorPrompt(input, env) {
  const tool = input && typeof input.tool_name === 'string' ? input.tool_name : 'unknown-tool';
  const toolInput = (input && input.tool_input) || {};
  const summary = summarizeInput(tool, toolInput);
  if (tool === 'AskUserQuestion') {
    return {
      decision: 'deny',
      kind: 'ask-user-question',
      summary,
      reason:
        'Executor prompt auto-denied (no human watches executor panes): AskUserQuestion. Executor questions have no channel; record the question in the verdict notes and continue with the safest reading.',
    };
  }
  if (tool === 'Bash' && typeof toolInput.command === 'string') {
    const verdict = analyzeRemoval(toolInput.command, env);
    if (verdict) {
      return verdict.ok
        ? { decision: 'allow', kind: 'rm', summary, reason: '' }
        : { decision: 'deny', kind: 'rm', summary, reason: RM_DENY(env.worktree) };
    }
  }
  return { decision: 'deny', kind: 'other', summary, reason: GENERIC_DENY(tool, summary) };
}

module.exports = { analyzeRemoval, decideExecutorPrompt, splitSegments, summarizeInput };
