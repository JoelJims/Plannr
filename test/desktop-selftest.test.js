// The desktop trial's self-test mode (desktop/self-test.js, desktop/main.js; see desktop/README.md).
// These tests run WITHOUT Electron. main.js runs in a child process with a fake `electron` module
// (a module hook points the bare specifier 'electron' at a recording stand-in), so the tests see
// what main.js really does: whether it refuses, which window options it uses, which handlers it
// sets. The real window is checked by `node desktop/smoke.js`, not here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const DESKTOP = path.join(ROOT, 'desktop');
const importDesktop = (name) => import(pathToFileURL(path.join(DESKTOP, name)).href);

// The fake `electron`: records the calls main.js makes into the file named by T_RECORD.
// executeJavaScript answers undefined, so a self-test under it fails at its first page step.
// Like Electron, a new window's contents go to the app's 'web-contents-created' handlers. With
// T_LINK set, the page "clicks" a link to T_LINK once the first page has loaded: the stand-in calls
// the will-navigate handlers and records whether the navigation was stopped, and shell.openExternal
// records what it was asked to open.
const FAKE_ELECTRON = `
import fs from 'node:fs';
const rec = { setPath: [], windows: [], loaded: [], executed: 0, handlers: [], commandLine: [], exitCode: null,
  navigations: [], shellOpened: [] };
const save = () => fs.writeFileSync(process.env.T_RECORD, JSON.stringify(rec));
let userData = process.env.T_DEFAULT_USERDATA;
const appHandlers = {};
save();
export const shell = {
  async openExternal(url) { rec.shellOpened.push(url); save(); },
};
export const app = {
  setPath(k, v) { rec.setPath.push([k, v]); if (k === 'userData') userData = v; save(); },
  getPath() { return userData; },
  requestSingleInstanceLock() { return true; },
  on(event, fn) { (appHandlers[event] = appHandlers[event] || []).push(fn); },
  whenReady() { return Promise.resolve(); },
  quit() { rec.quit = true; save(); },
  exit(code) { rec.exitCode = code; save(); process.exit(code); },
  commandLine: { appendSwitch(...a) { rec.commandLine.push(a); save(); }, appendArgument(...a) { rec.commandLine.push(a); save(); } },
};
export const protocol = {
  registerSchemesAsPrivileged(s) { rec.schemes = s; save(); },
  handle(scheme) { rec.handlers.push('protocol.handle:' + scheme); save(); },
};
export const session = { defaultSession: {
  webRequest: { onBeforeRequest() { rec.handlers.push('onBeforeRequest'); save(); } },
  setPermissionRequestHandler() { rec.handlers.push('permissionRequest'); save(); },
  setPermissionCheckHandler() { rec.handlers.push('permissionCheck'); save(); },
} };
export class BrowserWindow {
  constructor(options) {
    rec.windows.push(options); save();
    const contentsHandlers = {};
    this.webContents = {
      executeJavaScript: async () => { rec.executed += 1; save(); return undefined; },
      loadURL: async (u) => { rec.loaded.push(u); save(); },
      getLastWebPreferences: () => options.webPreferences,
      on(event, fn) { (contentsHandlers[event] = contentsHandlers[event] || []).push(fn); },
      once() {}, setWindowOpenHandler() {},
    };
    this.contentsHandlers = contentsHandlers;
    for (const fn of appHandlers['web-contents-created'] || []) fn({}, this.webContents);
  }
  once() {} show() {} isMinimized() { return false; } focus() {} restore() {}
  async loadURL(u) {
    rec.loaded.push(u); save();
    if (process.env.T_LINK && rec.navigations.length === 0) {
      const url = process.env.T_LINK;
      // A person's click comes first (the main process sees it as before-mouse-event), unless
      // T_NO_CLICK: then the page itself started the navigation (a script, a <meta refresh>).
      if (!process.env.T_NO_CLICK) {
        for (const type of ['mouseDown', 'mouseUp']) {
          for (const fn of this.contentsHandlers['before-mouse-event'] || []) fn({ preventDefault() {} }, { type, button: 'left', x: 10, y: 10, clickCount: 1 });
        }
      }
      const event = { url, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
      for (const fn of this.contentsHandlers['will-navigate'] || []) fn(event, url);
      await new Promise((resolve) => setImmediate(resolve));
      rec.navigations.push({ url, prevented: event.defaultPrevented }); save();
    }
  }
  static getAllWindows() { return []; }
}
export default { app, protocol, session, BrowserWindow, shell };
`;

