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
    expect(lib).not.toMatch(/std::process|Command::new/);
    expect(lib.match(/File::open|fs::read|fs::write|OpenOptions/g)).toEqual(['File::open']);
    expect(lib).toContain('control-service.token');
  });

  it('the one capability file grants only allow-read-token and the dialog open permission to the main window', () => {
    expect(readdirSync(tauri('capabilities'))).toEqual(['main.json']);
    const cap = json('capabilities/main.json');
    expect(cap.permissions).toEqual(['allow-read-token', 'dialog:allow-open']);
    expect(cap.windows).toEqual(['main']);
    expect(cap).not.toHaveProperty('remote');
    expect(cap).not.toHaveProperty('webviews');
    expect(JSON.stringify(cap.permissions)).not.toMatch(/shell|fs:|core:|http|opener/);
  });

  it('the app configuration names only that capability and loads no plugin or remote content', () => {
    const conf = json('tauri.conf.json');
    expect(conf.app.security.capabilities).toEqual(['main']);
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

  it('the crate depends on tauri and the dialog plugin alone (AISDLC-1616)', () => {
    const cargo = read('Cargo.toml');
    expect(cargo).not.toMatch(/tauri-plugin-(?!dialog)/);
    const deps = cargo.split('[dependencies]')[1]!.match(/^[a-z0-9_-]+ *=/gm);
    expect(deps).toEqual(['tauri =', 'tauri-plugin-dialog =']);
    expect(read('src/lib.rs')).toContain('tauri_plugin_dialog::init()');
  });
});
