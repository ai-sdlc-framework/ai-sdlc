/**
 * AISDLC-1590: the unsigned desktop app release component and its bundle jobs.
 *
 * Run with: node --test .github/workflows/__tests__/release-desktop-app.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { NODE_VERSION } from '../../../scripts/build-service-archive.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf-8');
const json = (p) => JSON.parse(read(p));
const workflow = load(read('.github/workflows/release.yml'));
const raw = read('.github/workflows/release.yml');
const jobs = ['desktop-release', 'desktop-bundle', 'desktop-publish'];

describe('desktop-app release component', () => {
  const pkg = json('release-please-config.json').packages['desktop-app'];

  it('is a tagged component in config and manifest', () => {
    assert.equal(pkg.component, 'desktop-app');
    assert.equal(pkg['include-component-in-tag'], true);
    assert.match(
      json('.release-please-manifest.json')['desktop-app'],
      /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/,
    );
  });

  it('its release is never marked Latest and the package stays private', () => {
    assert.equal(pkg['make-latest'], false);
    assert.equal(json('desktop-app/package.json').private, true);
  });

  it('tauri.conf.json takes its version from package.json, not release-please', () => {
    assert.equal(json('desktop-app/src-tauri/tauri.conf.json').version, '../package.json');
    assert.equal(pkg['extra-files'], undefined);
  });
});

describe('desktop bundle jobs', () => {
  it('run only for this repository on push or workflow_dispatch', () => {
    const on = workflow.on ?? workflow[true];
    assert.equal(on.pull_request, undefined);
    assert.equal(on.pull_request_target, undefined);
    const gate = workflow.jobs['desktop-release'].if;
    assert.match(gate, /github\.repository == 'ai-sdlc-framework\/ai-sdlc'/);
    assert.match(gate, /github\.event_name == 'push'/);
    assert.match(gate, /github\.event_name == 'workflow_dispatch'/);
    assert.match(gate, /desktop-app--release_created/);
    assert.equal(workflow.jobs['desktop-bundle'].needs, 'desktop-release');
    assert.deepEqual(workflow.jobs['desktop-publish'].needs, [
      'desktop-release',
      'desktop-bundle',
      'service-archive',
    ]);
  });

  it('has a workflow_dispatch recovery input for an existing tag', () => {
    const input = (workflow.on ?? workflow[true]).workflow_dispatch.inputs.desktop_app_tag;
    assert.equal(input.type, 'string');
    assert.match(workflow.jobs['desktop-release'].if, /inputs\.desktop_app_tag != ''/);
  });

  it('builds macOS Apple Silicon, macOS Intel, Windows and Linux', () => {
    const m = workflow.jobs['desktop-bundle'].strategy.matrix.include;
    assert.deepEqual(m.map((x) => x.artifact).sort(), [
      'desktop-linux-x64',
      'desktop-macos-aarch64',
      'desktop-macos-x64',
      'desktop-windows-x64',
    ]);
    assert.match(m.find((x) => x.artifact === 'desktop-linux-x64').bundles, /appimage,deb/);
  });

  it('only the publish job holds contents: write; build jobs are read-only', () => {
    assert.equal(workflow.jobs['desktop-publish'].permissions.contents, 'write');
    for (const name of ['desktop-release', 'desktop-bundle']) {
      assert.deepEqual(workflow.jobs[name].permissions, { contents: 'read' });
    }
  });

  it('reads no signing secret and pins every action to a commit SHA', () => {
    for (const name of jobs) {
      const text = JSON.stringify(workflow.jobs[name]);
      assert.doesNotMatch(text, /secrets\./);
      assert.doesNotMatch(text, /APPLE_|SIGNING_KEY|CERTIFICATE|NOTARY|AI_SDLC_PAT/);
      for (const step of workflow.jobs[name].steps) {
        if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
      }
    }
  });

  it('attaches a SHA-256 checksum file and never marks the release Latest', () => {
    assert.match(raw, /sha256sum -- \* > SHA256SUMS\.txt/);
    assert.match(raw, /--latest=false/);
    assert.doesNotMatch(raw, /--latest(?!=false)/);
  });

  it('keeps untrusted values out of script bodies', () => {
    const tag = workflow.jobs['desktop-release'].steps[0].run;
    assert.doesNotMatch(tag, /\$\{\{\s*inputs\./);
    assert.match(tag, /\^desktop-app-v/);
  });
});

describe('control service archives (AISDLC-1848)', () => {
  const service = load(read('.github/workflows/service-archive.yml'));
  const platforms = ['linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64'];
  const app = ['a_aarch64.dmg', 'a_x64.dmg', 'a.exe', 'a.AppImage', 'a.deb'];
  const archives = platforms.map(
    (p) => `ai-sdlc-service_1.2.3_${p}.${p.startsWith('windows') ? 'zip' : 'tar.gz'}`,
  );
  const publish = workflow.jobs['desktop-publish'].steps.find((s) => /Checksum/.test(s.name));

  /** Runs the publish script over `files` with a `gh` that only records. */
  function runPublish(files) {
    const dir = mkdtempSync(join(tmpdir(), 'publish-'));
    mkdirSync(join(dir, 'bundles'));
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'desktop-app'));
    writeFileSync(join(dir, 'desktop-app', 'RELEASE_NOTES.md'), 'notes\n');
    for (const f of files) writeFileSync(join(dir, 'bundles', f), f);
    writeFileSync(join(dir, 'bin', 'gh'), '#!/bin/sh\necho "$@" >> gh.log\n', { mode: 0o755 });
    const r = spawnSync('bash', ['-c', publish.run], {
      cwd: dir,
      encoding: 'utf-8',
      env: {
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        TAG: 'desktop-app-v1.2.3',
        GITHUB_REPOSITORY: 'o/r',
      },
    });
    let sums = '';
    try {
      sums = readFileSync(join(dir, 'upload', 'SHA256SUMS.txt'), 'utf-8');
    } catch {
      /* the script stopped before it */
    }
    rmSync(dir, { recursive: true, force: true });
    return { status: r.status, sums };
  }

  it('attaches nine files and sums all of them', () => {
    const { status, sums } = runPublish([...app, ...archives]);
    assert.equal(status, 0);
    const listed = sums
      .trim()
      .split('\n')
      .map((l) => l.split(/\s+/)[1]);
    assert.deepEqual(listed.sort(), [...app, ...archives].sort());
  });

  it('fails when any one file is missing', () => {
    const all = [...app, ...archives];
    for (const missing of all) {
      assert.notEqual(runPublish(all.filter((f) => f !== missing)).status, 0, missing);
    }
  });

  it('fails when a platform is missing although the count is nine', () => {
    const other = [...app, ...archives.slice(0, 3), 'ai-sdlc-service_1.2.3_other.tar.gz'];
    assert.notEqual(runPublish(other).status, 0);
  });

  it('builds and verifies every platform, read-only, with pinned actions and no secret', () => {
    assert.deepEqual(service.permissions, { contents: 'read' });
    assert.doesNotMatch(JSON.stringify(service), /secrets\.|GH_TOKEN|gh release/);
    for (const job of [service.jobs.build, service.jobs.verify]) {
      assert.deepEqual(job.strategy.matrix.include.map((m) => m.platform).sort(), platforms);
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
      }
    }
    assert.ok(
      !service.jobs.verify.steps.some((s) => /checkout|setup-node|pnpm/.test(s.uses ?? '')),
    );
    const node = service.jobs.build.steps.find((s) => /setup-node/.test(s.uses ?? ''));
    assert.equal(node.with['node-version'], NODE_VERSION);
    const on = service.on ?? service[true];
    assert.equal(on.pull_request, undefined);
    assert.deepEqual(on.push['branches-ignore'], ['main']);
  });
});

