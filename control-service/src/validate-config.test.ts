import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG_FILE_NAMES } from './config-files.js';
import { CONFIG_FILE_CHECKS, validateConfigText } from './validate-config.js';

const repo = new URL('../../', import.meta.url);
const current = (name: string): string => readFileSync(new URL(`.ai-sdlc/${name}`, repo), 'utf8');

/** One wrong type per file that has a check: [text to find, replacement, path of the error]. */
const WRONG: Record<string, [RegExp, string, string | undefined]> = {
  'agent-role.yaml': [/^ {2}role: .*$/m, '  role: 7', '/spec/role'],
  'autonomy-policy.yaml': [/- level: 0$/m, '- level: zero', '/spec/levels/0/level'],
  'capabilities.yaml': [/- dor\.stage-b/, '- 7', '/spec/required/0'],
  'dor-config.yaml': [/warnAfterDays: \d+/, 'warnAfterDays: soon', '/spec/staleness/warnAfterDays'],
  'judgment-config.yaml': [/timeoutMs: \d+/, 'timeoutMs: soon', '/spec/defaults/timeoutMs'],
  'model-routing.yaml': [/exploreShare: \d+/, 'exploreShare: none', '/spec/exploreShare'],
  'patch-coverage.yaml': [/^target: .*$/m, 'target: high', undefined],
  'pipeline.yaml': [/timeout: PT10M/, 'timeout: 10', '/spec/stages/1/timeout'],
  'quality-gate.yaml': [/threshold: 1/, 'threshold: [1]', '/spec/gates/0/rule'],
  'trusted-reviewers.yaml': [
    /^ {2}- identity: '[^']*'/m,
    '  - identity: 7',
    '/reviewers/0/identity',
  ],
};

const checked = CONFIG_FILE_NAMES.filter((n) =>
  ['schema', 'loader'].includes(CONFIG_FILE_CHECKS[n].type),
);
const unchecked = CONFIG_FILE_NAMES.filter((n) => !checked.includes(n));

describe('CONFIG_FILE_CHECKS', () => {
  it('has an entry for every listed name and no other', () => {
    expect(Object.keys(CONFIG_FILE_CHECKS).sort()).toEqual([...CONFIG_FILE_NAMES].sort());
  });

  it('names the files without a check', () => {
    expect(unchecked).toEqual([
      'config-version.yaml',
      'gates.yaml',
      'lifecycle-approvers.yaml',
      'pr-lifecycle.yaml',
      'review-config.yaml',
    ]);
    expect(Object.keys(WRONG).sort()).toEqual([...checked].sort());
  });
});

describe('validateConfigText', () => {
  it.each(checked)('accepts the current %s', (name) => {
    expect(validateConfigText(name, current(name))).toEqual({ status: 'valid' });
  });

  it.each(checked)('refuses a wrong type in %s', (name) => {
    const [find, replacement, path] = WRONG[name]!;
    const text = current(name).replace(find, replacement);
    expect(text).not.toBe(current(name));
    const result = validateConfigText(name, text);
    if (result.status !== 'invalid') throw new Error(`expected invalid, got ${result.status}`);
    if (path === undefined) return;
    // A `oneOf` failure is reported on the object holding the value, at that object's first line.
    const at = text.slice(0, text.indexOf(replacement)).split('\n').length;
    const error = result.errors.find((e) => e.path === path);
    expect(error).toBeDefined();
    expect(error!.line).toBeLessThanOrEqual(at);
    if (name !== 'quality-gate.yaml') expect(error!.line).toBe(at);
  });

  it.each(CONFIG_FILE_NAMES.filter((n) => n !== 'config-version.yaml'))(
    'refuses text that is not YAML in %s, with its line',
    (name) => {
      const result = validateConfigText(name, 'a: 1\nb: [unclosed\nc: 2\n');
      if (result.status !== 'invalid') throw new Error(`expected invalid, got ${result.status}`);
      expect(result.errors[0]!.line).toBeGreaterThanOrEqual(2);
    },
  );

  it.each(unchecked)('never reports %s as valid', (name) => {
    for (const text of [current(name), '', 'a: 1\n', 'not: [yaml']) {
      expect(validateConfigText(name, text).status).not.toBe('valid');
    }
  });

  it('marks the migration stamp read-only and the other unchecked files not-checkable', () => {
    for (const name of unchecked) {
      expect(validateConfigText(name, current(name)).status).toBe(
        name === 'config-version.yaml' ? 'read-only' : 'not-checkable',
      );
    }
  });

  it('does not check a name outside the list', () => {
    for (const name of ['secret-token', 'toString', '../pipeline.yaml']) {
      expect(validateConfigText(name, 'a: 1\n')).toEqual({ status: 'not-checkable' });
    }
  });

  it('refuses a custom tag, an alias bomb and an empty file', () => {
    const bomb = [
      'a: &a [x,x,x,x,x,x,x,x,x]',
      'b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]',
      'c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]',
    ].join('\n');
    for (const text of ['a: !!js/function "function () {}"\n', bomb, '']) {
      expect(validateConfigText('pipeline.yaml', text).status).toBe('invalid');
    }
  });

  it('applies the routing loader rules the schema cannot express', () => {
    const text = current('model-routing.yaml').replace(
      /^strength: .*$|^ {2}strength: .*$/m,
      '  strength: [haiku]',
    );
    expect(validateConfigText('model-routing.yaml', text)).toEqual({
      status: 'invalid',
      errors: [{ message: 'the routing table loader refuses it: model-not-in-strength' }],
    });
  });

  it('accepts a routing table without a Codex table and refuses a broken Codex table', () => {
    const text = current('model-routing.yaml');
    const claudeOnly = text.slice(0, text.indexOf('\ncodex:') + 1);
    expect(validateConfigText('model-routing.yaml', claudeOnly)).toEqual({ status: 'valid' });
    expect(
      validateConfigText(
        'model-routing.yaml',
        `${claudeOnly}codex:\n  strength: [a, b]\n  cells:\n    security-reviewer:\n      '*': { model: a }\n`,
      ),
    ).toEqual({
      status: 'invalid',
      errors: [{ message: 'the Codex table loader refuses it: security-reviewer-not-strongest' }],
    });
  });

  it('answers as the patch-coverage loader does', async () => {
    const script = new URL('scripts/check-pr-patch-coverage.mjs', repo).href;
    const { parsePatchCoverageConfig } = (await import(script)) as {
      parsePatchCoverageConfig: (text: string) => unknown;
    };
    for (const text of [
      'target: 90\ntolerance: 1\n',
      'target: 90.5 # note\ntolerance: 0\n',
      "target: '90'\ntolerance: 1\n",
      'target: 90\n',
      'target: -1\ntolerance: 1\n',
      'spec:\n  target: 90\n  tolerance: 1\n',
      '{ target: 90, tolerance: 1 }\n',
    ]) {
      let accepts = true;
      try {
        parsePatchCoverageConfig(text);
      } catch {
        accepts = false;
      }
      expect(validateConfigText('patch-coverage.yaml', text).status === 'valid').toBe(accepts);
    }
  });
});
