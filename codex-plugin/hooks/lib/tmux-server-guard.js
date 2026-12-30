// Generated from ai-sdlc-plugin/hooks/lib/tmux-server-guard.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * tmux server guard (AISDLC-1611).
 *
 * Incident 2026-12-14: an agent ran `export TMUX_TMPDIR=...; tmux new-session ...;
 * tmux kill-server` inside its own tmux pane. `TMUX` was still set and tmux prefers it
 * over `TMUX_TMPDIR`, so `kill-server` stopped the machine's real server and every
 * agent session with it.
 *
 * evaluateTmuxCommand(command, env) returns
 *   { decision: 'none' }          not a tmux kill-server / kill-session
 *   { decision: 'allow' }         one that names its own socket with -L or -S
 *   { decision: 'deny', reason }  one that does not
 *
 * Acts only on a parsed command word `tmux` (DEC-0267): the text `kill-server` inside
 * quotes, a heredoc body, a comment or another command's arguments never matches.
 * Pure: no git or tmux call. A command that cannot be split (unbalanced quotes)
 * returns `none` (fail open). `env` is accepted for symmetry; the decision does not
 * depend on it because clearing TMUX or setting TMUX_TMPDIR cannot be verified.
 */

const SEPARATORS = new Set([';', '&', '|', '\n', '(', ')', '`', '{', '}']);

/** Delimiter of the heredoc whose `<<` starts at `i`, and the index after it. */
function readHeredocOpener(command, i) {
  let j = i + 2;
  let strip = false;
  if (command[j] === '-') {
    strip = true;
    j++;
  }
  while (command[j] === ' ' || command[j] === '\t') j++;
  let delim = '';
  let quoted = false;
  for (; j < command.length && !/[\s;&|()<>]/.test(command[j]); j++) {
    if (command[j] === "'" || command[j] === '"' || command[j] === '\\') quoted = true;
    else delim += command[j];
  }
  return { delim, strip, quoted, end: j };
}

/** Skip the pending heredoc bodies starting at `i`; unquoted bodies go to `onExpanded`. */
function skipHeredocs(command, i, pending, onExpanded) {
  const n = command.length;
  while (pending.length) {
    const { delim, strip, quoted } = pending.shift();
    const start = i;
    let bodyEnd = n;
    while (i < n) {
      let e = command.indexOf('\n', i);
      if (e === -1) e = n;
      const line = command.slice(i, e);
      const lineStart = i;
      i = Math.min(e + 1, n);
      if ((strip ? line.replace(/^\t+/, '') : line) === delim) {
        bodyEnd = lineStart;
        break;
      }
    }
    if (!quoted && onExpanded) onExpanded(command.slice(start, bodyEnd));
  }
  return i;
}

/** End (exclusive) of the `$(...)` or backtick substitution starting at `i`; -1 if unclosed. */
function substitutionEnd(command, i) {
  const n = command.length;
  if (command[i] === '`') {
    for (let j = i + 1; j < n; j++) {
      if (command[j] === '\\') j++;
      else if (command[j] === '`') return j + 1;
    }
    return -1;
  }
  let depth = 0;
  let quote = null;
  const pending = [];
  for (let j = i + 1; j < n; j++) {
    const c = command[j];
    if (quote === "'") {
      if (c === "'") quote = null;
    } else if (c === '\\') j++;
    else if (c === '$' && command[j + 1] === '(') {
      const end = substitutionEnd(command, j);
      if (end === -1) return -1;
      j = end - 1;
    } else if (quote === '"') {
      if (c === '"') quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === '<' && command[j + 1] === '<' && command[j + 2] !== '<') {
      const heredoc = readHeredocOpener(command, j);
      pending.push(heredoc);
      j = heredoc.end - 1;
    } else if (c === '\n' && pending.length) j = skipHeredocs(command, j + 1, pending) - 1;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return j + 1;
  }
  return -1;
}

/** The command text inside every substitution that the shell expands within `text`. */
function collectSubstitutions(text, into) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '`' || (text[i] === '$' && text[i + 1] === '(')) {
      const end = substitutionEnd(text, i);
      if (end === -1) continue;
      into.push(text.slice(i + (text[i] === '`' ? 1 : 2), end - 1));
      i = end - 1;
    }
  }
}

/**
 * @param {string} command
 * @param {string[]} [substitutions] when given, receives the command substitutions found inside
 *   double quotes and unquoted heredoc bodies (the words alone would hide them)
 * @returns {string[][] | null} simple commands as word lists, or null when unparseable
 */