function hookFiles(dir) {
  const fake = path.join(dir, 'fake-electron.mjs');
  fs.writeFileSync(fake, FAKE_ELECTRON);
  const register = path.join(dir, 'register.mjs');
  fs.writeFileSync(register, `
import { registerHooks } from 'node:module';
const FAKE = ${JSON.stringify(pathToFileURL(fake).href)};
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'electron') return { url: FAKE, shortCircuit: true };
  return next(specifier, context);
} });
`);
  return register;
}

// One main.js run under the fake electron. `userData` = PLANNR_DESKTOP_USERDATA (undefined = unset).
// `link`: a link the page follows once the first page has loaded (see FAKE_ELECTRON), after a click,
// or with `noClick`, without one.
function runMain({ args = [], userData, link, noClick = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-main-'));
  const register = hookFiles(dir);
  const record = path.join(dir, 'record.json');
  const defaultUserData = path.join(dir, 'default-userdata');
  const env = { ...process.env, T_RECORD: record, T_DEFAULT_USERDATA: defaultUserData, PLANNR_TEST: '1' };
  delete env.PLANNR_DB;
  delete env.PLANNR_DESKTOP_USERDATA;
  delete env.T_LINK;
  delete env.T_NO_CLICK;
  if (userData !== undefined) env.PLANNR_DESKTOP_USERDATA = userData;
  if (link !== undefined) env.T_LINK = link;
  if (noClick) env.T_NO_CLICK = '1';
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(register).href, path.join(DESKTOP, 'main.js'), ...args],
    { env, encoding: 'utf8', cwd: ROOT, timeout: 60000 });
  const rec = JSON.parse(fs.readFileSync(record, 'utf8'));
  const lines = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('{"selfTest"'));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, rec, lines, dir, defaultUserData };
}

test('self-test arguments: --self-test=write and --self-test=verify; nothing else is a self-test', async () => {
  const { parseSelfTest } = await importDesktop('self-test.js');
  const exe = 'C:/x/electron.exe';
  assert.deepEqual(parseSelfTest([exe, 'D:/app/desktop']), { mode: null });
  assert.deepEqual(parseSelfTest([]), { mode: null });
  assert.deepEqual(parseSelfTest([exe, 'D:/app/desktop', '--self-test=write']), { mode: 'write' });
  assert.deepEqual(parseSelfTest([exe, '--self-test=verify', 'D:/app/desktop']), { mode: 'verify' });
  assert.deepEqual(parseSelfTest([exe, '--self-testing=write']), { mode: null }, 'another switch is not the self-test');
  for (const bad of [['--self-test'], ['--self-test='], ['--self-test=Write'], ['--self-test=both'], ['--self-test=write', '--self-test=verify'], ['--self-test=write', '--self-test=write']]) {
    const r = parseSelfTest([exe, ...bad]);
    assert.equal(r.mode, undefined, JSON.stringify(bad));
    assert.match(r.error, /--self-test=write or --self-test=verify/, JSON.stringify(bad));
  }
});

