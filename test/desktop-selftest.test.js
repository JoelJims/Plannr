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
// records what it was asked to open. dialog.showMessageBox records which window it was given (by
// id) and its options, and answers with the button number in T_ANSWER (default 0). With
// T_GONE_MID_QUESTION set, the window is destroyed while the dialog is open, before it answers. As
// in a real Electron 45 window, the window then says it is destroyed at once and fromWebContents
// finds none, but its contents do not say they are destroyed yet.
const FAKE_ELECTRON = `
import fs from 'node:fs';
const rec = { setPath: [], windows: [], loaded: [], executed: 0, handlers: [], commandLine: [], exitCode: null,
  navigations: [], shellOpened: [], dialogs: [], windowsDestroyed: 0 };
const save = () => fs.writeFileSync(process.env.T_RECORD, JSON.stringify(rec));
let userData = process.env.T_DEFAULT_USERDATA;
const appHandlers = {};
const windowOf = new Map();
save();
export const shell = {
  async openExternal(url) { rec.shellOpened.push(url); save(); },
};
export const dialog = {
  async showMessageBox(window, options) {
    rec.dialogs.push({ window: window && window.id, options }); save();
    if (process.env.T_GONE_MID_QUESTION && window) window.destroy();
    return { response: Number(process.env.T_ANSWER || 0), checkboxChecked: false };
  },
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
    this.id = rec.windows.length;
    const contentsHandlers = {};
    this.webContents = {
      executeJavaScript: async () => { rec.executed += 1; save(); return undefined; },
      loadURL: async (u) => { rec.loaded.push(u); save(); },
      getLastWebPreferences: () => options.webPreferences,
      on(event, fn) { (contentsHandlers[event] = contentsHandlers[event] || []).push(fn); },
      once() {}, setWindowOpenHandler() {},
      isDestroyed: () => false, // the contents never say so here, also after the window is destroyed
    };
    this.contentsHandlers = contentsHandlers;
    this.destroyed = false;
    windowOf.set(this.webContents, this);
    for (const fn of appHandlers['web-contents-created'] || []) fn({}, this.webContents);
  }
  static fromWebContents(contents) { return windowOf.get(contents) || null; }
  once() {} show() {} isMinimized() { return false; } focus() {} restore() {}
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; windowOf.delete(this.webContents); rec.windowsDestroyed += 1; save(); }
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
      await new Promise((resolve) => setImmediate(resolve));
      rec.navigations.push({ url, prevented: event.defaultPrevented }); save();
    }
  }
  static getAllWindows() { return []; }
}
export default { app, protocol, session, BrowserWindow, shell, dialog };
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
// or with `noClick`, without one. `answer`: the button the dialog answers with (0 Open, 1 Cancel).
// `goneMidQuestion`: the window is destroyed while the dialog is open (see FAKE_ELECTRON).
function runMain({ args = [], userData, link, noClick = false, answer, goneMidQuestion = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-main-'));
  const register = hookFiles(dir);
  const record = path.join(dir, 'record.json');
  const defaultUserData = path.join(dir, 'default-userdata');
  const env = { ...process.env, T_RECORD: record, T_DEFAULT_USERDATA: defaultUserData, PLANNR_TEST: '1' };
  delete env.PLANNR_DB;
  delete env.PLANNR_DESKTOP_USERDATA;
  delete env.T_LINK;
  delete env.T_NO_CLICK;
  delete env.T_ANSWER;
  delete env.T_GONE_MID_QUESTION;
  if (userData !== undefined) env.PLANNR_DESKTOP_USERDATA = userData;
  if (link !== undefined) env.T_LINK = link;
  if (noClick) env.T_NO_CLICK = '1';
  if (answer !== undefined) env.T_ANSWER = String(answer);
  if (goneMidQuestion) env.T_GONE_MID_QUESTION = '1';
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

// The question main.js asks before an http(s) link goes to the system browser (the owner's
// decision, 2026-12-06), as dialog.showMessageBox gets it: on the app's window (id 1), the owner's
// words, Open or Cancel, Cancel the default and the answer to Escape and closing.
const QUESTION_FOR_HELP = {
  type: 'question',
  message: 'Open this link in your browser?',
  detail: 'https://example.com/help',
  buttons: ['Open', 'Cancel'],
  defaultId: 1,
  cancelId: 1,
  noLink: true,
};

test('main.js: an https link is asked about in a dialog on the window first; Open hands it to shell.openExternal; an own page opens in the app', async () => {
  const { openQuestion } = await importDesktop('security.js');
  assert.deepEqual(openQuestion('https://example.com/help?q=secret'), QUESTION_FOR_HELP, 'main.js shows openQuestion(url)');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const outside = runMain({ userData: path.join(tmp, 'outside'), link: 'https://example.com/help?q=secret' });
  const own = runMain({ userData: path.join(tmp, 'own'), link: 'app://plannr/cash-flow.html' });
  const blocked = runMain({ userData: path.join(tmp, 'blocked'), link: 'mailto:someone@example.com' });
  try {
    assert.deepEqual(outside.rec.navigations, [{ url: 'https://example.com/help?q=secret', prevented: true }], 'the https link does not load in the window');
    assert.deepEqual(outside.rec.dialogs, [{ window: 1, options: QUESTION_FOR_HELP }], 'one dialog, on the app window, with the exact question');
    assert.deepEqual(outside.rec.shellOpened, ['https://example.com/help?q=secret'], 'Open: shell.openExternal opens it in the system browser, exactly as given');
    assert.deepEqual(own.rec.navigations, [{ url: 'app://plannr/cash-flow.html', prevented: false }], 'the own page opens in the window');
    assert.deepEqual(own.rec.shellOpened, []);
    assert.deepEqual(own.rec.dialogs, [], 'an own page is never asked about');
    assert.deepEqual(blocked.rec.navigations, [{ url: 'mailto:someone@example.com', prevented: true }]);
    assert.deepEqual(blocked.rec.shellOpened, [], 'a mailto: link is blocked, not handed to the system');
    assert.deepEqual(blocked.rec.dialogs, [], 'a blocked link is never asked about');
  } finally {
    for (const r of [outside, own, blocked]) fs.rmSync(r.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('main.js: Cancel (also Escape or closing the dialog: cancelId) opens nothing and logs one line; only button 0 is Open', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const runs = [1, 2, -1].map((answer) => runMain({ userData: path.join(tmp, `answer-${answer}`), link: 'https://example.com/help?q=secret', answer }));
  try {
    for (const r of runs) {
      assert.deepEqual(r.rec.navigations, [{ url: 'https://example.com/help?q=secret', prevented: true }]);
      assert.deepEqual(r.rec.dialogs, [{ window: 1, options: QUESTION_FOR_HELP }]);
      assert.deepEqual(r.rec.shellOpened, [], 'not Open: shell.openExternal is never called');
      assert.match(r.stderr, /Plannr: did not open a link to https:\/\/example\.com, because the person chose Cancel\./, r.stderr);
      assert.doesNotMatch(r.stderr, /help|secret/, 'the log names the scheme and host only');
    }
  } finally {
    for (const r of runs) fs.rmSync(r.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The window can be gone before its contents say so: in a real Electron 45 window, after
// BrowserWindow.destroy() the contents still say they are not destroyed for a while (11-107 ms,
// 2026-12-10), and an Open in that gap opened the link (2026-12-07). main.js asks the window itself.
test('main.js: a window destroyed while the question is open opens nothing on Open, though its contents do not say so yet', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const r = runMain({ userData: path.join(tmp, 'gone'), link: 'https://example.com/help?q=secret', answer: 0, goneMidQuestion: true });
  try {
    assert.deepEqual(r.rec.navigations, [{ url: 'https://example.com/help?q=secret', prevented: true }]);
    assert.deepEqual(r.rec.dialogs, [{ window: 1, options: QUESTION_FOR_HELP }], 'asked about while the window was there');
    assert.equal(r.rec.windowsDestroyed, 1, 'the window was destroyed while the question was open');
    assert.deepEqual(r.rec.shellOpened, [], 'Open after the window is gone: shell.openExternal is never called');
    assert.match(r.stderr, /Plannr: did not open a link to https:\/\/example\.com, because the window is gone\./, r.stderr);
    assert.doesNotMatch(r.stderr, /help|secret/, 'the log names the scheme and host only');
  } finally {
    fs.rmSync(r.dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The 1 s rule is gone (2026-12-06): an https link the page follows with nobody clicking (a script,
// a <meta refresh>) is asked about too, and opens only on Open. Until then it was stopped and logged
// "because nobody clicked it just before", without a question.
test('main.js: an https link nobody clicked is asked about too; Cancel opens nothing, Open hands it to shell.openExternal', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const cancel = runMain({ userData: path.join(tmp, 'no-click-cancel'), link: 'https://example.com/help?q=secret', noClick: true, answer: 1 });
  const open = runMain({ userData: path.join(tmp, 'no-click-open'), link: 'https://example.com/help?q=secret', noClick: true, answer: 0 });
  try {
    for (const r of [cancel, open]) {
      assert.deepEqual(r.rec.navigations, [{ url: 'https://example.com/help?q=secret', prevented: true }], 'it does not load in the window');
      assert.deepEqual(r.rec.dialogs, [{ window: 1, options: QUESTION_FOR_HELP }], 'asked about, with nobody clicking');
      assert.doesNotMatch(r.stderr, /nobody clicked/);
    }
    assert.deepEqual(cancel.rec.shellOpened, [], 'Cancel: shell.openExternal is not called');
    assert.match(cancel.stderr, /Plannr: did not open a link to https:\/\/example\.com, because the person chose Cancel\./, cancel.stderr);
    assert.doesNotMatch(cancel.stderr, /help|secret/, 'the log names the scheme and host only');
    assert.deepEqual(open.rec.shellOpened, ['https://example.com/help?q=secret'], 'Open: shell.openExternal opens it');
  } finally {
    for (const r of [cancel, open]) fs.rmSync(r.dir, { recursive: true, force: true });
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

test('main.js: in self-test mode an outside link goes to a recorder, never to shell.openExternal, and no real dialog shows', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-desktop-ud-'));
  const self = runMain({ args: ['--self-test=write'], userData: path.join(tmp, 'self'), link: 'https://example.com/help' });
  try {
    assert.equal(self.lines.length, 1, `the self-test ran: ${self.stdout} ${self.stderr}`);
    assert.deepEqual(self.rec.navigations, [{ url: 'https://example.com/help', prevented: true }], 'the link does not load in the window');
    assert.deepEqual(self.rec.shellOpened, [], 'no real browser opens during a self-test');
    assert.deepEqual(self.rec.dialogs, [], 'no real dialog shows during a self-test');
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
  // It stands in for the question too: it keeps each question as the dialog would show it, with
  // when it was asked and answered, and answers Open (true) at once.
  assert.deepEqual(recorder.questions, []);
  const asked = recorder.confirm('https://plannr-selftest.invalid/?link&x=1');
  assert.equal(typeof asked.then, 'function');
  assert.equal(await asked, true);
  assert.equal(recorder.questions.length, 1);
  const [q] = recorder.questions;
  assert.deepEqual({ url: q.url, message: q.message, detail: q.detail, buttons: q.buttons, answer: q.answer },
    { url: 'https://plannr-selftest.invalid/?link&x=1', message: 'Open this link in your browser?', detail: 'https://plannr-selftest.invalid/', buttons: ['Open', 'Cancel'], answer: 'Open' });
  assert.equal(typeof q.at, 'number');
  assert.ok(q.answeredAt >= q.at, 'answered after it was asked');
});

// The recorder answers each question as the step says (2026-12-06): Open (the default) or Cancel, at
// once, or held open until release(), like a person still reading it (the window.open flood step).
test('self-test recorder: each step chooses the answer, Open or Cancel, at once or held until release()', async () => {
  const { linkRecorder } = await importDesktop('self-test.js');
  const recorder = linkRecorder();
  assert.equal(typeof recorder.answerWith, 'function', 'the recorder has answerWith');
  assert.equal(typeof recorder.release, 'function', 'the recorder has release');
  assert.equal(await recorder.confirm('https://plannr-selftest.invalid/?a'), true, 'Open by default');
  recorder.answerWith('Cancel');
  assert.equal(await recorder.confirm('https://plannr-selftest.invalid/?b'), false, 'Cancel');
  recorder.answerWith('Open');
  assert.equal(await recorder.confirm('https://plannr-selftest.invalid/?c'), true, 'Open again');
  assert.deepEqual(recorder.questions.map((q) => [q.url, q.answer]), [
    ['https://plannr-selftest.invalid/?a', 'Open'],
    ['https://plannr-selftest.invalid/?b', 'Cancel'],
    ['https://plannr-selftest.invalid/?c', 'Open'],
  ]);
  // Held: no answer until release(); the answer is the one set when the question was asked.
  recorder.answerWith('Cancel', { hold: true });
  let answered = null;
  const held = recorder.confirm('https://plannr-selftest.invalid/?d').then((a) => { answered = a; });
  recorder.answerWith('Open');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, null, 'a held question has no answer yet');
  assert.equal(recorder.questions[3].answeredAt, null);
  assert.equal(await recorder.confirm('https://plannr-selftest.invalid/?e'), true, 'a later question is not held');
  recorder.release();
  await held;
  assert.equal(answered, false, 'release() answers the held question as it was set: Cancel');
  assert.equal(recorder.questions[3].answer, 'Cancel');
  assert.equal(typeof recorder.questions[3].answeredAt, 'number');
  for (const bad of ['open', 'cancel', true, undefined]) assert.throws(() => recorder.answerWith(bad), /Open.*Cancel/, String(bad));
  assert.deepEqual(recorder.opened, [], 'answering opens nothing by itself');
});

// The steps of a self-test run, in order, as self-test.js lists them (the write-only and
// verify-only steps both included). 2026-12-06: the mailto: step is dropped (the owner's decision;
// test/desktop-links.test.js still proves that mailto: is blocked), the no-click steps now expect a
// question, a click answered Cancel has its own step, and the window.open flood step expects one
// question.
test('self-test steps: the list, which ones go on after a failure, and no mailto: step', () => {
  const src = fs.readFileSync(path.join(DESKTOP, 'self-test.js'), 'utf8');
  const steps = [...src.matchAll(/await step\('([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(steps, [
    'page-ready', 'window-shown', 'no-node-in-page', 'preload-is-only-plannrDesktop', 'web-preferences',
    'page-request-outside-blocked', 'link-recorder-in-place',
    'link-https-goes-outside', 'link-https-cancel-opens-nothing', 'link-https-enter-goes-outside',
    'window-open-https-goes-outside', 'link-https-middle-click-goes-outside', 'link-target-blank-goes-outside',
    'link-file-blocked', 'form-post-goes-outside', 'form-get-goes-outside',
    'no-click-meta-refresh-asks', 'no-click-script-location-asks', 'no-click-script-link-click-asks',
    'no-click-script-form-submit-asks', 'no-click-script-window-open-asks',
    'window-open-flood-asks-once', 'double-click-opens-one-outside-link',
    'iframe-outside-not-loaded', 'webview-tag-inert', 'redirect-outside-blocked', 'own-page-button-opens-in-app',
    'open-cash-inflow',
    'add-entry', 'edit-entry', 'edit-shows', 'marker', // write
    'marker', 'edited-entry-after-restart', // verify
    'own-page-anchor-opens-in-app', 'request-filter-cancels-outside',
  ]);
  const goOn = [...src.matchAll(/await step\('([^']+)'[^\n]*\{ goOn: true \}\);/g)].map((m) => m[1]);
  assert.deepEqual(goOn, [
    'no-click-meta-refresh-asks', 'no-click-script-location-asks', 'no-click-script-link-click-asks',
    'no-click-script-form-submit-asks', 'no-click-script-window-open-asks',
    'window-open-flood-asks-once', 'double-click-opens-one-outside-link',
  ]);
  const code = src.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /mailto/i, 'no mailto: step and no mailto: address in the self-test');
});

// The desktop docs say what the link rules and the self-test do now (pull request #10): both owner
// decisions word for word, once in each file; the question as security.js asks it; every link step
// of the self-test by its name, and none that is gone; what is not verified; and nothing left of the
// 1 s rule. The 2026-12-06 decision itself names the 1-second rule, so the last check leaves it out.
const DECISION_2026_11_28 = "links with credentials stay blocked; http and https links ALWAYS open in the system browser, never in the app window; Plannr's own pages stay in the window; block everything else.";
const DECISION_2026_12_06 = 'Replace the 1-second rule with a confirmation dialog: "Open this link in your browser?" Keep the double-click protection. Drop the mailto: self-test step. Stays a draft.';
const GONE_STEPS = [
  'link-mailto-blocked', 'one-click-opens-one-outside-link', 'no-click-meta-refresh-blocked', 'no-click-script-location-blocked',
  'no-click-script-link-click-blocked', 'no-click-script-form-submit-blocked', 'no-click-script-window-open-blocked',
];
const OLD_RULE = [/USER_INPUT_MS/, /heuristic/i, /one second/i, /\b1 s\b/, /1-second/i, /just clicked/i, /just before/i,
  /in that second/i, /last second/i, /more than a second/i, /a second later/i];
test('desktop docs: both owner decisions once, the question, the steps, what is not verified, nothing left of the 1 s rule', async () => {
  const { OPEN_QUESTION } = await importDesktop('security.js');
  const flat = (s) => s.replace(/\s+/g, ' ');
  const times = (text, part) => text.split(part).length - 1;
  const readmeText = fs.readFileSync(path.join(DESKTOP, 'README.md'), 'utf8');
  const readme = flat(readmeText);
  const notYet = flat(readmeText.split('\n## What does not work yet')[1].split('\n## ')[0]);
  const planText = fs.readFileSync(path.join(ROOT, 'docs', 'cross-platform-plan.md'), 'utf8');
  const rows = planText.split(/\r?\n/).filter((l) => l.startsWith('| Navigation |'));
  assert.equal(rows.length, 1, 'docs/cross-platform-plan.md has one Navigation row');
  const navigation = flat(rows[0]);
  // [file, the whole file, the part about links, the part that says what is not verified]
  for (const [file, whole, part, unverified] of [
    ['desktop/README.md', readme, readme, notYet],
    ['docs/cross-platform-plan.md', flat(planText), navigation, navigation],
  ]) {
    assert.equal(times(whole, DECISION_2026_11_28), 1, `${file}: the 2026-11-28 decision, word for word, once`);
    assert.equal(times(whole, DECISION_2026_12_06), 1, `${file}: the 2026-12-06 decision, word for word, once`);
    assert.ok(part.includes(DECISION_2026_11_28) && part.includes(DECISION_2026_12_06), `${file}: both decisions where the links are`);
    const rest = part.replace(DECISION_2026_12_06, '');
    assert.ok(rest.includes(`"${OPEN_QUESTION}"`), `${file}: the question, as security.js asks it`);
    for (const said of [/Open and Cancel/, /Cancel is the default/, /Escape/, /one question at a time/i, /a double-click asks once/i]) {
      assert.match(rest, said, `${file}: how the question works`);
    }
    // The question cuts only the path, never the host, which says where the link really goes.
    assert.match(rest, /the host is never cut/i, `${file}: the question never cuts the host`);
    assert.doesNotMatch(rest, /longer than 200 characters is cut|cut to 200 characters/, `${file}: not "the whole address is cut at 200 characters"`);
    // One question at a time holds only while the question is open: a script that keeps calling
    // window.open gets a new question after every answer.
    assert.match(rest, /a burst of `window\.open` calls gives one question; a script that keeps calling asks again after each answer/,
      `${file}: a burst gives one question, a script that keeps calling asks again`);
    assert.doesNotMatch(rest, /again and again gives one question|a `window\.open` flood gives one question/, `${file}: not "a script that keeps calling gives one question"`);
    for (const said of [/real mouse/, /macOS/, /Linux/, /screen readers?/, /touch/]) {
      assert.match(unverified, said, `${file}: says it is not verified`);
    }
    for (const old of OLD_RULE) assert.doesNotMatch(rest, old, `${file}: nothing left of the 1 s rule`);
    for (const name of GONE_STEPS) assert.ok(!whole.includes(name), `${file}: no step ${name}`);
  }
  const steps = [...fs.readFileSync(path.join(DESKTOP, 'self-test.js'), 'utf8').matchAll(/await step\('([^']+)'/g)].map((m) => m[1]);
  const linkSteps = [...steps.slice(steps.indexOf('link-https-goes-outside'), steps.indexOf('own-page-button-opens-in-app') + 1), 'own-page-anchor-opens-in-app'];
  assert.equal(linkSteps.length, 21);
  for (const name of linkSteps) assert.ok(readme.includes(`\`${name}\``), `desktop/README.md names the step ${name}`);
  // The list (the test above) has two verify-only and four write-only steps.
  assert.ok(readme.includes(`write ${steps.length - 2} steps, verify ${steps.length - 4} steps`), 'desktop/README.md: the step counts');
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
// lockDownContents), a recorder in place of openExternal, and in place of the dialog a recorder that
// answers Open at once, as the self-test's does. A click sends its button down and up at once, as
// sendInputEvent does (before-mouse-event, numbered as the step numbers it). The page follows the
// placed link after the delays (ms) that click's entry in `clicks` lists, one navigation per delay;
// an empty entry: that click made no navigation. With `planted`, the link rules never see a click's
// number, as if every click of a run were a new press (the bug fixed 2026-12-04).
const DC_HOME = 'app://plannr/home.html';
const DC_URL = 'https://plannr-selftest.invalid/?double-click-link';
const DC_WHY = 'Plannr: blocked a link to https://plannr-selftest.invalid, because a double-click, triple-click or held Enter asks only once';
const DC_QUIET_MS = 1300; // self-test.js QUIET_MS
async function doubleClickRun({ clicks, planted = false }) {
  const { doubleClickStep } = await importDesktop('self-test.js');
  const { lockDownContents } = await importDesktop('security.js');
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
  const questions = [];
  const confirmOpen = async (u) => { questions.push({ url: u, at: t, answeredAt: t }); return true; };
  lockDownContents(gate, { openExternal: async (u) => { opened.push(u); }, confirmOpen, log: (m) => logged.push(m) });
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
    noRecentInput: async () => { const left = lastInput + DC_QUIET_MS - t; if (left > 0) await sleep(left); },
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
    seen: { navigations, opened, logged, inputs, questions },
    windowUrl: () => DC_HOME,
    newWindows: () => 0,
  };
  const r = await doubleClickStep(io, { url: DC_URL, why: DC_WHY, home: DC_HOME });
  await sleep(10000); // anything still on its way arrives
  return { ...r, opened, logged, navigations, questions, clicksSent: clickNo };
}

