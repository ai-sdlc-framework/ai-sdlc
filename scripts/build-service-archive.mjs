#!/usr/bin/env node
/**
 * Builds `ai-sdlc-service_<version>_<platform>.tar.gz` (AISDLC-1848), `.zip` for Windows
 * (AISDLC-1849): a pinned Node runtime, `control-service/` and `pipeline-cli/` with their production
 * dependencies, and the `ai-sdlc-service` launcher. Run on the platform it builds for, after
 * `pnpm --filter '@ai-sdlc/control-service...' build`.
 *
 * Usage: node scripts/build-service-archive.mjs --version 1.2.3 --platform linux-x64 --out dist-service
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The runtime every archive carries. CI builds with the same version, so native modules match. */
export const NODE_VERSION = '22.23.2';

/** Archive platform name to the name nodejs.org uses. */
export const PLATFORMS = {
  'macos-arm64': 'darwin-arm64',
  'macos-x64': 'darwin-x64',
  'linux-x64': 'linux-x64',
  'windows-x64': 'win32-x64',
};

export const archiveName = (version, platform) => `ai-sdlc-service_${version}_${platform}`;

const isWindows = (platform) => platform.startsWith('windows');

/** Windows' own tar (bsdtar) reads and writes zip; a GNU tar may come first on the path. */
const tarProgram = () =>
  process.platform === 'win32'
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';

/** Throws unless `data` has the SHA-256 that Node's `SHASUMS256.txt` publishes for `file`. */
export function verifyChecksum(data, sums, file) {
  const line = sums.split('\n').find((l) => l.split(/\s+/)[1] === file);
  if (!line) throw new Error(`SHASUMS256.txt does not list ${file}`);
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== line.split(/\s+/)[0]) throw new Error(`checksum mismatch for ${file}`);
}

export const LAUNCHER = `#!/bin/sh
# AI-SDLC control service. Passes install, remove and status to \`cli-hierarchy service\`.
set -eu
self=$0
while [ -L "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
root=$(cd "$(dirname "$self")" && pwd -P)
case "\${1:-}" in
  install | remove | status)
    exec "$root/node/bin/node" "$root/pipeline-cli/bin/cli-hierarchy.mjs" service "$1"
    ;;
  *)
    echo "usage: ai-sdlc-service install|remove|status" >&2
    exit 2
    ;;
esac
`;

/** The launcher of the Windows archive: runs from PowerShell and from `cmd`. */
export const WINDOWS_LAUNCHER = [
  '@echo off',
  'rem AI-SDLC control service. Passes install, remove and status to `cli-hierarchy service`.',
  'if "%~1"=="install" goto run',
  'if "%~1"=="remove" goto run',
  'if "%~1"=="status" goto run',
  'echo usage: ai-sdlc-service install^|remove^|status 1>&2',
  'exit /b 2',
  ':run',
  '"%~dp0node\\bin\\node.exe" "%~dp0pipeline-cli\\bin\\cli-hierarchy.mjs" service %1',
  'exit /b %errorlevel%',
  '',
].join('\r\n');

/** Every symlink under `root` that leads outside it: such a link breaks once the folder moves. */
export function escapingLinks(root) {
  const base = realpathSync(root);
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        let target;
        try {
          target = realpathSync(p);
        } catch {
          bad.push(p);
          continue;
        }
        if (target !== base && !target.startsWith(base + path.sep)) bad.push(p);
      } else if (e.isDirectory()) walk(p);
    }
  };
  walk(base);
  return bad;
}

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Puts the Node program and its licence into `dir/node`, checked against Node's published sums. */
async function addNode(dir, platform, work) {
  const windows = isWindows(platform);
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const stem = `node-v${NODE_VERSION}-${windows ? 'win-x64' : PLATFORMS[platform]}`;
  const file = `${stem}.${windows ? 'zip' : 'tar.gz'}`;
  const data = await download(`${base}/${file}`);
  verifyChecksum(data, (await download(`${base}/SHASUMS256.txt`)).toString(), file);
  writeFileSync(path.join(work, file), data);
  const program = windows ? 'node.exe' : 'node';
  const inside = windows ? `${stem}/${program}` : `${stem}/bin/${program}`;
  execFileSync(tarProgram(), ['-xf', file, inside, `${stem}/LICENSE`], { cwd: work });
  const target = path.join(dir, 'node', 'bin', program);
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(path.join(work, inside), target);
  chmodSync(target, 0o755);
  copyFileSync(path.join(work, stem, 'LICENSE'), path.join(dir, 'node', 'LICENSE'));
}

