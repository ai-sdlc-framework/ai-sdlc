import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Credential in a fixture definition; no output, log or command line may ever carry it. */
export const SECRET = 'sk-fixture-secret-0123';

const json = (file: string, doc: unknown): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(doc));
};

/**
 * A machine with two user servers (one holding a credential), one project server, the ai-sdlc
 * plugin with its server and a slack plugin with its server. `root` is the project.
 */
export function writeLoadoutMachine(root: string): {
  home: string;
  settingsFile: string;
  sections: (sessions: unknown) => void;
} {
  const home = path.join(root, 'home');
  const claude = path.join(home, '.claude');
  const aiSdlc = path.join(claude, 'plugins', 'cache', 'ai-sdlc');
  const slack = path.join(claude, 'plugins', 'cache', 'slack');
  mkdirSync(path.join(root, 'backlog'), { recursive: true });
  json(path.join(home, '.claude.json'), {
    mcpServers: {
      browser: { command: 'browser-mcp' },
      tracker: { type: 'http', url: 'https://t.example', headers: { Authorization: SECRET } },
    },
    projects: { [root]: { mcpServers: { old: { command: 'old' } }, disabledMcpServers: ['old'] } },
  });
  json(path.join(root, '.mcp.json'), { mcpServers: { backlog: { command: 'backlog' } } });
  json(path.join(claude, 'plugins', 'installed_plugins.json'), {
    version: 2,
    plugins: {
      'ai-sdlc@local': [{ scope: 'user', installPath: aiSdlc }],
      'slack@slack': [{ scope: 'user', installPath: slack }],
    },
  });
  json(path.join(aiSdlc, '.claude-plugin', 'plugin.json'), {
    mcpServers: {
      'ai-sdlc': { command: 'bash', args: ['${CLAUDE_PLUGIN_ROOT}/launch.sh'] },
    },
  });
  json(path.join(slack, '.mcp.json'), { mcpServers: { slack: { url: 'https://s.example' } } });
  const settingsFile = path.join(claude, 'settings.json');
  json(settingsFile, {
    crossSessionInbound: 'accept',
    enabledPlugins: { 'ai-sdlc@local': true, 'slack@slack': true },
  });
  return {
    home,
    settingsFile,
    sections: (sessions) =>
      json(path.join(root, '.ai-sdlc', 'dispatch', 'config.json'), {
        executors: { max: 2 },
        sessions,
      }),
  };
}
