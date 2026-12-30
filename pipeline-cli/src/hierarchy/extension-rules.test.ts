import { describe, expect, it } from 'vitest';

import {
  COPY_RULES,
  markCopies,
  projectCopyOfPlugin,
  type Copy,
  type CopyKind,
  type CopySource,
} from './extension-rules.js';

let n = 0;

function copy(kind: CopyKind, source: CopySource, over: Partial<Copy> = {}): Copy {
  n += 1;
  const plugin = source === 'plugin' ? { id: 'p@m', name: 'p', linkTested: true } : undefined;
  return {
    kind,
    bare: 'dup',
    name: plugin ? 'p:dup' : 'dup',
    source,
    ...(plugin ? { plugin } : {}),
    real: `/file/${n}`,
    identity: `text ${n}`,
    mark: 'not known',
    ...over,
  };
}

const marksOf = (
  items: Copy[],
  listing?: string[],
  hidden: (c: Copy) => boolean = () => false,
): string[] => {
  markCopies(items, listing ? new Set(listing) : undefined, hidden);
  return items.map((i) => i.mark);
};

describe('extension marks (AISDLC-1909)', () => {
  it('gives each of the four marks', () => {
    const items = [
      copy('skill', 'project'),
      copy('skill', 'user'),
      copy('skill', 'user', { bare: 'off', name: 'off', mark: 'switched off' }),
      copy('plugin', 'user', { untested: true }),
    ];
    expect(marksOf(items)).toEqual(['replaced', 'in use', 'switched off', 'not known']);
  });

  it('follows the tested winner of each kind', () => {
    expect(marksOf([copy('command', 'project'), copy('command', 'user')])).toEqual([
      'replaced',
      'in use',
    ]);
    expect(marksOf([copy('agent', 'project'), copy('agent', 'user')])).toEqual([
      'in use',
      'replaced',
    ]);
    expect(marksOf([copy('rule', 'project'), copy('rule', 'user')])).toEqual(['in use', 'in use']);
    expect(marksOf([copy('skill', 'project'), copy('skill', 'plugin')])).toEqual([
      'in use',
      'in use',
    ]);
    const server = { identity: 'start' };
    expect(marksOf([copy('mcp', 'plugin', server), copy('mcp', 'user', server)])).toEqual([
      'replaced',
      'in use',
    ]);
  });

  it('is not known for a case without a result', () => {
    const same = { identity: 'same' };
    const cases: Copy[][] = [
      [copy('skill', 'project', same), copy('skill', 'user', same)],
      [copy('agent', 'project', { real: '/one' }), copy('agent', 'user', { real: '/one' })],
      [copy('skill', 'user'), copy('skill', 'user')],
      [copy('hook', 'project', same), copy('hook', 'user', same)],
      [copy('mcp', 'project', same), copy('mcp', 'user', { ...same, detail: 'other env' })],
      [copy('mcp', 'project', same), copy('mcp', 'user', { ...same, bare: 'x', name: 'x' })],
      [copy('plugin', 'project'), copy('plugin', 'user')],
      [copy('agent', 'plugin'), copy('agent', 'plugin')],
    ];
    for (const items of cases) expect(marksOf(items)).toEqual(['not known', 'not known']);
  });

  it('leaves items of two plugins, and hooks with other commands, apart', () => {
    const other = { id: 'q@m', name: 'q', linkTested: false };
    expect(
      marksOf([copy('skill', 'plugin'), copy('skill', 'plugin', { plugin: other, name: 'q:dup' })]),
    ).toEqual(['in use', 'in use']);
    expect(marksOf([copy('hook', 'user'), copy('hook', 'user')])).toEqual(['in use', 'in use']);
  });

  it('knows a link into a plugin folder only for the folder that was tested', () => {
    const real = { real: '/plugin/skill' };
    const linked = (linkTested: boolean): Copy[] => [
      copy('skill', 'user', real),
      copy('skill', 'plugin', { ...real, plugin: { id: 'p@m', name: 'p', linkTested } }),
    ];
    expect(marksOf(linked(true))).toEqual(['in use', 'replaced']);
    expect(marksOf(linked(false))).toEqual(['not known', 'not known']);
  });

  it('does not let a copy that may not be loaded replace another', () => {
    expect(marksOf([copy('mcp', 'project', { untested: true }), copy('mcp', 'user')])).toEqual([
      'not known',
      'not known',
    ]);
  });

  it('lets a skill replace a command of its name, and a plugin command its skill', () => {
    expect(marksOf([copy('command', 'user'), copy('skill', 'project')])).toEqual([
      'replaced',
      'in use',
    ]);
    expect(marksOf([copy('command', 'plugin'), copy('skill', 'plugin')])).toEqual([
      'in use',
      'replaced',
    ]);
    const off = copy('skill', 'user', { mark: 'switched off' });
    expect(marksOf([copy('command', 'user'), off])).toEqual(['not known', 'switched off']);
  });

  it('turns a skill mark that disagrees with the listing into not known', () => {
    const pair = (): Copy[] => [copy('skill', 'project'), copy('skill', 'user')];
    expect(marksOf(pair(), ['dup'])).toEqual(['replaced', 'in use']);
    // The winner is missing, so the copy it replaced is in doubt too.
    expect(marksOf(pair(), ['other'])).toEqual(['not known', 'not known']);
    expect(marksOf(pair(), ['other'], () => true)).toEqual(['replaced', 'in use']);

    const real = { real: '/plugin/skill' };
    const linked = [copy('skill', 'user', real), copy('skill', 'plugin', real)];
    expect(marksOf(linked, ['dup', 'p:dup'])).toEqual(['not known', 'not known']);
    // Only skills are compared.
    expect(marksOf([copy('agent', 'user')], ['other'])).toEqual(['in use']);
  });

  it('says per kind what a project copy of a plugin item does', () => {
    expect(projectCopyOfPlugin()).toEqual({
      plugin: 'not known',
      agent: 'loads beside it',
      skill: 'loads beside it',
      command: 'loads beside it',
      hook: 'runs twice',
      rule: 'not known',
      mcp: 'replaces',
    });
    expect(Object.keys(COPY_RULES)).toHaveLength(7);
  });
});