/** The installed `node-pty` folders of a deployed package. */
function ptyDirs(pkgDir) {
  // A hoisted install (Windows) has one plain folder; the default one keeps them in the store.
  const hoisted = path.join(pkgDir, 'node_modules', 'node-pty');
  const store = path.join(pkgDir, 'node_modules', '.pnpm');
  if (!existsSync(store)) return existsSync(hoisted) ? [hoisted] : [];
  const stored = readdirSync(store)
    .filter((n) => n.startsWith('node-pty@'))
    .map((n) => path.join(store, n, 'node_modules', 'node-pty'));
  return stored.length === 0 && existsSync(hoisted) ? [hoisted] : stored;
}

/** node-pty ships no Linux prebuild, and pnpm unpacks the macOS `spawn-helper` as 0644. */
function fixPty(repo, controlService) {
  const dirs = ptyDirs(controlService);
  if (dirs.length === 0) throw new Error('node-pty is not in the deployed control-service');
  for (const dir of dirs) {
    execFileSync(process.execPath, [
      path.join(repo, 'control-service', 'scripts', 'fix-pty-helper.mjs'),
      path.join(dir, 'prebuilds'),
    ]);
    if (process.platform === 'linux' && !existsSync(path.join(dir, 'build/Release/pty.node'))) {
      execFileSync('npx', ['--yes', 'node-gyp@11', 'rebuild'], { cwd: dir, stdio: 'inherit' });
    }
  }
}

export async function buildArchive({ repo, version, platform, out, commit }) {
  if (!PLATFORMS[platform]) throw new Error(`unknown platform ${platform}`);
  const host = `${process.platform}-${process.arch}`;
  if (host !== PLATFORMS[platform]) throw new Error(`build ${platform} on its own platform`);
  // Inside the repository: `pnpm deploy` fails to link bins into a folder reached through a symlink.
  const work = mkdtempSync(path.join(repo, '.service-build-'));
  try {
    const name = archiveName(version, platform);
    const dir = path.join(work, name);
    mkdirSync(dir);
    await addNode(dir, platform, work);
    for (const pkg of ['control-service', 'pipeline-cli']) {
      const target = path.join(dir, pkg);
      // pnpm's links are junctions on Windows, which hold absolute paths and do not survive a zip
      // or a copy: a hoisted install has plain folders.
      const windows = isWindows(platform);
      execFileSync(
        'pnpm',
        [
          '--filter',
          `@ai-sdlc/${pkg}`,
          'deploy',
          '--legacy',
          '--prod',
          ...(windows ? ['--config.node-linker=hoisted'] : []),
          windows ? `"${target}"` : target,
        ],
        // pnpm is a .cmd file on Windows.
        { cwd: repo, stdio: 'inherit', shell: windows },
      );
    }
    const controlService = path.join(dir, 'control-service');
    const manifest = path.join(controlService, 'package.json');
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    // `service status` shows this version. The build record would make the service report a commit
    // it cannot follow, so it does not ship.
    writeFileSync(manifest, `${JSON.stringify({ ...pkg, version }, null, 2)}\n`);
    rmSync(path.join(controlService, 'dist', 'build-info.json'), { force: true });
    fixPty(repo, controlService);
    writeFileSync(
      path.join(dir, 'service-release.json'),
      `${JSON.stringify({ version, platform, commit, node: NODE_VERSION })}\n`,
    );
    const windows = isWindows(platform);
    writeFileSync(
      path.join(dir, windows ? 'ai-sdlc-service.cmd' : 'ai-sdlc-service'),
      windows ? WINDOWS_LAUNCHER : LAUNCHER,
      { mode: 0o755 },
    );
    copyFileSync(path.join(repo, 'LICENSE'), path.join(dir, 'LICENSE'));
    // pnpm hoists a link from each deployed package back to its workspace source.
    const hoisted = `${path.sep}node_modules${path.sep}.pnpm${path.sep}node_modules${path.sep}`;
    for (const link of escapingLinks(dir)) if (link.includes(hoisted)) rmSync(link);
    const bad = escapingLinks(dir);
    if (bad.length > 0) throw new Error(`links leading out of the archive:\n${bad.join('\n')}`);
    mkdirSync(out, { recursive: true });
    const file = path.join(path.resolve(out), `${name}.${windows ? 'zip' : 'tar.gz'}`);
    execFileSync(tarProgram(), [windows ? '-acf' : '-czf', file, '-C', work, name], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    return file;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg = (n) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const version = arg('version');
  const platform = arg('platform');
  if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version) || !platform) {
    console.error(
      'usage: build-service-archive.mjs --version <x.y.z> --platform <name> [--out <dir>]',
    );
    process.exit(2);
  }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo }).toString().trim();
  const file = await buildArchive({
    repo,
    version,
    platform,
    out: arg('out') ?? 'dist-service',
    commit,
  });
  console.log(file);
}
