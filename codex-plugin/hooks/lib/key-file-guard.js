// Generated from ai-sdlc-plugin/hooks/lib/key-file-guard.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Private key file guard (AISDLC-1975): the second layer behind the output redaction.
 *
 * Refuses a command or file tool that would print `~/.ai-sdlc/*.pem`. Passing the path
 * to a tool that uses the key (signing, `openssl ... -pubout`, `ls`) stays allowed.
 * Acts on parsed command words only (DEC-0267); a command that cannot be split, or
 * builds the path in a variable, is left to the output redaction.
 */

'use strict';

const { homedir } = require('os');
const { basename, dirname, join, resolve } = require('path');
const { splitSimpleCommands, commandWordIndex } = require('./tmux-server-guard');

const READERS = new Set(
  (
    'cat tac nl head tail less more most bat xxd od hexdump base64 base32 strings grep egrep ' +
    'fgrep rg ag awk gawk sed cut sort uniq paste fold rev tr dd jq yq diff pbcopy vi vim view ' +
    'nano emacs'
  ).split(' '),
);
/** Readers whose first operand is a pattern or a script, not a file. */
const PATTERN_FIRST = new Set('grep egrep fgrep rg ag awk gawk sed jq yq'.split(' '));
const PREFIXES = new Set('sudo nohup time nice exec xargs timeout'.split(' '));
const KEYWORDS = new Set('if then elif else while until do !'.split(' '));
/** Options of a prefix command whose value is the next word. */
const VALUE_OPTIONS = {
  sudo: {
    short: 'ughpCDrtUTR',
    long: new Set(
      (
        '--user --group --host --prompt --close-from --chdir --role --type --other-user ' +
        '--command-timeout --chroot'
      ).split(' '),
    ),
  },
  timeout: { short: 'sk', long: new Set(['--signal', '--kill-after']) },
};
const KEY_SUBCOMMANDS = new Set(['pkey', 'rsa', 'ec', 'dsa', 'pkcs8']);
const GLOB = /[*?[{]/;

function keyDir(home) {
  return join(home, '.ai-sdlc').toLowerCase();
}

function expand(word, cwd, home) {
  const path = word.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  return resolve(cwd, path);
}

/** True when `word` names a key file, or is a wildcard that can match one. */
function isKeyOperand(word, cwd, home) {
  const path = expand(word, cwd, home);
  if (dirname(path).toLowerCase() !== keyDir(home)) return false;
  const name = basename(path).toLowerCase();
  if (name.endsWith('.pem')) return true;
  if (!GLOB.test(name)) return false;
  // `*.json` cannot match a key; `*`, `s*` and `*.p?m` can.
  return !/\.[a-z0-9]+$/.test(name);
}

function isKeyDir(word, cwd, home) {
  return expand(word, cwd, home).toLowerCase() === keyDir(home);
}

function refusal(target) {
  return (
    `'${target}' is a private signing key, and its text would reach the model and the session ` +
    `transcript. Next step: use 'openssl pkey -in <file> -pubout' for the public key, 'ls -l ~/.ai-sdlc' ` +
    `to see the files, or pass the path to the signing command.`
  );
}

/** openssl prints the key unless the call asks for the public half or for no output. */
function opensslLeak(args, cwd, home) {
  const key = args.find((a) => isKeyOperand(a, cwd, home));
  if (!key) return null;
  const sub = args[0];
  if (sub === 'base64' || sub === 'enc' || sub === 'asn1parse') return key;
  if (!KEY_SUBCOMMANDS.has(sub)) return null;
  if (args.includes('-text')) return key;
  return args.includes('-pubout') || args.includes('-noout') ? null : key;
}

/** True when `option` of `prefix` takes the next word (`-u bob`, `-nu bob`, `--user bob`). */
function takesNextWord(prefix, option) {
  const spec = VALUE_OPTIONS[prefix];
  if (!spec) return false;
  if (option.startsWith('--')) return spec.long.has(option);
  const first = [...option.slice(1)].findIndex((c) => spec.short.includes(c));
  return first === option.length - 2;
}

/** The words from the command on: keywords, assignments and prefix commands are dropped. */
function commandWords(words) {
  let i = 0;
  for (;;) {
    i += commandWordIndex(words.slice(i));
    if (KEYWORDS.has(words[i])) {
      i++;
      continue;
    }
    const prefix = basename(words[i] || '');
    if (!PREFIXES.has(prefix)) return words.slice(i);
    i++;
    while (i < words.length && words[i].startsWith('-')) {
      i += takesNextWord(prefix, words[i]) ? 2 : 1;
    }
    // The duration.
    if (prefix === 'timeout') i++;
  }
}

function commandLeak(rest, cwd, home) {
  const name = rest.length && !rest[0].startsWith('<') ? basename(rest.shift()) : '';

  const args = [];
  const inputs = [];
  for (let k = 0; k < rest.length; k++) {
    const redirect = /^\d*([<>])[>&|]?(.*)$/.exec(rest[k]);
    if (!redirect) {
      args.push(rest[k]);
      continue;
    }
    const target = redirect[2] || rest[++k] || '';
    if (redirect[1] === '<') inputs.push(target);
  }

  if (name === '' || READERS.has(name)) {
    const redirected = inputs.find((a) => isKeyOperand(a, cwd, home));
    if (redirected) return redirected;
  }
  if (name === 'openssl') return opensslLeak(args, cwd, home);
  if (name === 'find') {
    const reads = args.some(
      (a, k) => /^-(?:exec|execdir|ok)$/.test(a) && READERS.has(basename(args[k + 1] || '')),
    );
    return reads ? args.find((a) => isKeyDir(a, cwd, home)) || null : null;
  }
  if (!READERS.has(name)) return null;

  let operands = args.filter((a) => !a.startsWith('-'));
  if (PATTERN_FIRST.has(name) && !args.some((a) => a === '-e' || a === '-f')) {
    operands = operands.slice(1);
  }
  const recursive =
    name === 'rg' ||
    name === 'ag' ||
    (/grep$/.test(name) && args.some((a) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(a)));
  return (
    operands.find((a) => isKeyOperand(a, cwd, home) || (recursive && isKeyDir(a, cwd, home))) ||
    null
  );
}

/** @returns {{ decision: 'none' } | { decision: 'deny', reason: string }} */
function evaluateKeyFileCommand(command, { cwd = process.cwd(), home = homedir() } = {}) {
  const none = { decision: 'none' };
  if (typeof command !== 'string' || !/pem|\.ai-sdlc/i.test(`${command} ${cwd}`)) return none;
  const substitutions = [];
  let commands;
  try {
    commands = splitSimpleCommands(command, substitutions);
    for (const inner of substitutions) {
      commands?.push(...(splitSimpleCommands(inner, substitutions) || []));
    }
  } catch {
    return none;
  }
  let dir = cwd;
  for (const simple of commands || []) {
    const words = commandWords(simple);
    if (words[0] === 'cd' && words[1]) {
      dir = expand(words[1], dir, home);
      continue;
    }
    const leak = commandLeak(words, dir, home);
    if (leak) return { decision: 'deny', reason: refusal(leak) };
  }
  return none;
}

/** Read of a key file, or a Grep that would print lines of one. */
function evaluateKeyFileTool(tool, input, { cwd = process.cwd(), home = homedir() } = {}) {
  const none = { decision: 'none' };
  let target = null;
  if (tool === 'Read') {
    target = input?.file_path;
    if (typeof target !== 'string' || !isKeyOperand(target, cwd, home)) return none;
  } else if (tool === 'Grep' && input?.output_mode === 'content') {
    target = input.path || cwd;
    if (!isKeyOperand(target, cwd, home) && !isKeyDir(target, cwd, home)) return none;
  } else {
    return none;
  }
  return { decision: 'deny', reason: refusal(target) };
}

module.exports = { evaluateKeyFileCommand, evaluateKeyFileTool };
