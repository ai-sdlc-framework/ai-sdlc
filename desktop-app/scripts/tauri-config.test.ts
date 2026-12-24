// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const tauri = (p: string) => fileURLToPath(new URL(`../src-tauri/${p}`, import.meta.url));
const read = (p: string) => readFileSync(tauri(p), 'utf8');
const json = (p: string) => JSON.parse(read(p)) as Record<string, any>;

describe('Tauri configuration (RFC-0066: one command, no other capability)', () => {
  it('the core defines and registers exactly one command, read_token', () => {
    const lib = read('src/lib.rs');
    expect(lib.match(/#\[tauri::command\]/g)).toHaveLength(1);
    expect(lib).toMatch(/generate_handler!\[read_token\]/);
    expect(read('build.rs')).toMatch(/\.commands\(&\["read_token"\]\)/);
  });

  it('the core runs no command and opens no file but the token file', () => {
    const lib = read('src/lib.rs').split('#[cfg(test)]')[0]!;
    // `exit` ends this process after a fatal record; it starts nothing.
    expect(lib).not.toMatch(/std::process(?!::exit\()|Command::new/);
    expect(lib.match(/File::open|fs::read|fs::write|OpenOptions/g)).toEqual(['File::open']);
    expect(lib).toContain('control-service.token');
  });

  it('the two capability files grant only what each window needs', () => {
    expect(readdirSync(tauri('capabilities')).sort()).toEqual(['main.json', 'terminal.json']);
    const main = json('capabilities/main.json');
    expect(main.windows).toEqual(['main']);
    expect(main.permissions).toEqual([
      'allow-read-token',
      'dialog:allow-open',
      'log:allow-log',
      'core:webview:allow-create-webview-window',
    ]);
    const terminal = json('capabilities/terminal.json');
    expect(terminal.windows).toEqual(['terminal']);
    expect(terminal.permissions).toEqual([
      'core:window:allow-set-always-on-top',
      'core:window:allow-close',
      'log:allow-log',
    ]);
    for (const cap of [main, terminal]) {
      expect(cap).not.toHaveProperty('remote');
      expect(cap).not.toHaveProperty('webviews');
      expect(JSON.stringify(cap.permissions)).not.toMatch(/shell|fs:|:default|http|opener/);
    }
  });

  it('tells the app window when the terminal window is gone (AISDLC-1652)', () => {
    const lib = read('src/lib.rs');
    expect(lib).toContain('.on_window_event');
    expect(lib).toContain('ai-sdlc-terminal-closed');
  });

  it('the app configuration names only those capabilities and loads no plugin or remote content', () => {
    const conf = json('tauri.conf.json');
    expect(conf.app.security.capabilities).toEqual(['main', 'terminal']);
    expect(conf).not.toHaveProperty('plugins');
    expect(conf.app.withGlobalTauri).toBe(false);
    expect(conf.app.security).not.toHaveProperty('assetProtocol');
    expect(conf.app.security).not.toHaveProperty('dangerousDisableAssetCspModification');
    expect(conf.app.windows.every((w: Record<string, unknown>) => !('url' in w))).toBe(true);
    expect(conf.build.frontendDist).toBe('../dist');
    const csp = String(conf.app.security.csp);
    const remote = csp.match(/\b(?:https?|wss?):\/\/[^\s;]+/g) ?? [];
    expect(
      remote.filter((u) => !/^(http:\/\/ipc\.localhost|ws:\/\/127\.0\.0\.1:\d+)$/.test(u)),
    ).toEqual([]);
    expect(csp).not.toMatch(/'unsafe-eval'|\*(?!:)/);
  });

  it('opens at 1920x1080, never narrower than 1200 px (AISDLC-1603)', () => {
    const [win] = json('tauri.conf.json').app.windows;
    expect(win.width).toBe(1920);
    expect(win.height).toBe(1080);
    expect(win.minWidth).toBe(1200);
  });

  it('the app menu carries the three zoom items with their keys, and the page owns the level', () => {
    const lib = read('src/lib.rs');
    for (const key of ['CmdOrCtrl+=', 'CmdOrCtrl+-', 'CmdOrCtrl+0']) expect(lib).toContain(key);
    expect(lib).toContain('.on_menu_event');
    expect(lib).toContain('ai-sdlc-zoom');
  });

  it('the bundle is ad-hoc signed on macOS and configures no notarization (AISDLC-1590)', () => {
    const { bundle } = json('tauri.conf.json');
    expect(bundle.active).toBe(true);
    expect(bundle.macOS.signingIdentity).toBe('-');
    expect(JSON.stringify(bundle)).not.toMatch(/notar|providerShortName/i);
  });

  it('the crate depends on tauri, the dialog plugin and the log plugin alone', () => {
    const cargo = read('Cargo.toml');
    expect(cargo).not.toMatch(/tauri-plugin-(?!dialog|log)/);
    const deps = cargo.split('[dependencies]')[1]!.match(/^[a-z0-9_-]+ *=/gm);
    expect(deps).toEqual(['tauri =', 'tauri-plugin-dialog =', 'tauri-plugin-log =', 'log =']);
    expect(read('src/lib.rs')).toContain('tauri_plugin_dialog::init()');
  });

  it('the log goes to the app log directory only, rotated and bounded (AISDLC-1673)', () => {
    const logging = read('src/logging.rs').split('#[cfg(test)]')[0]!;
    expect(logging.match(/TargetKind::\w+/g)).toEqual(['TargetKind::LogDir']);
    expect(logging).toContain('.clear_targets()');
    expect(logging).toContain('.max_file_size(MAX_FILE_BYTES)');
    expect(logging).toContain('.rotation_strategy(rotation())');
    expect(logging).toContain('RotationStrategy::KeepSome(KEPT_ROTATED_FILES)');
    expect(read('src/lib.rs')).toContain('.plugin(logging::plugin())');
  });
});