test('self-test refusal: only with PLANNR_DESKTOP_USERDATA set to an absolute test folder', async () => {
  const { selfTestRefusal, SELF_TEST_MARKER } = await importDesktop('self-test.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-refuse-'));
  try {
    for (const env of [{}, { PLANNR_DESKTOP_USERDATA: '' }, { PLANNR_DESKTOP_USERDATA: 'relative/folder' }]) {
      assert.match(selfTestRefusal({ mode: 'write', env }), /PLANNR_DESKTOP_USERDATA/, JSON.stringify(env));
      assert.match(selfTestRefusal({ mode: 'verify', env }), /PLANNR_DESKTOP_USERDATA/, JSON.stringify(env));
    }
    assert.equal(selfTestRefusal({ mode: null, env: {} }), null, 'a normal start is never refused here');
    // write: only a new or empty folder, so a self-test never adds an entry to real data.
    const empty = path.join(dir, 'empty');
    assert.equal(selfTestRefusal({ mode: 'write', env: { PLANNR_DESKTOP_USERDATA: empty } }), null, 'a folder that does not exist yet');
    fs.mkdirSync(empty);
    assert.equal(selfTestRefusal({ mode: 'write', env: { PLANNR_DESKTOP_USERDATA: empty } }), null, 'an empty folder');
    const used = path.join(dir, 'used');
    fs.mkdirSync(used);
    fs.writeFileSync(path.join(used, 'plannr.db'), 'x');
    assert.match(selfTestRefusal({ mode: 'write', env: { PLANNR_DESKTOP_USERDATA: used } }), /empty/);
    // verify: only a folder a write run made (it leaves the marker file).
    assert.match(selfTestRefusal({ mode: 'verify', env: { PLANNR_DESKTOP_USERDATA: used } }), /--self-test=write/);
    fs.writeFileSync(path.join(used, SELF_TEST_MARKER), '{}');
    assert.equal(selfTestRefusal({ mode: 'verify', env: { PLANNR_DESKTOP_USERDATA: used } }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main.js: --self-test without PLANNR_DESKTOP_USERDATA is refused before any window or database', () => {
  const run = runMain({ args: ['--self-test=write'] });
  try {
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.equal(run.lines.length, 1, `one JSON line: ${run.stdout}`);
    const out = JSON.parse(run.lines[0]);
    assert.equal(out.selfTest, 'write');
    assert.equal(out.ok, false);
    assert.ok(Array.isArray(out.steps) && out.steps.length >= 1);
    assert.match(JSON.stringify(out.steps), /PLANNR_DESKTOP_USERDATA/);
    assert.equal(run.rec.windows.length, 0, 'no window was opened');
    assert.deepEqual(run.rec.setPath, [], 'userData was not changed');
    assert.equal(fs.existsSync(path.join(run.defaultUserData, 'plannr.db')), false, 'no database was opened');
  } finally {
    fs.rmSync(run.dir, { recursive: true, force: true });
  }
});

test('main.js: a bad --self-test value is refused with one JSON line', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const run = runMain({ args: ['--self-test=both'], userData: path.join(tmp, 'ud') });
  try {
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.equal(run.lines.length, 1, run.stdout);
    const out = JSON.parse(run.lines[0]);
    assert.equal(out.ok, false);
    assert.match(JSON.stringify(out.steps), /--self-test=write or --self-test=verify/);
    assert.equal(run.rec.windows.length, 0);
  } finally {
    fs.rmSync(run.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main.js: the self-test opens the same window with the same security options and handlers', async () => {
  const { windowOptions } = await importDesktop('security.js');
  const expected = JSON.parse(JSON.stringify(windowOptions(path.join(DESKTOP, 'preload.cjs'))));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const normal = runMain({ userData: path.join(tmp, 'normal') });
  const self = runMain({ args: ['--self-test=write'], userData: path.join(tmp, 'self') });
  try {
    assert.equal(normal.lines.length, 0, 'a normal start prints no self-test line');
    // The self-test really ran (and failed at its first page step: the fake page answers nothing).
    assert.equal(self.lines.length, 1, `the self-test printed one JSON line: ${self.stdout} ${self.stderr}`);
    const out = JSON.parse(self.lines[0]);
    assert.equal(out.selfTest, 'write');
    assert.equal(out.ok, false);
    assert.equal(self.status, 1);
    assert.ok(self.rec.executed >= 1, 'the self-test drove the page with executeJavaScript');

    assert.equal(normal.rec.windows.length, 1);
    assert.equal(self.rec.windows.length, 1, 'the self-test opens one window, the normal one');
    assert.deepEqual(normal.rec.windows[0], expected);
    assert.deepEqual(self.rec.windows[0], expected, 'the self-test window has exactly the normal security options');
    assert.deepEqual(self.rec.handlers, normal.rec.handlers, 'the same request filter, permission blocks and app: handler');
    assert.ok(self.rec.handlers.includes('onBeforeRequest'));
    assert.deepEqual(self.rec.schemes, normal.rec.schemes);
    assert.deepEqual(self.rec.commandLine, [], 'no command-line switch (no remote debugging port)');
    assert.equal(self.rec.loaded[0], 'app://plannr/home.html', 'the self-test starts on the normal first page');
  } finally {
    fs.rmSync(normal.dir, { recursive: true, force: true });
    fs.rmSync(self.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main.js: an https link goes to the system browser (shell.openExternal); an own page opens in the app', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const outside = runMain({ userData: path.join(tmp, 'outside'), link: 'https://example.com/help' });
  const own = runMain({ userData: path.join(tmp, 'own'), link: 'app://plannr/cash-flow.html' });
  const blocked = runMain({ userData: path.join(tmp, 'blocked'), link: 'mailto:someone@example.com' });
  try {
    assert.deepEqual(outside.rec.navigations, [{ url: 'https://example.com/help', prevented: true }], 'the https link does not load in the window');
    assert.deepEqual(outside.rec.shellOpened, ['https://example.com/help'], 'shell.openExternal opens it in the system browser');
    assert.deepEqual(own.rec.navigations, [{ url: 'app://plannr/cash-flow.html', prevented: false }], 'the own page opens in the window');
    assert.deepEqual(own.rec.shellOpened, []);
    assert.deepEqual(blocked.rec.navigations, [{ url: 'mailto:someone@example.com', prevented: true }]);
    assert.deepEqual(blocked.rec.shellOpened, [], 'a mailto: link is blocked, not handed to the system');
  } finally {
    for (const r of [outside, own, blocked]) fs.rmSync(r.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main.js: an https link nobody clicked is stopped and logged, not handed to shell.openExternal', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const noClick = runMain({ userData: path.join(tmp, 'no-click'), link: 'https://example.com/help?q=secret', noClick: true });
  try {
    assert.deepEqual(noClick.rec.navigations, [{ url: 'https://example.com/help?q=secret', prevented: true }], 'it does not load in the window');
    assert.deepEqual(noClick.rec.shellOpened, [], 'shell.openExternal is not called without a click');
    assert.match(noClick.stderr, /Plannr: blocked a link to https:\/\/example\.com, because nobody clicked it just before/, noClick.stderr);
    assert.doesNotMatch(noClick.stderr, /help|secret/, 'the log names the scheme and host only');
  } finally {
    fs.rmSync(noClick.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main.js: a blocked link is logged with why (stderr), naming only its scheme; in self-test mode too', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const normal = runMain({ userData: path.join(tmp, 'normal'), link: 'mailto:someone@example.com?subject=hello' });
  const self = runMain({ args: ['--self-test=write'], userData: path.join(tmp, 'self'), link: 'mailto:someone@example.com?subject=hello' });
  const outside = runMain({ userData: path.join(tmp, 'outside'), link: 'https://example.com/help' });
  try {
    for (const r of [normal, self]) {
      assert.deepEqual(r.rec.navigations, [{ url: 'mailto:someone@example.com?subject=hello', prevented: true }]);
      assert.match(r.stderr, /Plannr: blocked .*mailto:.*never opened/, r.stderr);
      assert.doesNotMatch(r.stderr, /someone|subject|hello/, 'the log names the scheme, not the address');
    }
    assert.doesNotMatch(outside.stderr, /Plannr: blocked/, 'an http(s) link is opened outside, not blocked');
  } finally {
    for (const r of [normal, self, outside]) fs.rmSync(r.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // The self-test's recorder keeps what was logged, so the self-test can check why a link was blocked.
  const { linkRecorder } = await importDesktop('self-test.js');
  const recorder = linkRecorder();
  assert.deepEqual(recorder.logged, []);
  assert.equal(typeof recorder.log, 'function');
  const realWarn = console.warn;
  console.warn = () => {};
  try { recorder.log('Plannr: blocked a link to mailto: (will-navigate): mailto: addresses are never opened'); } finally { console.warn = realWarn; }
  assert.deepEqual(recorder.logged, ['Plannr: blocked a link to mailto: (will-navigate): mailto: addresses are never opened']);
});

test('main.js: in self-test mode an outside link goes to a recorder, never to shell.openExternal', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const self = runMain({ args: ['--self-test=write'], userData: path.join(tmp, 'self'), link: 'https://example.com/help' });
  try {
    assert.equal(self.lines.length, 1, `the self-test ran: ${self.stdout} ${self.stderr}`);
    assert.deepEqual(self.rec.navigations, [{ url: 'https://example.com/help', prevented: true }], 'the link does not load in the window');
    assert.deepEqual(self.rec.shellOpened, [], 'no real browser opens during a self-test');
  } finally {
    fs.rmSync(self.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // The recorder itself: it keeps the URL and answers like shell.openExternal (a promise).
  const { linkRecorder } = await importDesktop('self-test.js');
  assert.equal(typeof linkRecorder, 'function', 'self-test.js exports linkRecorder');
  const recorder = linkRecorder();
  assert.deepEqual(recorder.opened, []);
  const answer = recorder.open('https://plannr-selftest.invalid/?link');
  assert.equal(typeof answer.then, 'function');
  await answer;
  assert.deepEqual(recorder.opened, ['https://plannr-selftest.invalid/?link']);
});

test('self-test redirect: one own address redirects to the .invalid address; main.js serves it only in self-test mode', async () => {
  const { selfTestRedirect, SELF_TEST_REDIRECT_PATH } = await importDesktop('self-test.js');
  assert.equal(typeof selfTestRedirect, 'function', 'self-test.js exports selfTestRedirect');
  assert.equal(SELF_TEST_REDIRECT_PATH, '/__plannr-self-test/redirect-outside');
  assert.equal(selfTestRedirect(SELF_TEST_REDIRECT_PATH), 'https://plannr-selftest.invalid/?redirect');
  for (const other of ['/', '/home.html', '/__plannr-self-test/redirect-outside/', '/__PLANNR-SELF-TEST/redirect-outside',
    '/api/cash-in', '', null, undefined]) {
    assert.equal(selfTestRedirect(other), null, String(other));
  }
  const main = fs.readFileSync(path.join(DESKTOP, 'main.js'), 'utf8');
  assert.equal((main.match(/selfTestRedirect\(/g) || []).length, 1, 'main.js asks for the self-test redirect in one place');
  assert.match(main, /selfTest \? selfTestRedirect\(url\.pathname\) : null/, 'only when a self-test runs');
});

test('main process: no remote debugging, no inspector, no open port, no network module (source check)', () => {
  const mainProcess = fs.readdirSync(DESKTOP)
    .filter((f) => /\.(c|m)?js$/.test(f) && f !== 'smoke.js' && f !== 'self-test-page.js');
  for (const f of ['main.js', 'self-test.js', 'security.js', 'core-api.js', 'paths.js', 'preload.cjs']) {
    assert.ok(mainProcess.includes(f), `${f} is checked`);
  }
  for (const f of mainProcess) {
    const src = fs.readFileSync(path.join(DESKTOP, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(src, /remote-debugging|--inspect|inspector|devtools|openDevTools|\.debugger\b/i, `${f}: no remote debugging or inspector`);
    assert.doesNotMatch(src, /\blisten\s*\(/, `${f} opens a port`);
    assert.doesNotMatch(src, /['"](node:)?(http|https|http2|net|tls|dgram|dns|child_process|worker_threads)['"]/, `${f} imports a network or process module`);
    assert.doesNotMatch(src, /\bfetch\s*\(|\bnet\.request|ipcMain|appendSwitch|appendArgument/, `${f}: no fetch, net, IPC or switches`);
  }
  const main = fs.readFileSync(path.join(DESKTOP, 'main.js'), 'utf8');
  assert.match(main, /from '\.\/self-test\.js'/, 'main.js uses the self-test module');
  assert.match(main, /new BrowserWindow\(windowOptions\(PRELOAD\)\)/, 'one window, built from windowOptions()');
  assert.equal((main.match(/new BrowserWindow\(/g) || []).length, 1, 'main.js opens exactly one window');
  const preload = fs.readFileSync(path.join(DESKTOP, 'preload.cjs'), 'utf8');
  assert.doesNotMatch(preload, /self-test|selfTest/i, 'the preload knows nothing about the self-test');
});

// The step double-click-opens-one-outside-link (self-test.js doubleClickStep) without Electron: a
// stand-in window on a clock the test moves, with the real link rules (security.js
// lockDownContents) and a recorder in place of openExternal. A click sends its button down and up
// at once, as sendInputEvent does (before-mouse-event, numbered as the step numbers it). The page
// follows the placed link after the delays (ms) that click's entry in `clicks` lists, one
// navigation per delay; an empty entry: that click made no navigation. With `planted`, the link
// rules never see a click's number, as if every click of a run counted (the bug fixed 2026-12-04).
const DC_HOME = 'app://plannr/home.html';
const DC_URL = 'https://plannr-selftest.invalid/?double-click-link';
const DC_WHY = 'Plannr: blocked a link to https://plannr-selftest.invalid, because nobody clicked it just before';
async function doubleClickRun({ clicks, planted = false }) {
  const { doubleClickStep } = await importDesktop('self-test.js');
  const { lockDownContents, USER_INPUT_MS } = await importDesktop('security.js');
  let t = 100000;
  let seq = 0;
  const timers = [];
  const sleep = async (ms) => {
    const end = t + ms;
    for (;;) {
      timers.sort((a, b) => a.when - b.when || a.seq - b.seq);
      if (!timers.length || timers[0].when > end) break;
      const next = timers.shift();
      t = Math.max(t, next.when);
      next.fn();
    }
    t = end;
    await Promise.resolve();
  };
  const listeners = {};
  const contents = { on(e, fn) { (listeners[e] = listeners[e] || []).push(fn); }, setWindowOpenHandler() {} };
  const emit = (e, ...args) => { for (const fn of listeners[e] || []) fn(...args); };
  const gate = planted
    ? { on(e, fn) { contents.on(e, e === 'before-mouse-event' ? (ev, m) => fn(ev, { ...m, clickCount: 1 }) : fn); }, setWindowOpenHandler() {} }
    : contents;
  const opened = [];
  const logged = [];
  lockDownContents(gate, { openExternal: async (u) => { opened.push(u); }, log: (m) => logged.push(m), now: () => t });
  // runSelfTest's own listeners, set after the link rules', as in the app.
  const navigations = [];
  const inputs = [];
  contents.on('will-navigate', (e) => navigations.push({ url: e.url, prevented: e.defaultPrevented, at: t }));
  contents.on('before-mouse-event', (_e, m) => inputs.push({ at: t, mouse: m.type, button: m.button, clickCount: m.clickCount }));
  let link = null;
  let lastInput = -Infinity;
  let clickNo = 0;
  const io = {
    place: async (url) => { link = url; return { ok: true, detail: { at: { x: 20, y: 20 } } }; },
    click: (_at, clickCount) => {
      lastInput = t;
      for (const type of ['mouseDown', 'mouseUp']) emit('before-mouse-event', {}, { type, button: 'left', x: 20, y: 20, clickCount });
      const url = link;
      for (const delay of clicks[clickNo] || []) {
        timers.push({ when: t + delay, seq: seq++, fn: () => {
          const e = { url, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
          emit('will-navigate', e, url);
        } });
      }
      clickNo += 1;
    },
    samePage: async () => ({ ok: true, detail: { url: DC_HOME, sameDocument: true } }),
    noRecentInput: async () => { const left = lastInput + USER_INPUT_MS + 300 - t; if (left > 0) await sleep(left); },
    sleep,
    waitUntil: async (check, ms, every = 10) => {
      const start = t;
      for (;;) {
        const v = check();
        if (v) return v;
        if (t - start > ms) return null;
        await sleep(every);
      }
    },
    now: () => t,
    seen: { navigations, opened, logged, inputs },
    windowUrl: () => DC_HOME,
    newWindows: () => 0,
  };
  const r = await doubleClickStep(io, { url: DC_URL, why: DC_WHY, home: DC_HOME });
  await sleep(10000); // anything still on its way arrives
  return { ...r, opened, logged, navigations, clicksSent: clickNo };
}

test('self-test double-click step: one try when the double-click opens the link once', async () => {
  const r = await doubleClickRun({ clicks: [[30], [30]] });
  assert.equal(r.ok, true, JSON.stringify(r.detail));
  assert.equal(r.detail.tries.length, 1);
  assert.equal(r.opened.length, 1);
  assert.equal(r.logged.length, 1);
});

test('self-test double-click step: a link the double-click opens twice fails on the first try', async () => {
  const r = await doubleClickRun({ clicks: [[30], [30]], planted: true });
  assert.equal(r.ok, false);
  assert.equal(r.detail.tries.length, 1);
  assert.equal(r.opened.length, 2, 'the planted link rules opened it twice');
});

test('self-test double-click step: a try whose second click made no navigation is tried again; three such fail', async () => {
  const again = await doubleClickRun({ clicks: [[30], [], [30], [30]] });
  assert.equal(again.ok, true, JSON.stringify(again.detail));
  assert.equal(again.detail.tries.length, 2);
  const never = await doubleClickRun({ clicks: [[30], [], [30], [], [30], []] });
  assert.equal(never.ok, false);
  assert.equal(never.detail.tries.length, 3);
  assert.match(never.detail.inconclusive, /in three tries/);
});

// 2026-12-05 review: a try's late navigation must never count as a later try's. Try 1's second
// click navigates 1.6 s late (after try 1 has looked); try 2's first click is slow (its navigation
// 250 ms after it) and its second click makes no navigation (the page merged the two). With the
// link rules planted to count every click of a run, the step passed on try 2: try 1's late
// navigation, stopped and logged during try 2, was taken for try 2's second click. Neither try
// shows anything (try 1's second click came too late for any rule to open it, try 2's never came),
// so the third, an ordinary double-click, must decide: it opens the planted link twice.
test("self-test double-click step: a try's late navigation is never counted as a later try's", async () => {
  const clicks = [[30], [1600], [250], [], [30], [30]];
  const planted = await doubleClickRun({ clicks, planted: true });
  assert.equal(planted.ok, false, `the planted link rules must fail: ${JSON.stringify(planted.detail)}`);
  assert.equal(planted.detail.tries.length, 3);
  const fine = await doubleClickRun({ clicks });
  assert.equal(fine.ok, true, JSON.stringify(fine.detail));
  assert.equal(fine.detail.tries.length, 3);
  assert.deepEqual(fine.detail.tries.map((x) => x.address), [1, 2, 3].map((n) => `${DC_URL}&try=${n}`), 'each try clicks its own address');
});

// A double-click proves something only if the first click's navigation reached the link rules
// before the second click was sent: otherwise the second click's press may be the one its
// navigation uses up, as when every click counted. The planted rules passed such a try.
test('self-test double-click step: a try whose first navigation came after the second click is tried again', async () => {
  const clicks = [[500], [30], [30], [30]];
  const planted = await doubleClickRun({ clicks, planted: true });
  assert.equal(planted.ok, false, `the planted link rules must fail: ${JSON.stringify(planted.detail)}`);
  assert.equal(planted.detail.tries.length, 2);
  const fine = await doubleClickRun({ clicks });
  assert.equal(fine.ok, true, JSON.stringify(fine.detail));
  assert.equal(fine.detail.tries.length, 2);
});

// Anything that reaches the link rules after the last try has looked (here a second navigation of
// the second click, 900 ms after it) fails the step: the tries' counts must be all there was.
test('self-test double-click step: a navigation after the tries have looked fails the step', async () => {
  const r = await doubleClickRun({ clicks: [[30], [30, 900]] });
  assert.equal(r.ok, false, JSON.stringify(r.detail));
  assert.equal(r.navigations.length, 3);
});

test('self-test page code: only same-origin /api requests and the .invalid address', () => {
  const src = fs.readFileSync(path.join(DESKTOP, 'self-test-page.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const urls = [...src.matchAll(/fetch\(\s*([^,)]+)/g)].map((m) => m[1].trim());
  assert.ok(urls.length >= 2, `found the page's fetch calls: ${urls}`);
  for (const u of urls) assert.match(u, /^'\/api\/|^OUTSIDE$/, `fetch(${u})`);
  assert.match(src, /const OUTSIDE = 'https:\/\/plannr-selftest\.invalid\/'/);
  assert.equal((src.match(/https?:\/\//g) || []).length, 1, 'the only absolute address is the .invalid one');
  const selfTest = fs.readFileSync(path.join(DESKTOP, 'self-test.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  for (const m of selfTest.matchAll(/https?:\/\/[^'"`\s]*/g)) assert.equal(m[0], 'https://plannr-selftest.invalid/', `self-test.js address ${m[0]}`);
});
