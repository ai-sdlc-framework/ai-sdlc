# Secrets in tool output

Tool output goes to the model provider and into the session transcript. A secret that gets there has to be replaced. Two plugin hooks act on this (AISDLC-1975).

## Output redaction (main control)

`hooks/redact-output.js` runs after every `Bash` and `Read` call. It applies the patterns of `reference/src/security/secret-redact.ts` and, when one matches, returns the result in the same shape through `updatedToolOutput`. Output with no match is left alone.

It differs from the redactor used for records:

- The high-entropy catch-all is off, so git shas, content hashes and public keys pass.
- `NAME=value`, `name: value` and flag forms are redacted only when the value looks literal, so source code stays readable. An unquoted `name: value` with a dot also needs a run of 16 or more letters and digits.
- An auth header value is redacted unless it starts with `$`, `<` or `{`.
- A `name: value` whose name ends in `SECRET` is redacted too (the redactor for records leaves a bare `secret` alone).

A file that does hold a secret is shown with `[REDACTED:...]` in its place. An `Edit` whose `old_string` covers that text will not match; edit around it.

## Key file guard (second layer)

The PreToolUse guard refuses a `Bash`, `Read` or content `Grep` call that would print `~/.ai-sdlc/*.pem`. Safe forms:

- `openssl pkey -in <file> -pubout` for the public key
- `ls -l ~/.ai-sdlc` to see which files exist
- passing the path to the command that signs with it

## What the transcript holds

Observed on **Claude Code 2.1.358**, with random marker values in an isolated session and a hook that replaces them:

| Case                             | Sent to the model | Original stored on disk                                                              |
| -------------------------------- | ----------------- | ------------------------------------------------------------------------------------ |
| Successful `Bash` call           | replacement       | not found in the transcript or elsewhere under `~/.claude`                           |
| `Read` call                      | replacement       | not found in the transcript or elsewhere under `~/.claude`                           |
| `Bash` output too large to show  | replacement       | **yes**, in the session's `tool-results/` file, though not in the transcript `.jsonl` |
| `Bash` command exiting non-zero  | **original**      | **yes**, in the transcript                                                           |

This is an observation of one version, not a documented guarantee. Observe again after an upgrade that changes hooks.

## What is not covered

- **Failed commands.** A non-zero exit fires `PostToolUseFailure`, which cannot replace the output. `cat <key>; false` still leaks.
- **Large outputs.** The original stays in `tool-results/` on the local disk.
- **A bare value.** `printenv NAME` or `echo "$NAME"` prints a value with no name next to it, so only values with a known token shape are caught.
- **Encoded or split output**, and secrets under names the redactor does not know.
- **Values that do not look literal.** A `name: value` or flag value shorter than 8 characters, without both a letter and a digit, or unquoted with other punctuation (`:`, `~`, `|`), and an unquoted dotted value with only short parts.
- **Secret names that go on after `SECRET`**, such as `SECRET_VALUE: x` or `secretKey: x`, in the colon form.
- **Key file guard forms.** A path built in a variable or a loop (`for f in ~/.ai-sdlc/*.pem; do cat "$f"; done`), `bash -c` or `eval` strings, interpreters and copies (`python`, `cp` then `cat`), prefix commands not in its list (`stdbuf`, `setsid`, `flock`), and option values of `nice` or `xargs` (`nice -n 5 cat`).
- **Other tools.** `Grep` and MCP tool output are not redacted.

A secret that reached a session is still to be replaced. When the redactor cannot be loaded or the hook fails, the session shows a warning that output was not checked.

In Codex the output redaction does not run; only the key file guard does.
