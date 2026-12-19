// Step 1.4 D2: the desktop app's data folder and database file on Windows, macOS and Linux
// (desktop-paths.js), checked for all three on any machine. Nothing here opens a database.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { userDataDir, desktopDbPath, APP_NAME, DB_FILE } = require('../desktop-paths.js');

const LIVE_DB = path.resolve(__dirname, '..', 'data', 'plannr.db');

test('the app name and file name', () => {
  assert.strictEqual(APP_NAME, 'plannr');
  assert.strictEqual(DB_FILE, 'plannr.db');
});

test('Windows: %APPDATA%\\plannr, or the home folder\'s AppData\\Roaming when APPDATA is missing', () => {
  const home = 'C:\\Users\\Asha';
  assert.strictEqual(userDataDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\Asha\\AppData\\Roaming' }, homedir: home }), 'C:\\Users\\Asha\\AppData\\Roaming\\plannr');
  assert.strictEqual(desktopDbPath({ platform: 'win32', env: { APPDATA: 'D:\\Profiles\\Asha\\Roaming' }, homedir: home }), 'D:\\Profiles\\Asha\\Roaming\\plannr\\plannr.db');
  for (const env of [{}, { APPDATA: '' }, { APPDATA: 'relative\\folder' }]) {
    assert.strictEqual(desktopDbPath({ platform: 'win32', env, homedir: home }), 'C:\\Users\\Asha\\AppData\\Roaming\\plannr\\plannr.db', JSON.stringify(env));
  }
});

test('macOS: ~/Library/Application Support/plannr', () => {
  assert.strictEqual(userDataDir({ platform: 'darwin', env: {}, homedir: '/Users/asha' }), '/Users/asha/Library/Application Support/plannr');
  assert.strictEqual(desktopDbPath({ platform: 'darwin', env: { XDG_CONFIG_HOME: '/tmp/x', APPDATA: 'C:\\x' }, homedir: '/Users/asha' }), '/Users/asha/Library/Application Support/plannr/plannr.db');
});

test('Linux: $XDG_CONFIG_HOME/plannr, or ~/.config/plannr when it is unset or not absolute', () => {
  assert.strictEqual(desktopDbPath({ platform: 'linux', env: { XDG_CONFIG_HOME: '/home/asha/cfg' }, homedir: '/home/asha' }), '/home/asha/cfg/plannr/plannr.db');
  for (const env of [{}, { XDG_CONFIG_HOME: '' }, { XDG_CONFIG_HOME: 'cfg' }]) {
    assert.strictEqual(userDataDir({ platform: 'linux', env, homedir: '/home/asha' }), '/home/asha/.config/plannr', JSON.stringify(env));
  }
});

test('another system, a missing home folder or an app name with a path in it is refused', () => {
  assert.throws(() => userDataDir({ platform: 'android', env: {}, homedir: '/x' }), /Windows, macOS and Linux, not on "android"/);
  assert.throws(() => userDataDir({ platform: 'linux', env: {}, homedir: '' }), /no home folder/);
  for (const appName of ['', '..', '.', 'a/b', 'a\\b', 7]) {
    assert.throws(() => userDataDir({ platform: 'linux', env: {}, homedir: '/x', appName }), /plain folder name/, String(appName));
  }
});

test('on this machine it is a folder of its own, never the dev server\'s data/plannr.db', () => {
  const p = desktopDbPath();
  assert.ok(path.isAbsolute(p));
  assert.strictEqual(path.basename(p), 'plannr.db');
  assert.strictEqual(path.basename(path.dirname(p)), 'plannr');
  assert.notStrictEqual(path.resolve(p).toLowerCase(), LIVE_DB.toLowerCase());
  assert.ok(!path.resolve(p).toLowerCase().startsWith(path.resolve(__dirname, '..').toLowerCase() + path.sep), 'outside the project folder');
});

// 2026-12-19: the installed trial keeps its data in %APPDATA%\plannr (confirmed by a per-user install
// on Windows 11). Electron names the folder after the packaged package.json's productName, else its
// name; electron-builder.yml's productName ("Plannr Trial") names the installer and the shortcut but
// is not written into the packaged package.json, so the folder is the package name, "plannr".
// Which name to use in the end is the owner's open decision (docs/cross-platform-plan.md §10).
test('APP_NAME is the folder the packaged app really uses: package.json\'s name, with no productName in the app\'s metadata', () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..');
  assert.strictEqual(APP_NAME, require(path.join(root, 'package.json')).name);
  const yml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n');
  const meta = /^extraMetadata:\n((?: {2}.*\n?)*)/m.exec(yml);
  assert.ok(meta, 'electron-builder.yml has an extraMetadata section');
  assert.doesNotMatch(meta[1], /^\s*(productName|name):/m, 'a name in extraMetadata would move the data folder');
});

test('the plans name the data folder the app uses, and the open name decision is written down', () => {
  const fs = require('node:fs');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'docs', f), 'utf8').replace(/\r\n/g, '\n');
  const plan = read('cross-platform-plan.md');
  const s44 = plan.slice(plan.indexOf('### 4.4 '), plan.indexOf('### 4.5 '));
  for (const line of ['Windows: `%APPDATA%\\plannr`', 'macOS: `~/Library/Application Support/plannr`', 'Linux: `~/.config/plannr`']) {
    assert.ok(s44.includes(line), `cross-platform-plan.md §4.4: ${line}`);
  }
  const s10 = plan.slice(plan.indexOf('## 10. '));
  assert.ok(plan.includes('## 10. '), 'cross-platform-plan.md §10 is missing');
  assert.match(s10, /Option 1: keep `plannr` everywhere/);
  assert.match(s10, /Option 2: `Plannr` everywhere/);
  assert.match(s10, /macOS/); assert.match(s10, /Linux/); assert.match(s10, /existing trial data/);
  // Decided by the owner on 2026-12-19: keep "plannr" everywhere. Nothing may still call the name open.
  assert.match(s10, /^## 10\. Decided: the desktop data folder's name/m);
  assert.match(s10, /\*\*Option 1: keep `plannr` everywhere\*\* \*\*Decided by the owner on 2026-12-19\.\*\*/);
  for (const [f, text] of [['cross-platform-plan.md', plan], ['step-1.4-storage-plan.md', read('step-1.4-storage-plan.md')]]) {
    assert.doesNotMatch(text, /name is an open decision|Which name to keep is open|Keeping it or moving to `Plannr` is open|NEEDS MY DECISION: the desktop data folder/, f);
  }
  for (const f of ['desktop-paths.js', 'desktop/README.md']) {
    const t = require('node:fs').readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.doesNotMatch(t, /open decision/, f);
  }
  const step = read('step-1.4-storage-plan.md');
  const s13 = step.slice(step.indexOf('### 1.3 '), step.indexOf('### 1.4 '));
  assert.ok(s13.includes('Windows: `%APPDATA%\\plannr`'), 'step-1.4-storage-plan.md §1.3');
});
