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

const SHELL_KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', 'eval']);
const WRAPPERS = new Set(['xargs', 'timeout', 'nohup', 'time', 'nice', 'sudo', 'exec']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const HTTP_CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh']);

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

function evaluateWords(words, raw, readFile, depth) {
  let i = commandWordIndex(words);
  while (SHELL_KEYWORDS.has(words[i])) i++;
  let cmd = words[i] ? basename(words[i]) : '';
  if (WRAPPERS.has(cmd)) {
    const j = words.findIndex((w, k) => k > i && ['gh', 'curl', 'wget'].includes(basename(w)));
    if (j === -1) return null;
    i = j;
    cmd = basename(words[i]);
  }
  const args = words.slice(i + 1);

  if (SHELLS.has(cmd) && depth < 3) {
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
  if (HTTP_CLIENTS.has(cmd)) {
    const joined = args.join(' ');
    if (REVIEWS_ENDPOINT.test(joined) && /\bAPPROVE\b/.test(raw)) return WHAT_REVIEW;
    if (DEPLOYMENT_ENDPOINT.test(joined) && APPROVED_STATE.test(raw)) return WHAT_DEPLOYMENT;
    if (/\/graphql\b/.test(joined)) {
      if (/\bapproveDeployments\b/.test(raw)) return WHAT_DEPLOYMENT;
      if (REVIEW_MUTATION.test(raw) && /\bAPPROVE\b/.test(raw)) return WHAT_REVIEW;
    }
  }
  return null;
}

function evaluateText(command, readFile, depth) {
  const commands = splitSimpleCommands(command);
  // Unbalanced quotes cannot be split: refuse the plain form, allow the rest.
  if (!commands) {
    return /\bgh\s+pr\s+review\b[^\n]*\s(?:--approve|-a)\b/.test(command) ? WHAT_REVIEW : null;
  }
  for (const words of commands) {
    const what = evaluateWords(words, command, readFile, depth);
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
