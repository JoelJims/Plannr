// Shared helpers for the storage-move emulator tests E1 and E6 (docs/EMULATOR-TESTS.md).
//
// EMULATOR ONLY. connect() refuses (exit code 3) unless exactly one device is attached, its serial
// is emulator-<port>, it is online, it says it is an emulator (ro.kernel.qemu or ro.boot.qemu is 1)
// and its AVD is named plannr-test. Every adb call then names that serial (-s); nothing here ever
// passes -d or picks a USB device. These tests uninstall Plannr and fill it with test data: they
// must never run against a phone, least of all the one that holds real data.
//
// First written as scratch scripts for the step 1.4 emulator runs of 2026-11-20/21 (E1 15 checks,
// E6 27 checks); rebuilt from that session's record and committed on 2026-12-19.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PKG = 'com.plannr.app';
const AVD = 'plannr-test';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- The guard (pure, unit-tested in test/emulator-lib.test.js) --------------------------------------

/** `adb devices` output -> [{ serial, state }] (the header line and blank lines left out). */
function parseDevices(out) {
  return String(out || '').split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean)
    .map((l) => l.split(/\s+/)).map(([serial, state]) => ({ serial, state: state || '' }));
}

/** null when it is safe to go on; otherwise why not, in plain words. */
function emulatorOnlyProblem({ devices, avd, qemu }) {
  if (!devices || devices.length === 0) return 'no device is attached: start the plannr-test emulator first';
  if (devices.length !== 1) {
    return `exactly one device must be attached, and it must be the plannr-test emulator (found ${devices.length}: ${devices.map((d) => d.serial).join(', ')}). Disconnect any phone.`;
  }
  const [d] = devices;
  if (!/^emulator-\d+$/.test(d.serial)) return `"${d.serial}" is not an emulator. These tests never run on a phone.`;
  if (d.state !== 'device') return `${d.serial} is ${d.state || 'not ready'}, not online`;
  if (String(avd || '').trim() !== AVD) return `the emulator is "${String(avd || '').trim()}", not ${AVD}`;
  if (String(qemu || '').trim() !== '1') return `${d.serial} does not say it is an emulator (ro.kernel.qemu / ro.boot.qemu is not 1)`;
  return null;
}

/** The adb to use: $ADB, else the SDK's platform-tools, else `adb` on the PATH. */
function findAdb(env = process.env, exists = fs.existsSync) {
  if (env.ADB) return env.ADB;
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const roots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean);
  for (const root of roots) {
    const p = path.join(root, 'platform-tools', exe);
    if (exists(p)) return p;
  }
  return 'adb';
}

// ---- The report ----------------------------------------------------------------------------------------

/**
 * check(name, ok, detail, { added }) prints "  PASS name — detail" or "  FAIL ..." and records it.
 * `added` marks a check written on 2026-12-19, on top of the November ones.
 * summary() -> { passed, failed, total, added, text }.
 */
function makeReport({ log = console.log } = {}) {
  const results = [];
  const check = (name, ok, detail, { added = false } = {}) => {
    log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
    results.push({ name, ok: !!ok, detail: detail || '', added: !!added });
    return !!ok;
  };
  const summary = () => {
    const passed = results.filter((r) => r.ok).length;
    const failed = results.length - passed;
    const added = results.filter((r) => r.added).length;
    const text = `TOTAL: ${passed} of ${results.length} checks passed${failed ? `, ${failed} FAILED` : ''} (${results.length - added} from November 2026, ${added} added 2026-12-19)`;
    return { passed, failed, total: results.length, added, text };
  };
  return { check, summary, results };
}

// ---- Arguments -----------------------------------------------------------------------------------------

const stamp = (d = new Date()) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
};

/**
 * --old <apk> --new <apk> [--label <name>] [--out <folder>] [--entries <n>] (the last only where
 * `defaults` has entries). Throws with a plain message on anything missing or wrong.
 */
function parseArgs(argv, defaults = {}) {
  const got = { label: stamp(), out: path.join(__dirname, '..', '..', 'emu-results'), ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    const name = String(flag).replace(/^--/, '');
    if (!/^--/.test(flag) || !['old', 'new', 'label', 'out', ...Object.keys(defaults)].includes(name)) throw new Error(`unknown argument ${flag}`);
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (typeof defaults[name] === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} must be a number`);
      got[name] = n;
    } else {
      got[name] = value;
    }
    i++;
  }
  for (const k of ['old', 'new']) {
    if (!got[k]) throw new Error(`--${k} <apk> is needed`);
    if (!fs.existsSync(got[k])) throw new Error(`--${k}: file not found: ${got[k]}`);
  }
  return got;
}

// ---- The device (after connect()) ---------------------------------------------------------------------

let ADB = null;
let SERIAL = null;
let device = null;

function run(args, opts = {}) {
  return spawnSync(ADB, args, { encoding: 'utf8', maxBuffer: 256 << 20, ...opts });
}

/** The guard. Exits with code 3 and "REFUSED: ..." unless it is the one plannr-test emulator. */
function connect() {
  ADB = findAdb();
  const r = spawnSync(ADB, ['devices'], { encoding: 'utf8' });
  if (r.error) { console.error(`REFUSED: adb could not run (${ADB}): ${r.error.message}`); process.exit(3); }
  const devices = parseDevices(r.stdout);
  let avd = '';
  let qemu = '';
  if (devices.length === 1 && /^emulator-\d+$/.test(devices[0].serial) && devices[0].state === 'device') {
    const s = devices[0].serial;
    avd = (run(['-s', s, 'emu', 'avd', 'name']).stdout || '').split(/\r?\n/)[0].trim();
    qemu = (run(['-s', s, 'shell', 'getprop', 'ro.kernel.qemu']).stdout || '').trim()
      || (run(['-s', s, 'shell', 'getprop', 'ro.boot.qemu']).stdout || '').trim();
  }
  const problem = emulatorOnlyProblem({ devices, avd, qemu });
  if (problem) { console.error(`REFUSED: ${problem}`); process.exit(3); }
  SERIAL = devices[0].serial;
  return SERIAL;
}

function adb(...args) {
  if (!SERIAL) throw new Error('connect() first: the emulator guard has not run');
  const r = run(['-s', SERIAL, ...args]);
  return ((r.stdout || '') + (r.stderr || '')).split('\r').join('').trim();
}
const sh = (cmd) => adb('shell', cmd);
const runAs = (cmd) => sh(`run-as ${PKG} sh -c '${cmd.replace(/'/g, "'\\''")}'`);
/** A file inside the app's own folder, as bytes (adb exec-out run-as ... cat). */
function pullAppFile(rel) {
  if (!SERIAL) throw new Error('connect() first: the emulator guard has not run');
  const r = spawnSync(ADB, ['-s', SERIAL, 'exec-out', 'run-as', PKG, 'cat', rel], { maxBuffer: 512 << 20 });
  return r.status === 0 ? r.stdout : null;
}

