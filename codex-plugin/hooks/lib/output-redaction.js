// Generated from ai-sdlc-plugin/hooks/lib/output-redaction.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * Secret redaction of tool output (AISDLC-1975).
 *
 * Uses the one existing redactor, `SECRET_PATTERNS` of `@ai-sdlc/reference`
 * (reference/src/security/secret-redact.ts), and adds no token shapes, only one
 * assignment rule: `name: value` where the name ends in SECRET (AISDLC-1980). Tool
 * output is not a log line: an agent edits the files it reads, so two things differ:
 *
 *  - HIGH-ENTROPY is not applied. It shreds content hashes and public keys.
 *  - The assignment rules (`NAME=value`, `name: value`, `--flag value`, auth header)
 *    only redact a value that looks literal, so source such as `password: string` or
 *    `const tokens = text.split(' ')` stays readable. An auth header value is a
 *    credential unless it names a variable or a placeholder.
 */

'use strict';

const { existsSync } = require('fs');
const { join } = require('path');
const { pathToFileURL } = require('url');

const SKIPPED = new Set(['HIGH-ENTROPY']);
const ASSIGNMENT_RULES = new Set(['ENV_ASSIGNMENT', 'COLON_SECRET', 'FLAG_SECRET', 'AUTH_HEADER']);

/**
 * The shared COLON_SECRET leaves a bare `secret` name alone, which records rely on.
 * Same value forms as that rule; the literal-value check applies.
 */
const SECRET_NAME_COLON = {
  name: 'COLON_SECRET',
  regex:
    /(SECRET["']?[ \t]{0,20}:(?!=)[ \t]{0,20})(?:(["'])(?!\[REDACTED:)(?:(?!\2)[^\\\n]|\\.)+\2|(?!["'`]|\[REDACTED:)[^\s,;}\])]+)/gi,
  replacement: '$1$2[REDACTED:COLON_SECRET]$2',
};

/** A run that reads as token material: 16 or more characters, letters and digits. */
const MIXED_RUN = /(?=[A-Za-z0-9+/=_-]{16})(?=[A-Za-z+/=_-]*\d)(?=[0-9+/=_-]*[A-Za-z])/;

/** A private key whose END line is missing (cut by `head`) or whose type the redactor lacks. */
const OPEN_KEY =
  /-----BEGIN [A-Z ]{0,32}PRIVATE KEY(?: BLOCK)?-----(?:\r?\n(?:[A-Za-z-]{2,32}: [^\r\n]{0,256}|[A-Za-z0-9+/=]{0,256}))*\r?\n[A-Za-z0-9+/=]{16,256}(?:\r?\n[A-Za-z0-9+/=]{0,256})*(?:\r?\n-----END [A-Z ]{0,32}PRIVATE KEY(?: BLOCK)?-----)?/g;

const REDACTOR_REL = join('dist', 'security', 'secret-redact.js');

/** The runtime dependencies of the plugin, under which npm may nest the redactor. */
const DEPENDENCY_PARENTS = ['orchestrator', 'pipeline-cli', 'plugin-mcp-server'];

/** First existing copy of the redactor: plugin install, then the monorepo checkout. */
function findRedactor(env = process.env, pluginDir = join(__dirname, '..', '..')) {
  const roots = [env.CLAUDE_PLUGIN_ROOT, pluginDir].filter(Boolean);
  const nested = DEPENDENCY_PARENTS.map((name) =>
    join('@ai-sdlc', name, 'node_modules', '@ai-sdlc', 'reference'),
  );
  const packages = [join('@ai-sdlc', 'reference'), ...nested];
  const candidates = roots.flatMap((root) =>
    packages.map((pkg) => join(root, 'node_modules', pkg, REDACTOR_REL)),
  );
  candidates.push(join(pluginDir, '..', 'reference', REDACTOR_REL));
  return candidates.find((c) => existsSync(c));
}

/** `SECRET_PATTERNS`, or null when no copy of the redactor can be loaded. */
async function loadPatterns(env, pluginDir) {
  const file = findRedactor(env, pluginDir);
  if (!file) return null;
  const mod = await import(pathToFileURL(file).href);
  return Array.isArray(mod.SECRET_PATTERNS) ? mod.SECRET_PATTERNS : null;
}

/** True when an assignment match holds a value, not a reference or a piece of code. */
function isLiteralValue(rule, match, prefix, quote, offset, text) {
  const value = match.slice(prefix.length).replace(/^["']+|["']+$/g, '');
  if (rule === 'AUTH_HEADER') return !/^[$<{]/.test(value);
  if (!value || /^(?:\$|<|\*+$|\[)/.test(value)) return false;
  // The match starts at the keyword: take the rest of the name from the text before it.
  const head = /[A-Za-z0-9_]{0,128}$/.exec(text.slice(Math.max(0, offset - 128), offset))[0];
  const env = /^([A-Z0-9_]+)=$/.exec(head + prefix);
  if (env) {
    // `env` and `.env` form.
    const name = env[1];
    if (name === 'PWD' || /(?:PATH|FILE|DIR)$/.test(name)) return false;
    return !(/^\d+$/.test(value) && (value.length < 8 || /TOKENS/.test(name)));
  }
  if (value.length < 8 || !/[A-Za-z]/.test(value) || !/\d/.test(value)) return false;
  if (quote) return !/\s/.test(value);
  if (!/^[A-Za-z0-9+/=_\-!@#%^&*.]+$/.test(value)) return false;
  // A dot is also how code reads a property: then ask for token material.
  return !value.includes('.') || MIXED_RUN.test(value);
}

function applyPattern(text, pattern) {
  const replacement = pattern.replacement ?? `[REDACTED:${pattern.name}]`;
  return text.replace(pattern.regex, (...args) => {
    const match = args[0];
    const offset = args[args.length - 2];
    const groups = args.slice(1, -2);
    if (ASSIGNMENT_RULES.has(pattern.name)) {
      if (!isLiteralValue(pattern.name, match, groups[0] ?? '', groups[1], offset, text))
        return match;
    }
    if (typeof replacement === 'function') return replacement(match);
    return replacement.replace(/\$(\d)/g, (_, n) => groups[n - 1] ?? '');
  });
}

function redactText(text, patterns) {
  let out = text;
  for (const pattern of [...patterns, SECRET_NAME_COLON]) {
    if (!SKIPPED.has(pattern.name)) out = applyPattern(out, pattern);
  }
  return out.replace(OPEN_KEY, '[REDACTED:PRIVATE_KEY_BLOCK]');
}

/**
 * Redacts every string of a tool response and keeps its shape, because the harness
 * ignores a replacement of another shape.
 *
 * @returns {{ changed: boolean, value: unknown }}
 */
function redactResponse(response, patterns) {
  let changed = false;
  const walk = (node) => {
    if (typeof node === 'string') {
      const out = redactText(node, patterns);
      if (out !== node) changed = true;
      return out;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(
      Object.entries(node).map(([key, v]) => {
        // Image and PDF bytes are not text.
        const binary = key === 'base64' || (key === 'stdout' && node.isImage === true);
        return [key, binary ? v : walk(v)];
      }),
    );
  };
  const value = walk(response);
  return { changed, value };
}

module.exports = { findRedactor, loadPatterns, redactText, redactResponse };
