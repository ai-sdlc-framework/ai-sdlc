// Generated from ai-sdlc-plugin/hooks/lib/approval-fence.js by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
/**
 * AISDLC-1758 forged-approval fence: an agent session never gives the approval a person gives.
 *
 * A fork PR lands once an account on `mergeAuthors` approves it, and agent sessions use that
 * person's GitHub login. The rule fails closed: a command that touches the approval surface, or
 * writes to a GitHub endpoint or query that cannot be read, passes only in a plainly readable
 * form (a read, a comment, a request for changes, a rejected deployment).
 *
 * Covers sessions with this plugin loaded, and only what the command shows.
 *
 * Known limit: a `gh` alias that already exists is not expanded, so `gh ok 1` passes when `ok` was
 * set to an approval earlier. Only setting or importing one is checked.
 *
 * evaluateApprovalCommand(command, { readFile }) returns { decision: 'none' | 'deny', reason? }.
 * evaluateApprovalTool(toolName, toolInput) does the same for an MCP review tool.
 */

'use strict';

const { posix } = require('path');

const HTTP_CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh']);
/** These run text the command only carries, so nothing that names the surface can be read. */
const INTERPRETERS = new Set(
  ['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'eval', 'source', 'xargs', 'tmux'], //
);

const SURFACE =
  /\bpr\s+(?:-\S+(?:\s+|=)\S+\s+)*review\b|(?:pulls\b[\s\S]*|\$\{?\w+\}?)\/reviews\b|pending_deployments|deployment_protection_rule|\b(?:addPullRequestReview|submitPullRequestReview|approveDeployments)\b/;
const REVIEWS_PATH = /\/reviews(?:\/[^/]+\/events)?$/;
const DEPLOYMENT_PATH = /\/(?:pending_deployments|deployment_protection_rule)$/;
const GRAPHQL_PATH = /\/graphql$/;
const REVIEW_MUTATION = /\b(?:addPullRequestReview|submitPullRequestReview)\b/;
/** A shell value is readable in the owner or repository part, or right after one of these. */
const NUMBERED =
  /^(?:pulls|issues|comments|runs|jobs|releases|statuses|commits|labels|assets|branches|workflows|check-runs)$/;

/** `key: value`, `key=value` or `key:=value`, quoted or not. */
const field = (key, value) =>
  new RegExp(`\\b${key}["'\\\\]*\\s*(?::=|[:=])\\s*["'\\\\]*(?:${value})\\b`, 'i');
const APPROVE_FIELD = field('event', 'APPROVE');
const OTHER_EVENT_FIELD = field('event', 'COMMENT|REQUEST_CHANGES');
const APPROVED_FIELD = field('state', 'approved');
const REJECTED_FIELD = field('state', 'rejected');

const WHAT_REVIEW = 'an agent session may not submit an approving pull request review';
const WHAT_DEPLOYMENT = 'an agent session may not approve a pending deployment';
const WHAT_ALIAS = `${WHAT_REVIEW} (a gh alias hides what runs)`;
const WHAT_UNREADABLE = `${WHAT_REVIEW} (the endpoint or query cannot be read, so it cannot be checked)`;

/** Names of the command's own stdin. Any other device or process file cannot be read. */
const STDIN_FILE = /^(?:-|\.|\/dev\/stdin|\/dev\/fd\/0|\/proc\/(?:self|thread-self)\/fd\/0)$/;
const DEVICE_FILE = /^\/(?:dev|proc)(?:\/|$)/;
/** The shell rewrites such a name, so the file read here may not be the file sent. */
const EXPANDED_NAME = /[$`*?[{]|^~/;
/** HTTP client flags that write a file, which may be the body sent afterwards. */
const HTTP_WRITES =
  /^(?:-[a-zA-Z]*[oODc]|--(?:output|remote-name|dump-header|cookie-jar|trace|stderr|next|download|etag-save|libcurl|session))/;

const basename = (w) => w.slice(w.lastIndexOf('/') + 1);

/** Index of the `)` that closes the substitution opened just before `i`. */
function closingParen(text, i) {
  let depth = 1;
  for (let quote = null; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && quote !== "'") i++;
    else if (quote) quote = c === quote ? null : quote;
    else if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return -1;
}

/** Does the unquoted `text[i]` end a command? `&>`, `>&`, `<&` and `>|` are redirects. */
function separates(text, i) {
  const c = text[i];
  const before = text[i - 1] ?? '';
  if (c === '&') return !/[<>]/.test(before) && text[i + 1] !== '>';
  if (c === '|') return before !== '>';
  return /[;\n()]/.test(c);
}

/**
 * The word lists of every command in `text`, substitutions included (each reads as `$_` in the
 * outer word). Braces never separate. Returns null when a quote or substitution stays open.
 */
function segments(text, out = []) {
  let words = [];
  let word = null;
  let dq = false;
  const add = (s) => (word = (word ?? '') + s);
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') add(text[++i] ?? '');
    else if (c === "'" && !dq) {
      const end = text.indexOf("'", i + 1);
      if (end === -1) return null;
      add(text.slice(i + 1, end));
      i = end;
    } else if (c === '"') {
      dq = !dq;
      add('');
    } else if (c === '`' || text.startsWith('$(', i)) {
      const start = i + (c === '`' ? 1 : 2);
      const end = c === '`' ? text.indexOf('`', start) : closingParen(text, start);
      if (end === -1 || !segments(text.slice(start, end), out)) return null;
      add('$_');
      i = end;
    } else if (dq) add(c);
    else if (c === '#' && word === null) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (/[ \t\r]/.test(c)) endWord();
    else if (separates(text, i)) endSegment();
    else add(c);
  }
  endSegment();
  return dq ? null : out;
}