function splitSimpleCommands(command, substitutions) {
  const collect = substitutions && ((text) => collectSubstitutions(text, substitutions));
  const commands = [];
  let words = [];
  let word = null;
  const pendingHeredocs = [];
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  let i = 0;
  const n = command.length;
  while (i < n) {
    const c = command[i];
    if (c === '\\') {
      if (i + 1 < n) word = (word ?? '') + command[i + 1];
      i += 2;
    } else if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end === -1) return null;
      word = (word ?? '') + command.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      let j = i + 1;
      let s = '';
      for (; j < n && command[j] !== '"'; j++) {
        if (substitutions && (command[j] === '`' || command.startsWith('$(', j))) {
          // A substitution has its own quoting: take it whole.
          const end = substitutionEnd(command, j);
          if (end === -1) return null;
          collect(command.slice(j, end));
          s += command.slice(j, end);
          j = end - 1;
          continue;
        }
        if (command[j] === '\\' && j + 1 < n) j++;
        s += command[j];
      }
      if (j >= n) return null;
      word = (word ?? '') + s;
      i = j + 1;
    } else if (c === '#' && word === null) {
      while (i < n && command[i] !== '\n') i++;
    } else if (c === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      const heredoc = readHeredocOpener(command, i);
      if (!heredoc.delim) return null;
      pendingHeredocs.push(heredoc);
      endWord();
      i = heredoc.end;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
      i++;
    } else if (SEPARATORS.has(c)) {
      endCommand();
      i++;
      if (c === '\n') {
        // Skip each pending heredoc body up to its delimiter line.
        i = skipHeredocs(command, i, pendingHeredocs, collect);
      }
    } else {
      word = (word ?? '') + c;
      i++;
    }
  }
  endCommand();
  return commands;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Index of the command word after assignments and env / command prefixes. */
function commandWordIndex(words) {
  let i = 0;
  for (;;) {
    while (i < words.length && ASSIGNMENT.test(words[i])) i++;
    if (words[i] === 'env') {
      i++;
      while (i < words.length) {
        if (words[i] === '-u' || words[i] === '-C' || words[i] === '-S') i += 2;
        else if (words[i].startsWith('-') || ASSIGNMENT.test(words[i])) i++;
        else break;
      }
      continue;
    }
    if (words[i] === 'command') {
      i++;
      while (i < words.length && words[i].startsWith('-')) i++;
      continue;
    }
    return i;
  }
}

const NO_ARG_FLAGS = '2CDluNvV';
const ARG_FLAGS = 'cfLST';

/** @returns {'kill-server' | 'kill-session' | null} */
function killSubcommand(word) {
  // tmux accepts any unambiguous prefix; kill-pane and kill-window share "kill-".
  if (word.length >= 'kill-ser'.length && 'kill-server'.startsWith(word)) return 'kill-server';
  if (word.length >= 'kill-ses'.length && 'kill-session'.startsWith(word)) return 'kill-session';
  return null;
}

function evaluateSimpleCommand(words) {
  const idx = commandWordIndex(words);
  const cmd = words[idx];
  if (cmd !== 'tmux' && !(cmd && cmd.endsWith('/tmux'))) return null;
  let named = false;
  let i = idx + 1;
  while (i < words.length && /^-./.test(words[i])) {
    const w = words[i];
    i++;
    for (let k = 1; k < w.length; k++) {
      if (ARG_FLAGS.includes(w[k])) {
        if (w[k] === 'L' || w[k] === 'S') named = true;
        if (k === w.length - 1) i++;
        break;
      }
      if (!NO_ARG_FLAGS.includes(w[k])) break;
    }
  }
  const sub = i < words.length ? killSubcommand(words[i]) : null;
  if (!sub) return null;
  if (named) return { decision: 'allow' };
  return {
    decision: 'deny',
    reason: `tmux ${sub} without -L or -S acts on the tmux server named by TMUX, which runs every agent session on this machine. Name a private socket: \`tmux -L <name> ${sub}\` or \`tmux -S <path> ${sub}\`.`,
  };
}

function evaluateTmuxCommand(command, env) {
  void env;
  if (typeof command !== 'string' || !command.includes('tmux')) return { decision: 'none' };
  let commands;
  try {
    commands = splitSimpleCommands(command);
  } catch {
    return { decision: 'none' };
  }
  if (!commands) return { decision: 'none' };
  let allowed = false;
  for (const words of commands) {
    const verdict = evaluateSimpleCommand(words);
    if (!verdict) continue;
    if (verdict.decision === 'deny') return verdict;
    allowed = true;
  }
  return { decision: allowed ? 'allow' : 'none' };
}

module.exports = { evaluateTmuxCommand, splitSimpleCommands, commandWordIndex };
