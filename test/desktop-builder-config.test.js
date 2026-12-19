// The desktop trial's installer settings (electron-builder.yml, docs/cross-platform-plan.md §6): the
// file exists and pins what the trial depends on. Read as text (no YAML library in the project):
// each check is one `key: value` line, top level or one level in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, 'electron-builder.yml');
const read = () => fs.readFileSync(CONFIG, 'utf8').replace(/\r\n/g, '\n');

// The value of `key` at the top level (section = null) or inside `section:` (two-space indent).
function valueOf(text, key, section = null) {
  const lines = text.split('\n');
  let inSection = section === null;
  for (const line of lines) {
    if (/^\S/.test(line)) inSection = section === null || line === `${section}:`;
    if (!inSection) continue;
    const indent = section === null ? '' : '  ';
    const m = new RegExp(`^${indent}${key}:\\s*(.*?)\\s*$`).exec(line);
    if (m && (section === null ? /^\S/.test(line) : true)) return m[1].replace(/^["']|["']$/g, '');
  }
  return undefined;
}
// The `- item` lines under `section:` (or under `section:` → `sub:`).
function listOf(text, section, sub = null) {
  const out = [];
  let inSection = false, inSub = sub === null;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) { inSection = line === `${section}:`; inSub = sub === null; continue; }
    if (!inSection) continue;
    if (sub !== null && /^ {2}\S/.test(line)) { inSub = line.trim() === `${sub}:`; continue; }
    const m = /^\s*-\s*(.*?)\s*$/.exec(line);
    if (m && inSub) out.push(m[1].replace(/^["']|["']$/g, ''));
  }
  return out;
}

test('desktop installer config: electron-builder.yml exists at the project root', () => {
  assert.ok(fs.existsSync(CONFIG), 'electron-builder.yml is missing');
});

test('desktop installer config: product name "Plannr Trial", version 0.1.0, app id com.plannr.app', () => {
  const t = read();
  assert.equal(valueOf(t, 'productName'), 'Plannr Trial');
  assert.equal(valueOf(t, 'version', 'extraMetadata'), '0.1.0');
  assert.equal(valueOf(t, 'appId'), 'com.plannr.app');
  assert.equal(valueOf(t, 'main', 'extraMetadata'), 'desktop/main.js');
});

test('desktop installer config: the installer goes to dist-desktop/, which git ignores', () => {
  assert.equal(valueOf(read(), 'output', 'directories'), 'dist-desktop');
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/);
  assert.ok(ignore.includes('/dist-desktop/'), '.gitignore must list /dist-desktop/');
});

test('desktop installer config: an unsigned per-user NSIS installer that keeps the data on uninstall', () => {
  const t = read();
  assert.deepEqual(listOf(t, 'win', 'target'), ['nsis']);
  assert.equal(valueOf(t, 'perMachine', 'nsis'), 'false');
  assert.equal(valueOf(t, 'oneClick', 'nsis'), 'false');
  assert.equal(valueOf(t, 'deleteAppDataOnUninstall', 'nsis'), 'false');
  assert.doesNotMatch(t, /certificate|cscLink|CSC_|signtoolOptions|azureSignOptions/i, 'the trial is unsigned');
});

test('desktop installer config: Electron is the version desktop/ installs, and no data or tests are packed', () => {
  const t = read();
  const desktopPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'desktop', 'package.json'), 'utf8'));
  assert.equal(valueOf(t, 'electronVersion'), desktopPkg.devDependencies.electron);
  assert.equal(valueOf(t, 'electronDist'), 'desktop/node_modules/electron/dist');
  const files = listOf(t, 'files');
  for (const never of ['!data/**', '!test/**', '!test-ui/**', '!android/**', '!docs/**', '!scripts/**']) {
    assert.ok(files.includes(never), `files must exclude ${never}`);
  }
});

test('desktop installer config: electron-builder is a dev dependency pinned to exactly 26.18.0', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies && pkg.devDependencies['electron-builder'], '26.18.0');
  assert.equal(pkg.dependencies && pkg.dependencies['electron-builder'], undefined, 'never a runtime dependency');
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(lock.packages[''].devDependencies['electron-builder'], '26.18.0');
  const entry = lock.packages['node_modules/electron-builder'];
  assert.ok(entry, 'package-lock.json has no electron-builder');
  assert.equal(entry.version, '26.18.0');
  assert.equal(entry.dev, true);
});

test('desktop/README.md: the confirmed install and uninstall steps for the trial installer', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'desktop', 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  const start = readme.indexOf('## Installing the trial on Windows');
  assert.ok(start >= 0, 'desktop/README.md has no "Installing the trial on Windows" section');
  const sec = readme.slice(start, readme.indexOf('\n## ', start + 1));
  for (const must of ['npx electron-builder --win', 'Windows protected your PC', '**More info**', '**Run anyway**',
    'Only for me', 'no administrator', '%APPDATA%\\plannr', 'plannr.db', 'Settings → Apps', 'Uninstall',
    'keeps the data folder', 'data/plannr.db']) {
    assert.ok(sec.includes(must), `the install section says: ${must}`);
  }
});
