import { describe, expect, it } from 'vitest';

import { desktopNotice } from './desktop-notice.js';
import type { CommandRunner } from './types.js';

function record(platform: NodeJS.Platform, title?: string): string[][] {
  const calls: string[][] = [];
  const run: CommandRunner = (file, args) => {
    calls.push([file, ...args]);
    return { status: 0, stdout: '', stderr: '' };
  };
  desktopNotice(run, 'queue "stuck"', platform, title);
  return calls;
}

describe('desktopNotice', () => {
  it('uses osascript on macOS and quotes the message and title', () => {
    expect(record('darwin', 'title')).toEqual([
      ['osascript', '-e', 'display notification "queue \\"stuck\\"" with title "title"'],
    ]);
  });

  it('uses notify-send elsewhere with the default title', () => {
    expect(record('linux')).toEqual([['notify-send', 'ai-sdlc dispatch stall', 'queue "stuck"']]);
  });
});
