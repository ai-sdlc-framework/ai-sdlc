/**
 * AISDLC-1758 forged-approval fence: an agent session never gives the approval a person gives.
 *
 * A fork PR lands once an account on `mergeAuthors` approves it, and agent sessions use that
 * person's GitHub login. Refused: an approving PR review (`gh pr review --approve`, the REST
 * reviews endpoint and the GraphQL review mutations) and the approval of a pending deployment.
 * A comment, a request for changes and a rejected deployment stay allowed.
 *
 * Covers sessions with this plugin loaded, and nothing else.
 *
 * evaluateApprovalCommand(command, { readFile }) returns { decision: 'none' | 'deny', reason? }.
 * evaluateApprovalTool(toolName, toolInput) does the same for an MCP review tool.
 */

'use strict';

const { splitSimpleCommands, commandWordIndex } = require('./tmux-server-guard');

const SHELL_KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!']);
const WRAPPERS = new Set(['xargs', 'timeout', 'nohup', 'time', 'nice', 'sudo', 'exec']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const HTTP_CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh']);

const WRAPPED = new Set(['gh', 'eval', ...HTTP_CLIENTS, ...SHELLS]);
const MAX_DEPTH = 6;

const REVIEWS_ENDPOINT = /\/pulls\/[^/\s]+\/reviews(?:\/[^/\s]+\/events)?(?![\w/])/;
const DEPLOYMENT_ENDPOINT =
  /\/actions\/runs\/[^/\s]+\/(?:pending_deployments|deployment_protection_rule)(?![\w/])/;
const REVIEW_MUTATION = /\b(?:addPullRequestReview|submitPullRequestReview)\b/;
const APPROVE_EVENT = /\bAPPROVE\b/i;
const OTHER_EVENT = /\b(?:COMMENT|REQUEST_CHANGES)\b/;
const APPROVED_STATE = /\bapproved\b/i;
const REJECTED_STATE = /\brejected\b/i;

const WHAT_REVIEW = 'an agent session may not submit an approving pull request review';
const WHAT_DEPLOYMENT = 'an agent session may not approve a pending deployment';

/** `key: value`, `key=value` or `key:=value`, quoted or not. */
const field = (key, value) =>
  new RegExp(`\\b${key}["'\\\\]*\\s*(?::=|[:=])\\s*["'\\\\]*(?:${value})\\b`, 'i');
const APPROVE_FIELD = field('event', 'APPROVE');
const OTHER_EVENT_FIELD = field('event', 'COMMENT|REQUEST_CHANGES');
const APPROVED_FIELD = field('state', 'approved');
const REJECTED_FIELD = field('state', 'rejected');

/**
 * Does the shell write part of this GraphQL document? A declared GraphQL variable is not an
 * expansion, one inside a string literal cannot change what the request does, and a read
 * operation cannot approve anything.
 */
function hiddenQuery(query) {
  if (/^\s*(?:query\b|\{)/.test(query)) return false;
  const code = query.replace(/"(?:\\.|[^"\\])*"/g, '""');
  if (/`|\$(?![A-Za-z_])/.test(code)) return true;
  return [...code.matchAll(/\$([A-Za-z_]\w*)/g)].some(
    ([, name]) => !new RegExp(`\\$${name}\\s*:`).test(code),
  );
}

const basename = (w) => w.slice(w.lastIndexOf('/') + 1);

/** `gh pr review` argv after the word `review`: does it approve? */
function reviewApproves(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--approve' || (a.startsWith('--approve=') && !a.endsWith('=false'))) return true;
    if (a === '--body' || a === '--body-file' || a === '--repo') i++;
    else if (/^-[^-]/.test(a)) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'a') return true;
        // -b, -F and -R take a value: the rest of the word, or the next word.
        if ('bFR'.includes(a[k])) {
          if (k === a.length - 1) i++;
          break;
        }
      }
    }
  }
  return false;
}

/** Method, `key=value` fields and file inputs of a `gh api` argv. */
function parseGhApi(args) {
  const fields = [];
  const inputs = [];
  let method = null;
  for (let i = 0; i < args.length; i++) {
    const m = /^(-X|--method|-f|-F|--field|--raw-field|--input)(?:=?(.*))?$/s.exec(args[i]);
    if (!m) continue;
    const value = m[2] ? m[2] : (args[++i] ?? '');
    if (m[1] === '-X' || m[1] === '--method') method = value.toUpperCase();
    else if (m[1] === '--input') inputs.push(value);
    else fields.push({ typed: m[1] === '-F' || m[1] === '--field', text: value });
  }
  const writes = method ? method !== 'GET' : fields.length > 0 || inputs.length > 0;
  return { fields, inputs, writes };
}

function evaluateGhApi(args, raw, readFile) {
  const { fields, inputs, writes } = parseGhApi(args);
  const joined = args.join(' ');
  const graphql = args.some((a) => a === 'graphql');
  // Text the request is built from: the command itself and every file it reads.
  const files = [...inputs];
  for (const f of fields) {
    const m = /^[^=]+=@(.+)$/s.exec(f.text);
    if (f.typed && m) files.push(m[1]);
  }
  let unreadable = false;
  let body = '';
  for (const file of files) {
    const text = file === '-' || !readFile ? null : readFile(file);
    if (text === null || text === undefined) unreadable = true;
    else body += `\n${text}`;
  }
  const all = `${raw}${body}`;

  if (graphql) {
    const shellQuery = fields.some(
      ({ text }) =>
        text.startsWith('query=') && !text.startsWith('query=@') && hiddenQuery(text.slice(6)),
    );
    // A body taken from stdin is visible only when the command itself carries it.
    const hiddenInput = inputs.some((file) =>
      file === '-' ? !raw.includes('<<') : (readFile?.(file) ?? null) === null,
    );
    if (shellQuery || hiddenInput) {
      return `${WHAT_REVIEW} (the query cannot be read, so it cannot be checked)`;
    }
    const request = `${joined}${body}`;
    if (/\bapproveDeployments\b/.test(request)) return WHAT_DEPLOYMENT;
    if (unreadable && /\bapproveDeployments\b/.test(raw)) return WHAT_DEPLOYMENT;
    const mutates = REVIEW_MUTATION.test(request) || (unreadable && REVIEW_MUTATION.test(raw));
    if (mutates) {
      if (APPROVE_EVENT.test(all)) return WHAT_REVIEW;
      // An event passed as a variable or read from somewhere unreadable must be visible.
      const hidden = unreadable || /\bevent\s*:\s*\$/.test(request);
      if (hidden && !OTHER_EVENT.test(all)) return WHAT_REVIEW;
    }
    // A query that cannot be read at all cannot be shown harmless.
    if (unreadable && /\bquery=@/.test(joined) && !/\bmutation\b|\bquery\s*[({]/.test(raw)) {
      return `${WHAT_REVIEW} (the query file cannot be read, so it cannot be checked)`;
    }
    return null;
  }

  if (!writes) return null;
  const value = (key) =>
    fields.filter((f) => f.text.startsWith(`${key}=`)).map((f) => f.text.slice(key.length + 1));
  if (value('event').some((v) => v.toUpperCase() === 'APPROVE')) return WHAT_REVIEW;
  if (value('state').includes('approved') && /environment_ids|deployment/.test(joined)) {
    return WHAT_DEPLOYMENT;
  }
  if (REVIEWS_ENDPOINT.test(joined)) {
    const events = value('event');
    // A shell expansion or a file hides the event.
    if (events.some((v) => /[$`]|^@/.test(v)) && !OTHER_EVENT.test(all)) return WHAT_REVIEW;
    if (inputs.length > 0 && (APPROVE_EVENT.test(all) || !OTHER_EVENT.test(all))) {
      return WHAT_REVIEW;
    }
  }
  if (DEPLOYMENT_ENDPOINT.test(joined)) {
    // Only a visible rejection passes.
    if (APPROVED_STATE.test(`${joined}${body}`) || !REJECTED_STATE.test(all)) {
      return WHAT_DEPLOYMENT;
    }
  }
  return null;
}