/** The app's WebView page (Playwright's Android support), launching the app first unless told not to. */
async function appPage({ launch = true, timeout = 120000 } = {}) {
  if (!SERIAL) throw new Error('connect() first: the emulator guard has not run');
  if (launch) { sh(`am force-stop ${PKG}`); sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1`); }
  if (!device) {
    const { _android: android } = require('playwright');
    device = (await android.devices()).find((d) => d.serial() === SERIAL);
    if (!device) throw new Error('playwright: the emulator is not visible');
  }
  let wv;
  for (let i = 0; i < 120 && !wv; i++) {
    const pid = Number(sh(`pidof ${PKG}`));
    wv = pid ? device.webViews().find((w) => w.pkg() === PKG && w.pid() === pid) : undefined;
    if (!wv) await wait(500);
  }
  if (!wv) throw new Error('no WebView for the running app');
  const p = await wv.page();
  p.setDefaultTimeout(timeout);
  await p.waitForLoadState('load');
  return p;
}
async function done() { if (device) await device.close().catch(() => {}); device = null; }

// Waits until the Data Backup page has filled its meter (no "Checking…"); the page reads the database
// and the plugin's file sizes first, which took 10-15 s on a slow emulator (2026-11-21). Never throws.
async function waitPageFilled(p, timeout = 90000) {
  await p.waitForFunction(() => { const e = document.getElementById('storageText'); return !e || (e.textContent.trim() && !/Checking/.test(e.textContent)); }, null, { timeout }).catch(() => null);
}

// ---- The page -------------------------------------------------------------------------------------------

const boot = (p) => p.evaluate(() => import('/local-bootstrap.js').then(() => null, (e) => String(e && e.message)));
const api = (p, method, url, body) => p.evaluate(async ([m, u, b]) => {
  await import('/local-bootstrap.js');
  const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
  let json = null; try { json = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, json };
}, [method, url, body]);
// The Android share sheet is answered inside the page (Capacitor's Share.share resolves): the file is
// still written and checked by the app; where it goes is a person's choice, checked on the real phone.
const shareAnswered = (p) => p.evaluate(() => {
  const cap = window.Capacitor;
  const real = cap.nativePromise.bind(cap);
  cap.nativePromise = (plugin, method, options) => (plugin === 'Share' && method === 'share' ? Promise.resolve({ activityType: 'emulator-test' }) : real(plugin, method, options));
});
const storageNow = (p) => p.evaluate(() => window.__plannrStorage || null);

/** Opens the Data Backup page; retries while the app's own start still navigates (after a force-stop). */
async function openBackupPage() {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const p = await appPage();
      if (!p.url().includes('/data-backup.html')) await p.evaluate(() => { location.href = '/data-backup.html'; });
      await p.waitForLoadState('load');
      await wait(1500);
      if (!p.url().includes('/data-backup.html')) throw new Error('not on the Data Backup page: ' + p.url());
      await boot(p);
      await wait(1000);
      await waitPageFilled(p);
      const st = await storageNow(p);
      return { p, st };
    } catch (e) {
      lastErr = e;
      if (!/Execution context was destroyed|navigation|not on the Data Backup page|Target closed/i.test(String(e && e.message))) throw e;
      console.log(`  (retry ${attempt}) opening the Data Backup page: ${String(e.message).split('\n')[0]}`);
      await wait(3000);
    }
  }
  throw lastErr;
}

/** Clicks each confirmation the page asks (".pl-confirm-backdrop" OK) until the page reloads. */
async function confirmUntilReload(p, timeout = 300000) {
  const nav = p.waitForNavigation({ timeout });
  let navigated = false;
  nav.then(() => { navigated = true; }, () => {});
  while (!navigated) {
    const ok = await p.$('.pl-confirm-backdrop:not([hidden]) [data-plc="ok"]').catch(() => null);
    if (ok) await ok.click().catch(() => {});
    await wait(300);
  }
  await nav;
  await p.waitForLoadState('load');
  await wait(1500);
  await boot(p);
  await wait(1000);
}

/** Writes the run's record (JSON) next to its log and returns its path. */
function writeRecord(dir, name, data) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

module.exports = {
  PKG, AVD, wait,
  parseDevices, emulatorOnlyProblem, findAdb, makeReport, parseArgs,
  connect, adb, sh, runAs, pullAppFile, appPage, done, waitPageFilled,
  boot, api, shareAnswered, storageNow, openBackupPage, confirmUntilReload, writeRecord,
  serial: () => SERIAL,
};