test('self-test double-click step: one try when the double-click asks once and opens the link once', async () => {
  const r = await doubleClickRun({ clicks: [[30], [30]] });
  assert.equal(r.ok, true, JSON.stringify(r.detail));
  assert.equal(r.detail.tries.length, 1);
  assert.equal(r.questions.length, 1);
  assert.equal(r.opened.length, 1);
  assert.equal(r.logged.length, 1);
});

test('self-test double-click step: a link the double-click asks about and opens twice fails on the first try', async () => {
  const r = await doubleClickRun({ clicks: [[30], [30]], planted: true });
  assert.equal(r.ok, false);
  assert.equal(r.detail.tries.length, 1);
  assert.equal(r.questions.length, 2, 'the planted link rules asked twice');
  assert.equal(r.opened.length, 2, 'the planted link rules opened it twice');
});

// The question still open when the second click's navigation comes: then one question at a time
// stops it, whatever the double-click rule does, so the try proves nothing and is tried again. Here
// the stand-in dialog of the first try is answered only 600 ms after it was asked.
test('self-test double-click step: a try whose second navigation came while its question was open is tried again', async () => {
  const { doubleClickStep } = await importDesktop('self-test.js');
  const seen = { navigations: [], opened: [], logged: [], inputs: [], questions: [] };
  let t = 0;
  let tryNo = 0;
  const io = {
    place: async () => ({ ok: true, detail: { at: { x: 1, y: 1 } } }),
    click: (_at, clickCount) => {
      if (clickCount === 1) tryNo += 1;
      const address = `${DC_URL}&try=${tryNo}`;
      seen.navigations.push({ url: address, prevented: true, at: t + 30 });
      if (clickCount === 1) {
        seen.questions.push({ url: address, at: t + 30, answeredAt: t + 30 + (tryNo === 1 ? 600 : 0) });
        seen.opened.push(address);
      } else {
        seen.logged.push(`${DC_WHY}.`);
      }
    },
    samePage: async () => ({ ok: true, detail: {} }),
    noRecentInput: async () => {},
    sleep: async (ms) => { t += ms; },
    waitUntil: async (check) => check() || null,
    now: () => t,
    seen,
    windowUrl: () => DC_HOME,
    newWindows: () => 0,
  };
  const r = await doubleClickStep(io, { url: DC_URL, why: DC_WHY, home: DC_HOME });
  assert.equal(r.ok, true, JSON.stringify(r.detail));
  assert.equal(r.detail.tries.length, 2);
  assert.equal(r.detail.tries[0].verdict, 'inconclusive');
  assert.match(r.detail.tries[0].reason, /before its question was answered/);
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

// 2026-12-05 review: a try's late navigation must never count as a later try's. Until 2026-12-06 a
// second navigation 1.6 s late proved nothing (no rule would open it after the 1 s window), so the
// step tried again, and every try clicks its own address so the late one could not be taken for the
// next try's. With the question there is no time window: a second navigation 1.6 s late still shows
// what the double-click rule does, so the first try decides (the planted rules ask again and open
// the link twice). A second navigation later than the try waits for (5 s) proves nothing, and when
// it then comes during the next try, it fails that try: it is never counted as that try's.
test("self-test double-click step: a late second navigation decides its own try, and is never counted as a later try's", async () => {
  const clicks = [[30], [1600], [250], [], [30], [30]];
  const planted = await doubleClickRun({ clicks, planted: true });
  assert.equal(planted.ok, false, `the planted link rules must fail: ${JSON.stringify(planted.detail)}`);
  assert.equal(planted.detail.tries.length, 1);
  assert.match(planted.detail.tries[0].reason, /recorded more than once/);
  const fine = await doubleClickRun({ clicks });
  assert.equal(fine.ok, true, JSON.stringify(fine.detail));
  assert.equal(fine.detail.tries.length, 1);

  const later = [[30], [5600], [30], [30], [30], [30]];
  for (const run of [await doubleClickRun({ clicks: later }), await doubleClickRun({ clicks: later, planted: true })]) {
    assert.equal(run.ok, false, JSON.stringify(run.detail));
    assert.equal(run.detail.tries.length, 2);
    assert.match(run.detail.tries[0].reason, /did not reach the link rules within 5 s/);
    assert.match(run.detail.tries[1].reason, /a navigation to an address other than this try's came during it/);
    assert.deepEqual(run.detail.tries.map((x) => x.address), [1, 2].map((n) => `${DC_URL}&try=${n}`), 'each try clicks its own address');
  }
});

// Until 2026-12-06 a try whose first navigation came after its second click proved nothing: the
// second click's press could have been the one that navigation used up. With the question it
// decides: the double-click rule holds whichever navigation comes first, and the planted rules ask
// again (the second click starts a new run) and open the link twice.
test('self-test double-click step: a try whose first navigation came after the second click still decides', async () => {
  const clicks = [[500], [30], [30], [30]];
  const planted = await doubleClickRun({ clicks, planted: true });
  assert.equal(planted.ok, false, `the planted link rules must fail: ${JSON.stringify(planted.detail)}`);
  assert.equal(planted.detail.tries.length, 1);
  const fine = await doubleClickRun({ clicks });
  assert.equal(fine.ok, true, JSON.stringify(fine.detail));
  assert.equal(fine.detail.tries.length, 1);
  assert.equal(fine.detail.tries[0].firstNavigationBeforeSecondClick, false);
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