const CURL_DATA = new Set([
  '--data',
  '--data-ascii',
  '--data-binary',
  '--data-urlencode',
  '--data-raw',
  '--json',
  '--form',
  '--form-string',
  '--post-data',
  '--body-data',
]);
const CURL_FILE = new Set(['--upload-file', '--post-file', '--body-file', '--config']);
const CURL_METHOD = new Set(['--request', '--method']);
const CURL_LITERAL = new Set(['--data-raw', '--form-string', '--post-data', '--body-data']);
const SHORT_FLAGS = { d: '--data', F: '--form', T: '--upload-file', K: '--config', X: '--request' };
/** curl short options that take a value we do not read. */
const SHORT_WITH_VALUE = 'HouAebcxmrwCEDyYzPQth';

/** The request body of a curl or wget argv: the parts, and whether it writes at all. */
function curlRequest(args) {
  const parts = [];
  let method = null;
  let asGet = false;
  const take = (flag, value) => {
    if (CURL_METHOD.has(flag)) method = value.toUpperCase();
    else if (CURL_FILE.has(flag)) parts.push({ file: value });
    else {
      const at = CURL_LITERAL.has(flag) ? null : /^(?:[^=@{["']*=?)@(.+)$/s.exec(value);
      parts.push(at ? { file: at[1] } : { text: value });
    }
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--get' || a === '-G') asGet = true;
    else if (a.startsWith('--')) {
      const [, flag, value] = /^([^=]+)(?:=(.*))?$/s.exec(a);
      if (CURL_DATA.has(flag) || CURL_FILE.has(flag) || CURL_METHOD.has(flag)) {
        take(flag, value ?? args[++i] ?? '');
      }
    } else if (/^-[^-]/.test(a)) {
      for (let k = 1; k < a.length; k++) {
        const flag = SHORT_FLAGS[a[k]];
        const last = k === a.length - 1;
        if (flag) {
          take(flag, last ? (args[++i] ?? '') : a.slice(k + 1));
          break;
        }
        if (SHORT_WITH_VALUE.includes(a[k])) {
          if (last) i++;
          break;
        }
      }
    }
  }
  return { parts, writes: method ? method !== 'GET' : parts.length > 0 && !asGet };
}

/** The same for HTTPie and xh, whose body is made of bare `key=value` and `@file` words. */
function httpieRequest(args) {
  const parts = [];
  let writes = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const item = /^[\w-]+:?=(?!=)(.*)$/s.exec(a);
    if (/^(?:POST|PUT|PATCH)$/i.test(a)) writes = true;
    else if (a === '<') parts.push({ file: args[++i] ?? '-' });
    else if (a.startsWith('<') || a.startsWith('@')) parts.push({ file: a.slice(1) });
    else if (item) parts.push(item[1].startsWith('@') ? { file: item[1].slice(1) } : { text: a });
  }
  return { parts, writes: writes || parts.length > 0 };
}

/** A write through a plain HTTP client passes only when its body is visibly harmless. */
function evaluateHttp(cmd, args, raw, readFile) {
  const joined = args.join(' ');
  const reviews = REVIEWS_ENDPOINT.test(joined);
  const deployment = DEPLOYMENT_ENDPOINT.test(joined);
  if (!reviews && !deployment && !/\/graphql\b/.test(joined)) return null;
  const { parts, writes } =
    cmd === 'curl' || cmd === 'wget' ? curlRequest(args) : httpieRequest(args);
  if (!writes) return null;

  let unreadable = false;
  const texts = parts.map((part) => {
    if (part.file === undefined) return part.text;
    const stdin = part.file === '-' || part.file === '.';
    let text = null;
    if (!stdin) text = readFile?.(part.file) ?? null;
    else if (raw.includes('<<')) text = raw;
    if (text === null) unreadable = true;
    return text ?? '';
  });
  const body = texts.join('\n');
  const all = `${raw}\n${body}`;

  if (reviews) {
    return OTHER_EVENT_FIELD.test(body) && !APPROVE_FIELD.test(all) ? null : WHAT_REVIEW;
  }
  if (deployment) {
    return REJECTED_FIELD.test(body) && !APPROVED_FIELD.test(all) ? null : WHAT_DEPLOYMENT;
  }
  if (/\bapproveDeployments\b/.test(all)) return WHAT_DEPLOYMENT;
  if (REVIEW_MUTATION.test(all)) {
    if (/\bAPPROVE\b/.test(all)) return WHAT_REVIEW;
    if (/\bevent\s*:\s*\$/.test(all) && !OTHER_EVENT.test(body)) return WHAT_REVIEW;
  }
  const hidden = texts.some((text) => {
    try {
      const { query } = JSON.parse(text);
      if (typeof query === 'string') return hiddenQuery(query);
    } catch {
      /* not a JSON body */
    }
    return /[$`]/.test(text);
  });
  return unreadable || hidden || parts.length === 0
    ? `${WHAT_REVIEW} (the query cannot be read, so it cannot be checked)`
    : null;
}

function evaluateWords(words, raw, readFile, depth) {
  let i = commandWordIndex(words);
  while (SHELL_KEYWORDS.has(words[i])) i++;
  let cmd = words[i] ? basename(words[i]) : '';
  if (WRAPPERS.has(cmd)) {
    const j = words.findIndex((w, k) => k > i && WRAPPED.has(basename(w)));
    if (j === -1) return null;
    i = j;
    cmd = basename(words[i]);
  }
  const args = words.slice(i + 1);

  if (cmd === 'eval') return evaluateText(args.join(' '), readFile, depth + 1);
  if (SHELLS.has(cmd)) {
    const c = args.findIndex((a) => /^-[a-z]*c$/.test(a));
    return c === -1 || !args[c + 1] ? null : evaluateText(args[c + 1], readFile, depth + 1);
  }
  if (cmd === 'gh') {
    const api = args.indexOf('api');
    const pr = args.indexOf('pr');
    if (pr !== -1 && (api === -1 || pr < api)) {
      const review = args.indexOf('review', pr + 1);
      return review !== -1 && reviewApproves(args.slice(review + 1)) ? WHAT_REVIEW : null;
    }
    return api === -1 ? null : evaluateGhApi(args.slice(api + 1), raw, readFile);
  }
  return HTTP_CLIENTS.has(cmd) ? evaluateHttp(cmd, args, raw, readFile) : null;
}

function evaluateText(command, readFile, depth) {
  if (depth > MAX_DEPTH) return null;
  const substitutions = [];
  const commands = splitSimpleCommands(command, substitutions);
  // Unbalanced quotes cannot be split: refuse the plain form, allow the rest.
  if (!commands) {
    return /\bgh\s+pr\s+review\b[^\n]*\s(?:--approve|-a)\b/.test(command) ? WHAT_REVIEW : null;
  }
  for (const words of commands) {
    const what = evaluateWords(words, command, readFile, depth);
    if (what) return what;
  }
  for (const inner of substitutions) {
    const what = evaluateText(inner, readFile, depth + 1);
    if (what) return what;
  }
  return null;
}

function deny(what) {
  return {
    decision: 'deny',
    reason: `${what} (AISDLC-1758: the approval is a person's act; a comment or a request for changes is allowed).`,
  };
}

function evaluateApprovalCommand(command, opts = {}) {
  if (typeof command !== 'string' || !command) return { decision: 'none' };
  const what = evaluateText(command, opts.readFile, 0);
  return what ? deny(what) : { decision: 'none' };
}

/** MCP review tools (for example the GitHub server's) take the event as a tool argument. */
function evaluateApprovalTool(toolName, toolInput) {
  if (typeof toolName !== 'string' || !/^mcp__.*review/i.test(toolName)) {
    return { decision: 'none' };
  }
  const event = String(toolInput?.event ?? '').toUpperCase();
  return event === 'APPROVE' ? deny(WHAT_REVIEW) : { decision: 'none' };
}

module.exports = { evaluateApprovalCommand, evaluateApprovalTool };
