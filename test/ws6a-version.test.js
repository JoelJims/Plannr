// The first public versionName, 1.0.0 (the owner's decision of 2026-12-15), and how the release
// script keeps it: build.gradle already says "1.0.0", so the plain release command would make
// "1.0.1". `--keep-version-name` raises only versionCode and leaves the name as it is.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bumpVersions } = require('../release-android');

const ROOT = path.join(__dirname, '..');
const GRADLE = path.join(ROOT, 'android', 'app', 'build.gradle');
const sample = 'android {\n    defaultConfig {\n        versionCode 7\n        versionName "1.0.0"\n    }\n}\n';

test('bumpVersions with keepVersionName raises versionCode by one and leaves versionName as it is', () => {
  const r = bumpVersions(sample, { keepVersionName: true });
  assert.deepStrictEqual(r.from, { code: 7, name: '1.0.0' });
  assert.deepStrictEqual(r.to, { code: 8, name: '1.0.0' });
  assert.strictEqual(r.text, sample.replace('versionCode 7', 'versionCode 8'));
});

test('bumpVersions refuses keepVersionName together with a versionName', () => {
  assert.throws(() => bumpVersions(sample, { keepVersionName: true, versionName: '1.1.0' }), /either --keep-version-name or --version-name/);
});

test('the release dry run with --keep-version-name keeps the name and changes nothing', () => {
  const before = fs.readFileSync(GRADLE, 'utf8');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'release-android.js'), '--dry-run', '--keep-version-name'], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const name = /versionName[ \t]+"([^"]+)"/.exec(before)[1];
  assert.match(r.stdout, new RegExp(`versionName ${name.replace(/\./g, '\\.')} -> ${name.replace(/\./g, '\\.')}(\\s|$)`));
  assert.strictEqual(fs.readFileSync(GRADLE, 'utf8'), before);
});

test('build.gradle has the first public versionName, 1.0.0, and versionCode was not lowered', () => {
  const text = fs.readFileSync(GRADLE, 'utf8');
  assert.strictEqual(/^[ \t]*versionName[ \t]+"([^"]+)"/m.exec(text)[1], '1.0.0');
  assert.ok(Number(/^[ \t]*versionCode[ \t]+(\d+)/m.exec(text)[1]) >= 1);
});
