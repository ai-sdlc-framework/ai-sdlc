/**
 * AISDLC-1590: the unsigned desktop app release component and its bundle jobs.
 *
 * Run with: node --test .github/workflows/__tests__/release-desktop-app.test.mjs
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf-8');
const json = (p) => JSON.parse(read(p));
const workflowPath = join(ROOT, '.github', 'workflows', 'release.yml');
const workflow = JSON.parse(
  execFileSync(
    'python3',
    [
      '-c',
      'import sys, yaml, json; print(json.dumps(yaml.safe_load(open(sys.argv[1]))))',
      workflowPath,
    ],
    { encoding: 'utf-8' },
  ),
);
const raw = read('.github/workflows/release.yml');
const jobs = ['desktop-release', 'desktop-bundle', 'desktop-publish'];

describe('desktop-app release component', () => {
  const pkg = json('release-please-config.json').packages['desktop-app'];

  it('is a tagged component in config and manifest', () => {
    assert.equal(pkg.component, 'desktop-app');
    assert.equal(pkg['include-component-in-tag'], true);
    assert.equal(json('.release-please-manifest.json')['desktop-app'], '0.0.0');
  });

  it('its release is never marked Latest and the package stays private', () => {
    assert.equal(pkg['make-latest'], false);
    assert.equal(json('desktop-app/package.json').private, true);
  });

  it('release-please writes the version into tauri.conf.json', () => {
    assert.ok(
      pkg['extra-files'].some(
        (e) => e.path === 'src-tauri/tauri.conf.json' && e.jsonpath === '$.version',
      ),
    );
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
    assert.deepEqual(workflow.jobs['desktop-publish'].needs, ['desktop-release', 'desktop-bundle']);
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

describe('macOS ad-hoc signature, no notarization', () => {
  const conf = json('desktop-app/src-tauri/tauri.conf.json');

  it('signs with the ad-hoc identity', () => {
    assert.equal(conf.bundle.active, true);
    assert.equal(conf.bundle.macOS.signingIdentity, '-');
  });

  it('configures no notarization or provider', () => {
    assert.doesNotMatch(JSON.stringify(conf), /notar|providerShortName|APPLE_/i);
    assert.doesNotMatch(raw.split('desktop-release:')[1].split('publish-pypi:')[0], /notar/i);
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
      assert.match(text, /cli-hierarchy service install/);
      assert.match(text, /AISDLC-1574/);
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