/** A heredoc at `lastIndex`: opener, the rest of its line, the body and the closing word. */
const HEREDOC =
  /(?<!<)<<-?[ \t]*(\\?)(['"]?)([A-Za-z_]\w*)\2([^\n]*)\n((?:[\s\S]*?\n)??)[ \t]*\3(?!\w)/y;

/**
 * Takes heredoc bodies out of the command: they are data unless an unquoted one substitutes. A
 * `<<WORD` in quotes or in a comment opens nothing; one in a substitution does, quoted or not.
 */
function splitHeredocs(command) {
  const bodies = [];
  const substituting = [];
  let code = command.replace(/\\\n/g, ' ');
  // One frame for the command and one for each open substitution.
  const frames = [{ close: null, dq: false, depth: 0 }];
  let wordStart = true;
  for (let i = 0; i < code.length; i++) {
    const frame = frames.at(-1);
    const c = code[i];
    const startsWord = wordStart;
    wordStart = false;
    if (c === '\\') i++;
    else if (c === '`' && frame.close === '`') frames.pop();
    else if (c === '`' || code.startsWith('$(', i)) {
      frames.push({ close: c === '`' ? '`' : ')', dq: false, depth: 0 });
      if (c === '$') i++;
      wordStart = true;
    } else if (c === '"') frame.dq = !frame.dq;
    else if (frame.dq) continue;
    else if (c === "'") {
      const end = code.indexOf("'", i + 1);
      i = end === -1 ? code.length : end;
    } else if (c === '#' && startsWord) {
      while (i + 1 < code.length && code[i + 1] !== '\n') i++;
    } else if (c === '<') {
      HEREDOC.lastIndex = i;
      const match = HEREDOC.exec(code);
      if (!match) continue;
      const [all, escaped, quote, , rest, body] = match;
      bodies.push(body);
      if (!escaped && !quote) substituting.push(body);
      // The rest of the opener line is code: it is read next, and may open another heredoc.
      code = `${code.slice(0, i)} ${rest}\n${code.slice(i + all.length)}`;
    } else {
      if (c === '(') frame.depth++;
      else if (c === ')' && frame.depth) frame.depth--;
      else if (c === ')' && frame.close === ')') frames.pop();
      wordStart = /[\s;&|()]/.test(c);
    }
  }
  return { code, bodies, substituting };
}

/** Does the shell write part of this GraphQL document? A read operation cannot approve. */
function hiddenQuery(query) {
  if (/^\s*(?:query\b|\{(?!\s*(?:"|\$|$)))/.test(query)) return false;
  const code = query.replace(/"(?:\\.|[^"\\])*"/g, '""');
  if (/`|\$(?![A-Za-z_])/.test(code)) return true;
  return [...code.matchAll(/\$([A-Za-z_]\w*)/g)].some(
    ([, name]) => !new RegExp(`\\$${name}\\s*:`).test(code),
  );
}

/** The query of a JSON request body, or the text itself when it is a bare document. */
function queryOf(text) {
  if (!/^\s*\{\s*(?:"|$)/.test(text)) return text;
  try {
    const { query } = JSON.parse(text);
    return typeof query === 'string' ? query : '';
  } catch {
    return '$unparsed';
  }
}

/** `documents` are the texts a GraphQL request sends; null is one that cannot be read. */
function checkGraphql(documents) {
  // An empty document is one that was not read.
  const unread = (d) => d === null || !queryOf(d).trim() || hiddenQuery(queryOf(d));
  if (documents.some(unread)) return WHAT_UNREADABLE;
  const text = documents.join('\n');
  if (/\bapproveDeployments\b/.test(text)) return WHAT_DEPLOYMENT;
  if (!REVIEW_MUTATION.test(text)) return null;
  return OTHER_EVENT_FIELD.test(text) && !/\bAPPROVE\b/i.test(text) ? null : WHAT_REVIEW;
}

/** The literal path of an endpoint, or null when the shell writes a part that decides it. */
function readPath(endpoint) {
  const path = endpoint
    .replace(/\$\{[^}]*\}|\$\w+|\{[^}]*\}/g, '*')
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = path.split('/');
  const readable = parts.every(
    (p, i) =>
      !p.includes('*') ||
      (parts[0] === 'repos' && (i === 1 || i === 2 || NUMBERED.test(parts[i - 1]))),
  );
  return readable ? `/${path}` : null;
}

/** `gh pr review` argv: only a literal comment or request for changes passes. */
function reviewAllowed(args) {
  let other = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^--(?:body|body-file|repo)$/.test(a)) i++;
    else if (/^--approve(?!=false)/.test(a)) return false;
    else if (a === '--comment' || a === '--request-changes') other = true;
    else if (/^-[^-]/.test(a)) {
      // -b, -F and -R take a value: the rest of the word, or the next word.
      const flags = a.slice(1).split(/[bFR=]/)[0];
      if (flags.includes('a')) return false;
      if (/[cr]/.test(flags)) other = true;
      if (/^-[^bFR=]*[bFR]$/.test(a)) i++;
    }
  }
  return other;
}

// gh lets the boolean -i lead a group that ends in a value flag: `-if x=y`, `-iXPOST`.
const API_FLAG = /^(-i*[XfF]|--method|--field|--raw-field|--input)(?:=?(.*))?$/s;
const API_SKIP = /^(?:-i*[Hqtp]|--(?:header|jq|template|cache|hostname|preview))$/;
/** The other short words gh is known to accept: booleans, or a skipped flag with its value. */
const API_SHORT = /^-(?:i+$|h$|i*[Hqtp])/;
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

function checkGhApi(args, { read }) {
  const fields = [];
  const inputs = [];
  let method = null;
  let endpoint = null;
  let unknown = false;
  for (let i = 0; i < args.length; i++) {
    const m = API_FLAG.exec(args[i]);
    if (m) {
      const value = m[2] || (args[++i] ?? '');
      const flag = m[1].startsWith('--') ? m[1] : `-${m[1].at(-1)}`;
      if (flag === '-X' || flag === '--method') method = value.toUpperCase();
      else if (flag === '--input') inputs.push(value);
      else fields.push({ typed: flag === '-F' || flag === '--field', text: value });
    } else if (API_SKIP.test(args[i])) i++;
    else if (!args[i].startsWith('-')) endpoint ??= args[i];
    else if (args[i][1] !== '-' && !API_SHORT.test(args[i])) unknown = true;
  }
  const path = readPath(endpoint ?? '');
  // A short-flag group that cannot be parsed may carry the method or a field.
  if (unknown) {
    const target = path ?? '';
    if (REVIEWS_PATH.test(target)) return WHAT_REVIEW;
    if (DEPLOYMENT_PATH.test(target)) return WHAT_DEPLOYMENT;
  }
  const values = (key) =>
    fields
      .filter((f) => f.text.startsWith(`${key}=`))
      .map((f) => ({ ...f, v: f.text.slice(key.length + 1) }));
  if (GRAPHQL_PATH.test(path ?? '')) {
    if (fields.some((f) => f.text.startsWith('$'))) return WHAT_UNREADABLE;
    const queries = values('query').map((f) =>
      f.typed && f.v.startsWith('@') ? read(f.v.slice(1)) : f.v,
    );
    const documents = [...queries, ...inputs.map(read)];
    return documents.length ? checkGraphql(documents) : WHAT_UNREADABLE;
  }
  if (!(method ? method !== 'GET' : fields.length || inputs.length)) return null;

  if (path === null) return WHAT_UNREADABLE;

  const review = REVIEWS_PATH.test(path);
  if (!review && !DEPLOYMENT_PATH.test(path)) return null;
  const [key, literal, good, bad, what] = review
    ? ['event', /^(?:COMMENT|REQUEST_CHANGES)$/, OTHER_EVENT_FIELD, APPROVE_FIELD, WHAT_REVIEW]
    : ['state', /^rejected$/, REJECTED_FIELD, APPROVED_FIELD, WHAT_DEPLOYMENT];
  // With --input the body decides; gh sends the fields as a query string.
  if (inputs.length) {
    const body = inputs.map(read).join('\n');
    return good.test(body) && !bad.test(body) ? null : what;
  }
  const given = values(key);
  return given.length && given.every((f) => literal.test(f.v)) ? null : what;
}

const DATA_FLAG =
  /^(-[a-zA-Z]*?[dFTK]|--(?:data[\w-]*|json|form[\w-]*|post-data|post-file|body-data|body-file|upload-file|config))(?:=?(.*))?$/s;
const METHOD_FLAG = /^(?:-[a-zA-Z]*X|--request|--method)(?:=?(.*))?$/s;
/** Flags whose value names a file that is sent, or holds more options. */
const FILE_FLAG = /[TK]$|file$|^--config$/;

/** A write through a plain HTTP client passes only when its body is visibly harmless. */
function checkHttp(client, args, { read: readBody, raw }) {
  const read = args.some((a) => HTTP_WRITES.test(a)) ? () => null : readBody;
  const httpie = client !== 'curl' && client !== 'wget';
  const data = [];
  let method = null;
  let asGet = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const flag = DATA_FLAG.exec(a);
    const verb = METHOD_FLAG.exec(a);
    if (a === '-G' || a === '--get') asGet = true;
    else if (verb) method = (verb[1] || args[++i] || '').toUpperCase();
    else if (flag) {
      const value = flag[2] || (args[++i] ?? '');
      const at = /^(?:[\w.-]*=?)@(.+)$/s.exec(value);
      data.push(FILE_FLAG.test(flag[1]) ? read(at?.[1] ?? value) : at ? read(at[1]) : value);
    } else if (httpie && /^(?:POST|PUT|PATCH|DELETE)$/i.test(a)) method = a.toUpperCase();
    else if (httpie && a === '<') data.push(read(args[++i] ?? '-'));
    else if (httpie && /^[<@]/.test(a)) data.push(read(a.slice(1)));
    else if (httpie && /^[\w-]+:?=(?!=)/.test(a)) {
      const file = /^[\w-]+:?=@(.+)$/s.exec(a);
      data.push(file ? read(file[1]) : a);
    }
  }
  if (!(method ? method !== 'GET' : data.length && !asGet)) return null;
  if (!SURFACE.test(raw) && !/github|GH_TOKEN|gh auth/i.test(raw)) return null;

  const urls = args.filter((a) => /^https?:\/\/|^api\.github\.com\//.test(a));
  const paths = urls.map(readPath);
  if (!paths.length || paths.includes(null)) return WHAT_UNREADABLE;
  const body = data.join('\n');
  const unreadable = data.includes(null);
  for (const path of paths) {
    if (REVIEWS_PATH.test(path)) {
      if (unreadable || !OTHER_EVENT_FIELD.test(body) || APPROVE_FIELD.test(`${raw}\n${body}`)) {
        return WHAT_REVIEW;
      }
    } else if (DEPLOYMENT_PATH.test(path)) {
      if (unreadable || !REJECTED_FIELD.test(body) || APPROVED_FIELD.test(`${raw}\n${body}`)) {
        return WHAT_DEPLOYMENT;
      }
    } else if (GRAPHQL_PATH.test(path)) {
      const what = data.length ? checkGraphql(data) : WHAT_UNREADABLE;
      if (what) return what;
    }
  }
  return null;
}

/** The verdict on `words[i]` read as the command that takes the words after it. */
function checkCommand(words, i, context) {
  const name = basename(words[i]);
  const args = words.slice(i + 1);
  if (HTTP_CLIENTS.has(name)) return checkHttp(name, args, context);
  // `$GH pr review` and `"$(which gh)" api` are gh too.
  if (name !== 'gh' && !(words[i].startsWith('$') && /^(?:pr|api)$/.test(args[0]))) return null;
  const plain = args.filter(
    (a, k) => !a.startsWith('-') && !/^(?:-R|--repo|--hostname)$/.test(args[k - 1]),
  );
  // The expansion may come from stdin or a pipe, so the whole command is searched.
  if (plain[0] === 'alias' && /^(?:set|import)$/.test(plain[1])) {
    return SURFACE.test(context.raw) ? WHAT_ALIAS : null;
  }
  if (plain[0] === 'api') return checkGhApi(args.slice(args.indexOf('api') + 1), context);
  if (plain[0] !== 'pr' || plain[1] !== 'review') return null;
  return reviewAllowed(args.slice(args.indexOf('review') + 1)) ? null : WHAT_REVIEW;
}

/**
 * Every word is tried: a path or an argument named like a client (`mise exec gh -- gh`) must not
 * end the scan. `NAME=value` is never the command.
 */
function checkSegment(words, { read, raw, lone }) {
  const first = words.findIndex((w) => !ASSIGNMENT.test(w));
  for (let i = 0; i < words.length; i++) {
    if (ASSIGNMENT.test(words[i])) continue;
    // A word ahead of the client (`env -C dir gh`) may change where it reads.
    const fromDisk = lone && i === first;
    const what = checkCommand(words, i, { raw, read: (file) => read(file, fromDisk) });
    if (what) return what;
  }
  return null;
}

function evaluateText(command, readFile) {
  const { code, bodies, substituting } = splitHeredocs(command);
  const all = segments(code);
  if (!all) return SURFACE.test(command) ? WHAT_UNREADABLE : null;
  // An unquoted heredoc runs its substitutions.
  for (const body of substituting) segments(`"${body.replace(/"/g, '\\"')}"`, all);

  if (
    SURFACE.test(command) &&
    all.some((words) => words.some((w) => INTERPRETERS.has(basename(w))))
  ) {
    return `${WHAT_REVIEW} (a shell, eval, xargs or tmux hides what runs)`;
  }
  const stdin = bodies.length ? bodies.join('\n') : null;
  // A file is read before the command runs, so it counts only when nothing else in the command
  // can change the directory or the file first: one segment and no output redirect (AISDLC-1965).
  const lone = all.length === 1 && !code.includes('>');
  // The hook's own stdin is not the command's: a device name is never opened here.
  const read = (file, fromDisk) => {
    const path = posix.normalize(file).replace(/^\/{2,}/, '/');
    if (STDIN_FILE.test(path)) return stdin;
    if (!fromDisk || DEVICE_FILE.test(path) || EXPANDED_NAME.test(file)) return null;
    return readFile?.(file) ?? null;
  };
  for (const words of all) {
    const what = checkSegment(words, { read, raw: command, lone });
    if (what) return what;
  }
  return null;
}

function deny(what) {
  return {
    decision: 'deny',
    reason:
      `${what} (AISDLC-1758: the approval is a person's act). Allowed: \`gh pr review <n> --comment\` ` +
      'or `--request-changes`, or a literal endpoint with event COMMENT or REQUEST_CHANGES ' +
      '(deployments: state rejected). Pass text that only mentions an approval in a file. A body ' +
      'file is read only when the call is the whole command (no other command, redirect or wrapper).',
  };
}

function evaluateApprovalCommand(command, opts = {}) {
  if (typeof command !== 'string' || !command) return { decision: 'none' };
  const what = evaluateText(command, opts.readFile);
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

// segments and splitHeredocs are the shared command reader (lib/pr-create-guard.js).
module.exports = { evaluateApprovalCommand, evaluateApprovalTool, segments, splitHeredocs };
