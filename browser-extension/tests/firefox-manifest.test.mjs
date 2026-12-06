import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(extRoot, '..');
const buildScript = path.join(repoRoot, 'scripts', 'build-extension.mjs');

function manifestFiles(manifest) {
  return [
    ...(manifest.background.scripts || [manifest.background.service_worker]),
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((entry) => [
      ...(entry.js || []),
      ...(entry.css || [])
    ])
  ];
}

test('Firefox manifest has Gecko background configuration and Chromium feature parity', () => {
  const chromium = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  const firefox = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.firefox.json'), 'utf8'));

  assert.equal(firefox.browser_specific_settings.gecko.id, 'vibe-translator@shivam-singh-thakur.github.io');
  assert.equal(firefox.browser_specific_settings.gecko.strict_min_version, '121.0');
  assert.deepEqual(firefox.background.scripts, [chromium.background.service_worker]);
  assert.equal(firefox.background.type, 'module');
  assert.equal('service_worker' in firefox.background, false);

  for (const key of [
    'name',
    'version',
    'description',
    'permissions',
    'host_permissions',
    'content_scripts',
    'action',
    'commands',
    'icons'
  ]) {
    assert.deepEqual(firefox[key], chromium[key], `Firefox manifest differs for ${key}`);
  }

  for (const relativePath of manifestFiles(firefox)) {
    assert.ok(fs.existsSync(path.join(extRoot, relativePath)), `Missing Firefox manifest file: ${relativePath}`);
  }
});

test('build script creates clean Chromium and Firefox packages', () => {
  execFileSync(process.execPath, [buildScript], { cwd: repoRoot, stdio: 'pipe' });
  const chromiumDir = path.join(repoRoot, 'dist', 'chromium');
  const firefoxDir = path.join(repoRoot, 'dist', 'firefox');
  const chromium = JSON.parse(fs.readFileSync(path.join(chromiumDir, 'manifest.json'), 'utf8'));
  const firefox = JSON.parse(fs.readFileSync(path.join(firefoxDir, 'manifest.json'), 'utf8'));

  assert.equal(chromium.background.service_worker, 'background/service-worker.js');
  assert.equal('browser_specific_settings' in chromium, false);
  assert.deepEqual(firefox.background.scripts, ['background/service-worker.js']);
  assert.equal(firefox.browser_specific_settings.gecko.id, 'vibe-translator@shivam-singh-thakur.github.io');

  for (const outputDir of [chromiumDir, firefoxDir]) {
    assert.equal(fs.existsSync(path.join(outputDir, 'tests')), false);
    assert.equal(fs.existsSync(path.join(outputDir, 'manifest.firefox.json')), false);
    for (const relativePath of manifestFiles(JSON.parse(
      fs.readFileSync(path.join(outputDir, 'manifest.json'), 'utf8')
    ))) {
      assert.ok(fs.existsSync(path.join(outputDir, relativePath)), `Missing built file: ${relativePath}`);
    }
  }
});