describe('macOS ad-hoc signature, no notarization', () => {
  const conf = json('desktop-app/src-tauri/tauri.conf.json');

  it('signs with the ad-hoc identity', () => {
    assert.equal(conf.bundle.active, true);
    assert.equal(conf.bundle.macOS.signingIdentity, '-');
  });

  it('configures no notarization or provider', () => {
    assert.doesNotMatch(JSON.stringify(conf), /notar|providerShortName|APPLE_/i);
    for (const name of jobs) {
      assert.doesNotMatch(JSON.stringify(workflow.jobs[name]), /notar/i);
    }
  });
});

describe('install notes', () => {
  const notes = read('desktop-app/RELEASE_NOTES.md');
  const readme = read('desktop-app/README.md');

  it('cover each platform with a cited step and the service prerequisite', () => {
    for (const text of [notes, readme]) {
      assert.match(text, /Open Anyway/);
      assert.match(text, /xattr -dr com\.apple\.quarantine/);
      assert.match(text, /Run anyway/);
      assert.match(text, /chmod \+x/);
      assert.match(text, /ai-sdlc-service"? install/);
      assert.match(text, /curl -LO/);
    }
    assert.match(notes, /support\.apple\.com\/guide\/mac-help\/mh40616/);
    assert.match(notes, /learn\.microsoft\.com\/en-us\/windows\/apps/);
    assert.match(notes, /docs\.appimage\.org/);
  });

  it('the publish job appends the notes to the release body', () => {
    assert.match(raw, /desktop-app\/RELEASE_NOTES\.md/);
    assert.match(notes, /desktop-install-notes/);
  });
});
