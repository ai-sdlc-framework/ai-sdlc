import { describe, expect, it } from 'vitest';
import { DEFAULT_PORT } from '@ai-sdlc/control-contract';
import { USAGE, parseArgs } from './args.js';
import { defaultConfigDir, defaultTokenFile } from './token.js';

describe('arguments', () => {
  it('reads the project, the port and the token file', () => {
    expect(parseArgs(['--project', '/p', '--port', '0', '--token-file', '/t'])).toEqual({
      project: '/p',
      registry: undefined,
      port: 0,
      tokenFile: '/t',
    });
    expect(parseArgs(['--project', '/p'])).toEqual({
      project: '/p',
      registry: undefined,
      port: DEFAULT_PORT,
      tokenFile: undefined,
    });
  });

  it('answers with the usage when the project or the port is unusable', () => {
    expect(parseArgs([])).toEqual({ error: USAGE });
    expect(parseArgs(['--project'])).toEqual({ error: USAGE });
    expect(parseArgs(['--registry', '/r', '--port', '0'])).toEqual({
      project: undefined,
      registry: '/r',
      port: 0,
      tokenFile: undefined,
    });
    expect(parseArgs(['--project', '/p', '--port', 'x'])).toEqual({ error: USAGE });
    expect(parseArgs(['--project', '/p', '--port', '70000'])).toEqual({ error: USAGE });
  });
});

describe('the configuration directory', () => {
  it('follows XDG_CONFIG_HOME when it is absolute and ~/.config otherwise', () => {
    expect(defaultConfigDir({ XDG_CONFIG_HOME: '/x' }, '/h')).toBe('/x/ai-sdlc');
    expect(defaultConfigDir({ XDG_CONFIG_HOME: 'relative' }, '/h')).toBe('/h/.config/ai-sdlc');
    expect(defaultConfigDir({}, '/h')).toBe('/h/.config/ai-sdlc');
    expect(defaultTokenFile('/c')).toBe('/c/control-service.token');
  });
});
