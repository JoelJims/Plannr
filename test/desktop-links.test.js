// The desktop trial's link rules (desktop/security.js: linkAction and lockDownContents). The owner's
// decision (2026-11-28): links to Plannr's own pages (app://plannr/...) stay in the app; http and
// https links open in the system browser, never inside the app; everything else is blocked. And
// (2026-12-06): before an http(s) link goes to the system browser, a dialog asks "Open this link in
// your browser?"; a double-click still asks once.
// These tests run WITHOUT Electron: the window's contents, the question and the system browser are
// recording stand-ins. The real window is checked by the self-test (`node desktop/smoke.js`).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const importSecurity = () => import(pathToFileURL(path.join(__dirname, '..', 'desktop', 'security.js')).href);

const OWN = [
  'app://plannr/home.html',
  'app://plannr/cash-flow.html',
  'app://plannr/cash-inflow.html?from=home#list',
  'app://plannr/',
  'app://plannr/api/cash-in',
];
const OUTSIDE = [
  'https://example.com/',
  'https://example.com/help?q=plannr#top',
  'http://example.com/page',
  'https://example.com:8443/x',
  'https://xn--80ak6aa92e.com/',
  // ALWAYS the system browser, whatever the host: a local address too, and any letter case.
  'http://localhost:3000/', 'http://127.0.0.1/', 'https://[::1]/', 'HTTPS://EXAMPLE.COM/',
];
const BLOCKED = [
  // Another app: host, a port, a user name, no host, another scheme that only looks alike.
  'app://plannr.evil/home.html', 'app://other/home.html', 'app://plannr:8080/home.html',
  'app://user@plannr/home.html', 'app://user:pw@plannr/', 'app:///home.html', 'app:home.html',
  'app://evil.example/?app://plannr/', 'appx://plannr/home.html', 'app2://plannr/',
  // Local files and pages made from script or data.
  'file:///etc/passwd', 'file://server/share/x', 'FILE:///x', 'javascript:alert(1)', 'JavaScript:alert(1)',
  'data:text/html,<b>x</b>', 'blob:app://plannr/0b1c2d3e', 'about:blank', 'about:srcdoc', 'vbscript:x',
  'filesystem:app://plannr/temporary/x', 'chrome-error://chromewebdata/', 'chrome-extension://abcdefghijklmnop/x',
  // Other programs and protocols.
  'mailto:someone@example.com', 'tel:+911234567890', 'sms:123', 'ftp://example.com/x', 'ws://example.com/',
  'wss://example.com/', 'chrome://settings', 'devtools://devtools/', 'smb://server/share', 'ms-settings:privacy',
  'intent://x#Intent;end', 'view-source:https://example.com/',
  // A user name or password in an http(s) link (https://plannr@evil.example/ goes to evil.example).
  'https://user:pass@example.com/', 'https://user@example.com/', 'http://plannr@evil.example/', 'https://:pw@example.com/',
  // Not a valid absolute URL, or one with spaces or control characters in it.
  '', 'not a url', '/cash-flow.html', 'cash-flow.html', '//example.com/', 'https://', 'http://[::1', 'https://exa mple.com/',
  ' https://example.com/', 'https://example.com/\n', 'https://exa\tmple.com/', 'java\nscript:alert(1)', 'https://example.com/\u0000',
  null, undefined, 42, {}, ['https://example.com/'],
];

test('linkAction: own pages stay in the app, http(s) goes to the system browser, everything else is blocked', async () => {
  const { linkAction } = await importSecurity();
  assert.equal(typeof linkAction, 'function', 'security.js exports linkAction');
  for (const url of OWN) assert.equal(linkAction(url), 'app', `own page: ${url}`);
  for (const url of OUTSIDE) assert.equal(linkAction(url), 'external', `outside link: ${url}`);
  for (const url of BLOCKED) assert.equal(linkAction(url), 'block', `blocked: ${JSON.stringify(url)}`);
});

// Electron's navigation event (Electron 45, node_modules/electron/electron.d.ts:
// WebContentsWillNavigateEventParams and its siblings): the URL and isMainFrame are on the event;
// the arguments after it are deprecated copies.
const navEvent = (url, { isMainFrame = true } = {}) => {
  const e = { url, isMainFrame, isSameDocument: false, frame: null, initiator: null, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
  return e;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

// The window's contents, as far as lockDownContents uses them. It records every listener (like an
// EventEmitter, several per event) and calls them the way Electron 45 does; the order was checked in
// a real window:
//   - a navigation the page starts (a link, location.href, a form, <meta refresh>, history.forward()):
//     'will-frame-navigate' for any frame, then, for the main frame only and unless stopped,
//     'will-navigate'. Electron sends neither for webContents.loadURL;
//   - a server redirect, in any frame and for any navigation (loadURL too): 'will-redirect';
//   - window.open, target="_blank" and a form with target="_blank": the window-open handler, and
//     'did-create-window' only when it answers allow;
//   - a <webview> about to attach: 'will-attach-webview' (preventDefault destroys it);
//   - real input (the OS's mouse and keyboard, or webContents.sendInputEvent), before the page gets
//     it: 'before-mouse-event' (electron.d.ts:17100) or 'before-input-event' (:17070, keys:
//     keyDown and keyUp only), then 'input-event' (:18167). A page's own script (el.click(),
//     location.href, form.submit(), window.open, <meta refresh>) makes none of these.
function fakeWindow() {
  const w = { destroyed: false, closed: false };
  w.destroy = () => { w.destroyed = true; };
  w.close = () => { w.closed = true; };
  return w;
}
function fakeContents() {
  const listeners = {};
  const c = { listeners, openHandler: null, loaded: [] };
  c.on = (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); return c; };
  c.emit = (event, ...args) => { for (const fn of listeners[event] || []) fn(...args); };
  // handlers[event]: one function that calls every listener of that event (undefined if none).
  c.handlers = new Proxy({}, { get: (_t, event) => (listeners[event] ? (...args) => c.emit(event, ...args) : undefined) });
  c.setWindowOpenHandler = (fn) => { c.openHandler = fn; };
  c.loadURL = async (url) => { c.loaded.push(url); };
  c.pageNavigates = (url, { mainFrame = true } = {}) => {
    const frameEvent = navEvent(url, { isMainFrame: mainFrame });
    c.emit('will-frame-navigate', frameEvent);
    if (frameEvent.defaultPrevented) return 'stopped';
    if (!mainFrame) return 'goes ahead';
    const e = navEvent(url);
    c.emit('will-navigate', e, url, false, true, 1, 1);
    return e.defaultPrevented ? 'stopped' : 'goes ahead';
  };
  c.redirects = (url, { mainFrame = true } = {}) => {
    const e = navEvent(url, { isMainFrame: mainFrame });
    c.emit('will-redirect', e, url, false, mainFrame, 1, 1);
    return e.defaultPrevented ? 'stopped' : 'goes ahead';
  };
  c.windowOpen = (details) => {
    const answer = c.openHandler(details);
    if (!answer || answer.action !== 'allow') return { answer, window: null };
    const window = fakeWindow();
    c.emit('did-create-window', window, { url: details.url, frameName: details.frameName || '', options: {}, disposition: details.disposition });
    return { answer, window };
  };
  c.attachWebview = (params) => {
    const e = navEvent(undefined);
    const webPreferences = {};
    c.emit('will-attach-webview', e, webPreferences, params);
    return e.defaultPrevented ? 'destroyed' : 'attached';
  };
  const inputEvent = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
  // One mouse event (type, button) as the main process sees it. clickCount is the click's place in
  // a run of quick clicks on one spot: 1, then 2 for a double-click's second click and 3 for a
  // triple-click's third, on the button down and its button up alike (as in a real Electron 45
  // window, 2026-12-04).
  c.mouse = (type, button = 'left', clickCount = 1) => {
    c.emit('before-mouse-event', inputEvent(), { type, button, x: 20, y: 20, clickCount, modifiers: [] });
    c.emit('input-event', inputEvent(), { type, modifiers: [] });
  };
  c.click = (button = 'left', clickCount = 1) => { c.mouse('mouseDown', button, clickCount); c.mouse('mouseUp', button, clickCount); };
  // One key event: Electron reports a raw key down as 'keyDown' in before-input-event. A key held
  // down sends more key downs, with isAutoRepeat true (checked in a real window, 2026-11-29).
  c.key = (key, type = 'keyDown', code = key === ' ' ? 'Space' : key, isAutoRepeat = false) => {
    c.emit('before-input-event', inputEvent(), { type, key, code, isAutoRepeat, isComposing: false, shift: false, control: false, alt: false, meta: false, location: 0, modifiers: isAutoRepeat ? ['isautorepeat'] : [] });
    c.emit('input-event', inputEvent(), { type: type === 'keyDown' ? 'rawKeyDown' : type, modifiers: [] });
  };
  c.press = (key) => { c.key(key, 'keyDown'); c.key(key, 'keyUp'); };
  c.repeat = (key) => c.key(key, 'keyDown', undefined, true);
  return c;
}

// The question, as a stand-in for main.js's dialog ("Open this link in your browser?", Open or
// Cancel). It records every address it is asked about. By default it answers Open at once (a
// resolved promise, so the question is closed again before the next input or navigation comes);
// `answer` gives another answer (only true means Open). With `hold`, each question stays open until
// the test answers it with open(), cancel() or answer(value), like a person who is still reading it.
function fakeQuestion(options = {}) {
  const answer = 'answer' in options ? options.answer : true; // also an answer of undefined
  const hold = options.hold === true;
  const q = { asked: [], waiting: [] };
  q.confirmOpen = (url) => {
    q.asked.push(url);
    if (!hold) return Promise.resolve(answer);
    return new Promise((resolve) => { q.waiting.push(resolve); });
  };
  q.answer = (value) => {
    const resolve = q.waiting.shift();
    assert.equal(typeof resolve, 'function', 'a question is open');
    resolve(value);
  };
  q.open = () => q.answer(true);
  q.cancel = () => q.answer(false);
  return q;
}

function lockedDown(lockDownContents, { openExternal, log, question = fakeQuestion(), windowGone } = {}) {
  const contents = fakeContents();
  const opened = [];
  const logged = [];
  lockDownContents(contents, {
    openExternal: openExternal || ((url) => { opened.push(url); return Promise.resolve(); }),
    confirmOpen: question.confirmOpen,
    log: log || ((message) => { logged.push(String(message)); }),
    ...(windowGone ? { windowGone } : {}),
  });
  return { contents, opened, logged, question };
}

// The log lines of the question (security.js), for an address on example.com.
const LINE = {
  oneAtATime: (way) => `Plannr: blocked ${way} to https://example.com, because only one question is asked at a time.`,
  runAsked: (way) => `Plannr: blocked ${way} to https://example.com, because a double-click, triple-click or held Enter asks only once.`,
  cancelled: (way) => `Plannr: did not open ${way} to https://example.com, because the person chose Cancel.`,
  noQuestion: (way) => `Plannr: did not open ${way} to https://example.com, because the question could not be asked.`,
  gone: (way) => `Plannr: did not open ${way} to https://example.com, because the window is gone.`,
};

test('the question: "Open this link in your browser?", Open or Cancel, Cancel the default and the answer to Escape; the address shown is short', async () => {
  const { openQuestion, OPEN_QUESTION } = await importSecurity();
  assert.equal(OPEN_QUESTION, 'Open this link in your browser?', 'the owner\'s words, exactly');
  assert.equal(typeof openQuestion, 'function', 'security.js exports openQuestion (main.js passes it to dialog.showMessageBox)');
  assert.deepEqual(openQuestion('https://example.com/help?q=secret#top'), {
    type: 'question',
    message: 'Open this link in your browser?',
    detail: 'https://example.com/help',
    buttons: ['Open', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  // The detail: the scheme, the host (with any port; a name in other letters as Chromium spells it,
  // xn--...) and the path. Never the query or fragment, which can hold a password or personal data.
  assert.equal(openQuestion('HTTPS://EXAMPLE.COM:8443/A/b?x=1').detail, 'https://example.com:8443/A/b');
  assert.equal(openQuestion('http://example.com').detail, 'http://example.com/');
  assert.equal(openQuestion('https://b\u00fccher.example/x').detail, 'https://xn--bcher-kva.example/x');
  // At most 200 characters: a longer address is cut, and ends in an ellipsis.
  const base = 'https://example.com/';
  assert.equal(openQuestion(`${base}${'a'.repeat(200 - base.length)}`).detail, `${base}${'a'.repeat(200 - base.length)}`, 'exactly 200: not cut');
  const cut = openQuestion(`${base}${'a'.repeat(400)}?q=secret`).detail;
  assert.equal(cut.length, 200);
  assert.equal(cut, `${base}${'a'.repeat(199 - base.length)}\u2026`);
  assert.doesNotMatch(cut, /secret/);
});

// The host says where the link really goes, so the question never cuts it, however long it is: only
// the path is cut (2026-12-09: a host of 216 characters ending in evil.example lost evil.example when
// the whole address was cut at 200 characters). URL hosts may be that long (each part up to 63
// characters), and linkAction lets them through.
test('the question never cuts the host: a host longer than 200 characters shows in full, ending in its real domain', async () => {
  const { openQuestion, linkAction } = await importSecurity();
  const longHost = `${'plannr-help.'.repeat(17)}evil.example`;
  assert.equal(longHost.length, 216);
  const hostOf = (detail) => detail.split('/')[2];
  for (const [url, detail] of [
    [`https://${longHost}/`, `https://${longHost}/`],
    [`https://${longHost}`, `https://${longHost}/`],
    [`https://${longHost}/account/login?next=secret`, `https://${longHost}/\u2026`],
    [`https://${longHost}:8443/x`, `https://${longHost}:8443/\u2026`],
  ]) {
    assert.equal(linkAction(url), 'external', url);
    const shown = openQuestion(url).detail;
    assert.equal(shown, detail, url);
    assert.ok(shown.includes(longHost), `${url}: the full host`);
    assert.ok(hostOf(shown).replace(/:\d+$/, '').endsWith('evil.example'), `${url}: the host part ends with the real domain`);
    assert.doesNotMatch(shown, /secret|account/, url);
  }
  // A host just under the limit: the host in full, and the path cut so the whole stays at 200.
  const host = `${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(50)}.example`;
  const near = openQuestion(`http://${host}/${'p'.repeat(100)}`).detail;
  assert.equal(hostOf(near), host);
  assert.equal(near.length, 200);
  assert.equal(near, `http://${host}/${'p'.repeat(200 - `http://${host}/`.length - 1)}\u2026`);
});

// will-redirect has its own rule (below): a redirect is never opened outside.
for (const event of ['will-navigate']) {
  test(`${event}: an own page goes ahead; http(s) is stopped, asked about and opened outside; anything else is stopped and not opened`, async () => {
    const { lockDownContents } = await importSecurity();
    const { contents, opened, question } = lockedDown(lockDownContents);
    const handler = contents.handlers[event];
    assert.equal(typeof handler, 'function', `a ${event} handler is set`);

    for (const url of ['app://plannr/cash-flow.html', 'app://plannr/home.html']) {
      const e = navEvent(url);
      handler(e, url);
      assert.equal(e.defaultPrevented, false, `${url} opens in the app window`);
    }
    assert.deepEqual(opened, [], 'an own page never goes to the system browser');
    assert.deepEqual(question.asked, [], 'an own page is never asked about');

    for (const url of ['https://example.com/help?q=1', 'http://example.com/page']) {
      const e = navEvent(url);
      contents.click(); // a person clicked it
      handler(e); // the current form: the URL only on the event
      assert.equal(e.defaultPrevented, true, `${url} does not load inside the app`);
      await settle();
      assert.deepEqual(question.asked.splice(0), [url], `${url} is asked about once, exactly as given`);
      assert.deepEqual(opened.splice(0), [url], `${url} goes to the system browser after Open, exactly as given`);
    }

    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:someone@example.com', 'tel:+911234567890',
      'data:text/html,x', 'blob:app://plannr/1', 'ftp://example.com/', 'ws://example.com/', 'app://plannr.evil/home.html',
      'app://other/', 'https://user:pass@example.com/', 'not a url']) {
      const e = navEvent(url);
      handler(e, url);
      assert.equal(e.defaultPrevented, true, `${url} is stopped`);
    }
    await settle();
    assert.deepEqual(opened, [], 'nothing blocked reaches the system browser');
    assert.deepEqual(question.asked, [], 'nothing blocked is asked about (a link with a password neither)');
    assert.deepEqual(contents.loaded, [], 'the handler never loads anything itself');
  });
}

test('will-redirect: an own page goes ahead; anything else is stopped and logged, never asked about or opened outside', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['will-redirect'], 'function', 'a will-redirect handler is set');
  for (const mainFrame of [true, false]) {
    assert.equal(contents.redirects('app://plannr/cash-flow.html', { mainFrame }), 'goes ahead', `own page (main frame: ${mainFrame})`);
  }
  assert.deepEqual(logged, []);

  // A redirect to an outside site, in the main frame (after a click, or a webContents.loadURL that
  // nobody clicked, such as the first page at start-up) or in a frame: stopped, NOT opened in the
  // system browser, logged with why.
  const outside = ['https://example.com/help?q=1', 'http://example.com/page'];
  for (const mainFrame of [true, false]) {
    contents.click();
    for (const url of outside) assert.equal(contents.redirects(url, { mainFrame }), 'stopped', `${url} (main frame: ${mainFrame})`);
  }
  const other = ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:someone@example.com', 'data:text/html,x',
    'ftp://example.com/', 'app://plannr.evil/home.html', 'app://other/', 'https://user:pass@example.com/', 'not a url'];
  for (const url of other) assert.equal(contents.redirects(url), 'stopped', url);
  await settle();
  assert.deepEqual(opened, [], 'a redirect never opens the system browser');
  assert.deepEqual(question.asked, [], 'a redirect is never asked about');
  assert.deepEqual(contents.loaded, [], 'the handler never loads anything itself');
  assert.equal(logged.length, 2 * outside.length + other.length, logged.join('\n'));
  assert.match(logged[0], /^Plannr: blocked a redirect to https:\/\/example\.com, because a redirect is not a link anyone clicked, so it is not opened in the system browser\.$/);
  assert.match(logged[1], /^Plannr: blocked a redirect to http:\/\/example\.com, because a redirect is not a link/);
  assert.match(logged[4], /^Plannr: blocked a redirect to file:, because file: addresses are never opened\.$/);
  assert.match(logged[11], /^Plannr: blocked a redirect to https:\/\/example\.com, because it has a user name or password in it\.$/);
  for (const line of logged) assert.doesNotMatch(line, /help|q=1|\/page|passwd|alert|someone|pass@/, line);

  // The URL is on the event; the deprecated second argument counts only when the event has none.
  const e = { defaultPrevented: false, preventDefault() { e.defaultPrevented = true; } };
  contents.emit('will-redirect', e, 'https://example.com/');
  assert.equal(e.defaultPrevented, true);
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(question.asked, []);
});

test('will-frame-navigate: a sub-frame loads only own pages; anything else is stopped, logged, never asked about or opened outside', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['will-frame-navigate'], 'function', 'a will-frame-navigate handler is set');

  // An own page may load in a frame (as far as the link rules go).
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html', { mainFrame: false }), 'goes ahead');
  assert.deepEqual(logged, []);

  // http(s) in a sub-frame (an <iframe src>, a frame's own link or location, a form or
  // window.open aimed at a frame's name): stopped, and NOT opened in the system browser or asked
  // about, because nobody clicked it; logged with why.
  const outside = ['https://example.com/', 'http://example.com/embed?x=1', 'https://plannr-selftest.invalid/?iframe'];
  contents.click();
  for (const url of outside) assert.equal(contents.pageNavigates(url, { mainFrame: false }), 'stopped', url);
  // Everything else in a sub-frame is stopped too.
  const other = ['file:///C:/x', 'data:text/html,x', 'javascript:alert(1)', 'about:blank', 'blob:app://plannr/1',
    'mailto:someone@example.com', 'app://other/', 'app://plannr:8080/', 'https://user:pw@example.com/', 'not a url'];
  for (const url of other) assert.equal(contents.pageNavigates(url, { mainFrame: false }), 'stopped', url);
  await settle();
  assert.deepEqual(opened, [], 'a sub-frame never opens the system browser');
  assert.deepEqual(question.asked, [], 'a sub-frame is never asked about');
  assert.deepEqual(contents.loaded, []);
  assert.equal(logged.length, outside.length + other.length, logged.join('\n'));
  assert.match(logged[0], /^Plannr: blocked a frame to https:\/\/example\.com, because a frame may show only Plannr's own pages.*not opened in the system browser/);
  assert.match(logged[3], /^Plannr: blocked a frame to file:, because file: addresses are never opened\.$/);
  assert.match(logged[11], /^Plannr: blocked a frame to https:\/\/example\.com, because it has a user name or password in it\.$/);
  for (const line of logged) assert.doesNotMatch(line, /embed|x=1|iframe|alert|someone|\bpw\b/, line);

  // The main frame is left to will-navigate (Electron sends will-frame-navigate first, then
  // will-navigate): an http(s) link is asked about and opened outside exactly once, an own page
  // goes ahead.
  logged.length = 0;
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/help'), 'stopped');
  assert.equal(contents.pageNavigates('app://plannr/home.html'), 'goes ahead');
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/help'], 'one link, one question');
  assert.deepEqual(opened, ['https://example.com/help'], 'one link, one browser tab');
  assert.deepEqual(logged, []);

  // An event that does not say it is the main frame is taken as a sub-frame: stopped, not opened.
  for (const isMainFrame of [undefined, null, 'yes', 1]) {
    const e = navEvent('https://example.com/');
    if (isMainFrame === undefined) delete e.isMainFrame; else e.isMainFrame = isMainFrame;
    contents.emit('will-frame-navigate', e);
    assert.equal(e.defaultPrevented, true, `isMainFrame ${JSON.stringify(isMainFrame)}`);
  }
  await settle();
  assert.deepEqual(opened, ['https://example.com/help']);
  assert.deepEqual(question.asked, ['https://example.com/help']);
});

test('will-attach-webview: a <webview> never attaches, whatever its address (the wall behind webviewTag: false)', async () => {
  const { lockDownContents, windowOptions } = await importSecurity();
  assert.equal(windowOptions('/x/preload.cjs').webPreferences.webviewTag, false, 'webviewTag stays off');
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['will-attach-webview'], 'function', 'a will-attach-webview handler is set');
  const sources = ['https://example.com/page?x=1', 'app://plannr/home.html', 'file:///C:/x', undefined];
  for (const src of sources) {
    assert.equal(contents.attachWebview(src === undefined ? {} : { src }), 'destroyed', String(src));
  }
  await settle();
  assert.deepEqual(opened, [], 'a <webview> address is never opened outside');
  assert.deepEqual(question.asked, [], 'a <webview> address is never asked about');
  assert.deepEqual(contents.loaded, []);
  assert.equal(logged.length, sources.length, logged.join('\n'));
  assert.match(logged[0], /^Plannr: blocked a <webview> to https:\/\/example\.com, because the app never shows a <webview> \(webviewTag is off\)\.$/);
  assert.match(logged[1], /^Plannr: blocked a <webview> to app:\/\/plannr, because/);
  assert.match(logged[3], /^Plannr: blocked a <webview> to \(not a valid address\), because/);
  for (const line of logged) assert.doesNotMatch(line, /page|x=1|home\.html/, line);
});

test('drag and drop: a file or link dropped on the window never navigates it (navigateOnDragDrop: false, set explicitly)', async () => {
  const { windowOptions } = await importSecurity();
  const p = windowOptions('/x/preload.cjs').webPreferences;
  assert.equal(p.navigateOnDragDrop, false, 'navigateOnDragDrop is set, to false');
  assert.equal(p.webviewTag, false);
});

test('did-create-window: a window made in spite of the deny is destroyed at once and logged', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['did-create-window'], 'function', 'a did-create-window handler is set');
  // The window-open handler always denies, so Electron never makes a window and never sends
  // did-create-window.
  for (const url of ['https://example.com/', 'app://plannr/cash-flow.html', 'mailto:someone@example.com']) {
    const { answer, window } = contents.windowOpen({ url, frameName: 'w', features: 'noopener,width=300', disposition: 'new-window' });
    assert.deepEqual(answer, { action: 'deny' }, url);
    assert.equal(window, null, `no window for ${url}`);
    await settle();
  }
  opened.length = 0;
  logged.length = 0;
  question.asked.length = 0;
  // Should a window be made anyway (an 'allow' in some later code), it does not stay.
  for (const url of ['https://example.com/x?y=1', 'app://plannr/home.html', undefined]) {
    const win = fakeWindow();
    contents.emit('did-create-window', win, { url, frameName: '', options: {}, disposition: 'new-window' });
    assert.equal(win.destroyed, true, `the window for ${url} is destroyed`);
  }
  // A window that cannot be destroyed (already gone) does not break the handler.
  const gone = fakeWindow();
  gone.destroy = () => { throw new Error('Object has been destroyed'); };
  assert.doesNotThrow(() => contents.emit('did-create-window', gone, { url: 'https://example.com/' }));
  await settle();
  assert.deepEqual(opened, [], 'nothing is opened outside');
  assert.deepEqual(question.asked, [], 'nothing is asked about');
  assert.equal(logged.length, 4, logged.join('\n'));
  assert.match(logged[0], /^Plannr: blocked a new window to https:\/\/example\.com, because the app is one window \(window\.open is always denied\)\.$/);
  assert.match(logged[1], /^Plannr: blocked a new window to app:\/\/plannr, because/);
  for (const line of logged) assert.doesNotMatch(line, /x\?y=1|home\.html/, line);
});

test('window.open / target=_blank: never a new window; an own page loads in the same window; http(s) is asked about and opened outside', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, question } = lockedDown(lockDownContents);
  assert.equal(typeof contents.openHandler, 'function', 'a window-open handler is set');

  assert.deepEqual(contents.openHandler({ url: 'app://plannr/cash-flow.html', disposition: 'foreground-tab' }), { action: 'deny' });
  await settle();
  assert.deepEqual(contents.loaded, ['app://plannr/cash-flow.html'], 'the own page loads in the same window');
  assert.deepEqual(opened, []);
  assert.deepEqual(question.asked, [], 'an own page is never asked about');

  for (const url of ['https://example.com/help', 'http://example.com/']) {
    contents.click();
    assert.deepEqual(contents.openHandler({ url, disposition: 'new-window' }), { action: 'deny' }, url);
    await settle();
    assert.deepEqual(question.asked.splice(0), [url], `${url} is asked about once`);
    assert.deepEqual(opened.splice(0), [url], `${url} goes to the system browser, exactly as given`);
  }

  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:someone@example.com', 'data:text/html,x',
    'about:blank', 'app://plannr.evil/', 'https://user@example.com/', '']) {
    assert.deepEqual(contents.openHandler({ url, disposition: 'new-window' }), { action: 'deny' }, JSON.stringify(url));
  }
  await settle();
  assert.deepEqual(opened, [], 'nothing blocked reaches the system browser');
  assert.deepEqual(question.asked, [], 'nothing blocked is asked about');
  assert.deepEqual(contents.loaded, ['app://plannr/cash-flow.html'], 'nothing blocked loads in the window');
});

test('window.open: features, noopener, a name, the click disposition and a form POST change nothing', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  // The details Electron 45 passes (HandlerDetails), as a real window gave them: window.open with
  // 'noopener,noreferrer', with a name and size features, without a user gesture, a target="_blank"
  // link (foreground-tab) and a <form method="post" target="_blank"> (postBody set).
  const variants = [
    { frameName: '', features: 'noopener,noreferrer', disposition: 'foreground-tab' },
    { frameName: 'w1', features: 'width=300,height=200', disposition: 'new-window' },
    { frameName: '', features: '', disposition: 'background-tab' },
    { frameName: '', features: '', disposition: 'other' },
    { frameName: '', features: '', disposition: 'foreground-tab', postBody: { data: [{ type: 'rawData', bytes: Buffer.from('q=x') }], contentType: 'application/x-www-form-urlencoded' } },
  ];
  for (const v of variants) {
    const label = JSON.stringify({ ...v, postBody: !!v.postBody });
    contents.click();
    const outside = contents.windowOpen({ url: 'https://example.com/help', referrer: { url: '', policy: 'no-referrer' }, ...v });
    assert.deepEqual(outside.answer, { action: 'deny' }, label);
    assert.equal(outside.window, null, label);
    await settle();
    assert.deepEqual(question.asked.splice(0), ['https://example.com/help'], `http(s) is asked about once: ${label}`);
    assert.deepEqual(opened.splice(0), ['https://example.com/help'], `http(s) opens outside: ${label}`);
    const own = contents.windowOpen({ url: 'app://plannr/cash-flow.html', ...v });
    assert.deepEqual(own.answer, { action: 'deny' }, label);
    const blocked = contents.windowOpen({ url: 'file:///C:/x', ...v });
    assert.deepEqual(blocked.answer, { action: 'deny' }, label);
    const withPassword = contents.windowOpen({ url: 'https://user:pw@example.com/', ...v });
    assert.deepEqual(withPassword.answer, { action: 'deny' }, label);
  }
  await settle();
  assert.deepEqual(opened, [], 'only the http(s) address was opened, once per window.open');
  assert.deepEqual(question.asked, [], 'only the http(s) address was asked about');
  assert.deepEqual(contents.loaded, variants.map(() => 'app://plannr/cash-flow.html'), 'an own page loads in the same window (as a plain GET)');
  assert.equal(logged.length, 2 * variants.length, logged.join('\n'));
});

test('link handlers: a failing system browser does not break the window; openExternal and confirmOpen must be passed', async () => {
  const { lockDownContents } = await importSecurity();
  const realError = console.error;
  const errors = [];
  console.error = (...a) => errors.push(a.join(' '));
  try {
    for (const openExternal of [() => { throw new Error('no browser'); }, () => Promise.reject(new Error('no browser'))]) {
      const { contents, question, logged } = lockedDown(lockDownContents, { openExternal });
      const e = navEvent('https://example.com/');
      contents.click();
      assert.doesNotThrow(() => contents.handlers['will-navigate'](e));
      assert.equal(e.defaultPrevented, true);
      await settle();
      contents.click();
      assert.deepEqual(contents.openHandler({ url: 'https://example.com/' }), { action: 'deny' });
      await settle(); // a rejected openExternal is handled (an unhandled rejection would fail this file)
      assert.equal(question.asked.length, 2, 'a system browser that failed does not stop the next question');
      assert.deepEqual(logged, []);
    }
  } finally {
    console.error = realError;
  }
  assert.equal(errors.length, 4, errors.join('\n'));
  for (const line of errors) assert.match(line, /^Plannr: the link could not be opened in the system browser: no browser$/);
  for (const options of [undefined, {}, { openExternal: 'yes' }]) {
    assert.throws(() => lockDownContents(fakeContents(), options), /openExternal/, JSON.stringify(options));
  }
  for (const confirmOpen of [undefined, 'yes', true]) {
    assert.throws(() => lockDownContents(fakeContents(), { openExternal: () => {}, confirmOpen }), /confirmOpen/, String(confirmOpen));
  }
});

test('a blocked link is logged with why; the log names only the scheme and host, never a password, path or query', async () => {
  const { lockDownContents, describeUrl } = await importSecurity();
  assert.equal(typeof describeUrl, 'function', 'security.js exports describeUrl');
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  assert.equal(contents.pageNavigates('mailto:someone@example.com?subject=hello'), 'stopped');
  assert.equal(contents.pageNavigates('https://user:hunter2@example.com/private/path?token=abc#frag'), 'stopped');
  assert.equal(contents.pageNavigates('file:///C:/Users/someone/notes.txt'), 'stopped');
  assert.equal(contents.pageNavigates('app://plannr.evil/home.html?x=1'), 'stopped');
  assert.equal(contents.pageNavigates('not a url'), 'stopped');
  assert.deepEqual(contents.windowOpen({ url: 'javascript:alert(1)', disposition: 'new-window' }).answer, { action: 'deny' });
  assert.deepEqual(contents.windowOpen({ url: 'https://:hunter2@example.com/x?y=2', disposition: 'new-window' }).answer, { action: 'deny' });
  await settle();
  assert.deepEqual(opened, [], 'nothing blocked is opened');
  assert.deepEqual(question.asked, [], 'nothing blocked is asked about');
  assert.equal(logged.length, 7, logged.join('\n'));
  for (const line of logged) assert.match(line, /^Plannr: blocked /, line);
  assert.match(logged[0], /mailto:.*never opened/);
  assert.match(logged[1], /https:\/\/example\.com\b.*user name or password/);
  assert.match(logged[2], /file:.*never opened/);
  assert.match(logged[3], /app:\/\/plannr\.evil\b.*not one of Plannr's own pages/);
  assert.match(logged[4], /not a valid/);
  assert.match(logged[5], /window\.open.*javascript:/);
  assert.match(logged[6], /window\.open.*https:\/\/example\.com\b.*user name or password/);
  for (const line of logged) {
    assert.doesNotMatch(line, /someone|hunter2|private|token|abc|frag|alert|subject|hello|notes|home\.html|x=1|y=2/, `only the scheme and host: ${line}`);
  }

  // describeUrl: the scheme and host (with its port), nothing else.
  assert.equal(describeUrl('https://user:pw@example.com:8443/a/b?c=d#e'), 'https://example.com:8443');
  assert.equal(describeUrl('mailto:someone@example.com'), 'mailto:');
  assert.equal(describeUrl('file:///C:/x'), 'file:');
  assert.equal(describeUrl('data:text/html,<b>x</b>'), 'data:');
  assert.equal(describeUrl('app://plannr/home.html?x'), 'app://plannr');
  for (const bad of ['not a url', '', null, undefined, 42]) assert.match(describeUrl(bad), /^\(not a valid address\)$/, String(bad));

  // Own pages, and http(s) links answered Open, are not blocked, so they are not logged.
  logged.length = 0;
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html'), 'goes ahead');
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/help'), 'stopped');
  await settle();
  contents.click();
  contents.windowOpen({ url: 'https://example.com/help', disposition: 'foreground-tab' });
  await settle();
  contents.windowOpen({ url: 'app://plannr/cash-flow.html', disposition: 'foreground-tab' });
  await settle();
  assert.deepEqual(logged, []);

  // log must be a function when given; without it, a blocked link goes to console.warn.
  assert.throws(() => lockDownContents(fakeContents(), { openExternal: () => {}, confirmOpen: async () => false, log: 'yes' }), /log/);
  const warned = [];
  const realWarn = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  try {
    const bare = fakeContents();
    lockDownContents(bare, { openExternal: () => {}, confirmOpen: async () => false });
    bare.pageNavigates('mailto:someone@example.com');
  } finally {
    console.warn = realWarn;
  }
  assert.equal(warned.length, 1, warned.join('\n'));
  assert.match(warned[0], /^Plannr: blocked .*mailto:/);
});

// No time window (the owner's decision, 2026-12-06: "Replace the 1-second rule with a confirmation
// dialog"). Every http(s) address from will-navigate or window.open is asked about, whatever came
// before it: a click, a key, or nothing at all (a script or a <meta refresh>). Until 2026-12-06 an
// address with no real click, Enter or Space in the second before it was stopped and logged without
// a question (USER_INPUT_MS).
test('an http(s) link is always asked about, whatever came before it (no time window): will-navigate and window.open', async () => {
  const security = await importSecurity();
  const { lockDownContents } = security;
  const URL_ = 'https://example.com/help?q=secret';
  const ways = {
    'a link': (c) => c.pageNavigates(URL_),
    'window.open': (c) => {
      const { answer, window } = c.windowOpen({ url: URL_, frameName: '', features: '', disposition: 'foreground-tab' });
      assert.deepEqual(answer, { action: 'deny' });
      assert.equal(window, null);
      return 'stopped';
    },
  };
  // [what came just before]
  const cases = [
    ['nothing (a script or <meta refresh>)', () => {}],
    ['a left click', (c) => c.click('left')],
    ['a middle click', (c) => c.click('middle')],
    ['a right click', (c) => c.click('right')],
    ['a left button down only', (c) => c.mouse('mouseDown')],
    ['mouse moves and a wheel', (c) => { c.mouse('mouseMove'); c.mouse('mouseEnter'); c.mouse('mouseWheel'); }],
    ['Enter, key down', (c) => c.key('Enter', 'keyDown')],
    ['Enter on the number pad', (c) => c.key('Enter', 'keyDown', 'NumpadEnter')],
    ['Space, key up (a button)', (c) => c.key(' ', 'keyUp')],
    ['Enter, key up only', (c) => c.key('Enter', 'keyUp')],
    ['Space, key down only', (c) => c.key(' ', 'keyDown')],
    ['Enter held down: a repeated key down only', (c) => c.repeat('Enter')],
    ['other keys', (c) => { c.press('a'); c.press('Escape'); c.press('Tab'); c.press('Shift'); }],
    ['empty input events', (c) => { c.emit('before-mouse-event', {}, undefined); c.emit('before-input-event', {}, null); c.emit('input-event', {}, undefined); }],
  ];
  for (const [way, follow] of Object.entries(ways)) {
    for (const [before, input] of cases) {
      for (const answer of [true, false]) {
        const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ answer }) });
        input(contents);
        assert.equal(follow(contents), 'stopped', `${way} after ${before}: never loads in the window`);
        await settle();
        const label = `${way} after ${before}, answered ${answer ? 'Open' : 'Cancel'}`;
        assert.deepEqual(question.asked, [URL_], `${label}: asked about once`);
        assert.deepEqual(contents.loaded, [], `${label}: nothing loads in the window`);
        if (answer) {
          assert.deepEqual(opened, [URL_], `${label}: opened in the system browser`);
          assert.deepEqual(logged, [], `${label}: not logged`);
        } else {
          assert.deepEqual(opened, [], `${label}: NOT opened`);
          assert.deepEqual(logged, [LINE.cancelled(way)], `${label}: logged once`);
        }
      }
    }
  }

  // The question is only for http(s): an own page is never asked about, and a click does not get
  // anything else asked about or opened (another scheme, a user name or password).
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html'), 'goes ahead', 'an own page, nobody clicked');
  contents.windowOpen({ url: 'app://plannr/home.html', disposition: 'foreground-tab' });
  await settle();
  assert.deepEqual(contents.loaded, ['app://plannr/home.html'], 'window.open of an own page, nobody clicked');
  for (const url of ['mailto:someone@example.com', 'file:///C:/x', 'https://user:pw@example.com/']) {
    contents.click();
    assert.equal(contents.pageNavigates(url), 'stopped', url);
    contents.click();
    contents.windowOpen({ url, disposition: 'foreground-tab' });
  }
  await settle();
  assert.deepEqual(question.asked, [], 'no question for an own page or a blocked address');
  assert.deepEqual(opened, [], 'a click opens no blocked address');
  assert.equal(logged.length, 6, logged.join('\n'));
  for (const line of logged) assert.doesNotMatch(line, /question|Cancel|double-click/, line);

  assert.equal(security.USER_INPUT_MS, undefined, 'the 1 s rule is gone: security.js no longer exports USER_INPUT_MS');
  assert.throws(() => lockDownContents(fakeContents(), { openExternal: () => {} }), /confirmOpen/, 'no question, no link rules');
});

// Cancel, Escape and closing the dialog (main.js maps all three to Cancel) open nothing. Only an
// answer of true is Open: anything else counts as Cancel.
test('Cancel opens nothing and logs one line with the scheme and host only; only true means Open', async () => {
  const { lockDownContents } = await importSecurity();
  for (const answer of [false, undefined, null, 0, 1, 'yes', 'Open', { response: 0 }]) {
    const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ answer }) });
    contents.click();
    assert.equal(contents.pageNavigates('https://example.com/private/path?token=abc'), 'stopped');
    await settle();
    contents.click();
    contents.windowOpen({ url: 'https://example.com/x?y=2', disposition: 'foreground-tab' });
    await settle();
    const label = JSON.stringify(answer);
    assert.equal(question.asked.length, 2, label);
    assert.deepEqual(opened, [], `${label}: nothing opens`);
    assert.deepEqual(logged, [LINE.cancelled('a link'), LINE.cancelled('window.open')], label);
  }
});

// If the question cannot be asked (confirmOpen throws or rejects: no window, the dialog failed) or
// the window is gone, nothing opens, and one line says so.
test('a question that fails, or a window that is gone, opens nothing (logged)', async () => {
  const { lockDownContents } = await importSecurity();
  const failing = [
    () => { throw new Error('the window is gone'); },
    () => Promise.reject(new Error('dialog failed')),
  ];
  for (const confirmOpen of failing) {
    const asked = [];
    const question = { confirmOpen: (url) => { asked.push(url); return confirmOpen(url); } };
    const { contents, opened, logged } = lockedDown(lockDownContents, { question });
    contents.click();
    assert.doesNotThrow(() => contents.pageNavigates('https://example.com/a?secret=1'));
    await settle();
    contents.click();
    assert.deepEqual(contents.windowOpen({ url: 'https://example.com/b', disposition: 'foreground-tab' }).answer, { action: 'deny' });
    await settle();
    assert.deepEqual(asked, ['https://example.com/a?secret=1', 'https://example.com/b'], 'a failed question does not stop the next one');
    assert.deepEqual(opened, [], 'nothing opens');
    assert.deepEqual(logged, [LINE.noQuestion('a link'), LINE.noQuestion('window.open')]);
  }
  // A window whose contents are destroyed: not asked about at all; and if they are destroyed while
  // the question is open, the answer opens nothing.
  {
    const question = fakeQuestion({ hold: true });
    const { contents, opened, logged } = lockedDown(lockDownContents, { question });
    let destroyed = false;
    contents.isDestroyed = () => destroyed;
    contents.click();
    contents.pageNavigates('https://example.com/a');
    destroyed = true;
    question.open();
    await settle();
    destroyed = false;
    assert.deepEqual(opened, [], 'gone while the question was open: Open opens nothing');
    destroyed = true;
    contents.windowOpen({ url: 'https://example.com/b', disposition: 'foreground-tab' });
    await settle();
    assert.deepEqual(question.asked, ['https://example.com/a'], 'gone: not asked about');
    assert.deepEqual(opened, []);
    assert.deepEqual(logged, [LINE.gone('a link'), LINE.gone('window.open')]);
  }
});

// The window can be gone before its contents say so. In a real Electron 45 window,
// BrowserWindow.destroy() makes the window say it is destroyed at once (isDestroyed, and
// BrowserWindow.fromWebContents finds no window), but its contents still say they are not destroyed
// for a while after: 15-30 ms on 2026-12-07, 11-107 ms on 2026-12-10. An Open that came in that gap
// opened the link (2026-12-07). So lockDownContents also asks windowGone() (main.js: is the window
// these contents belong to gone?), before and after the question.
test('a window destroyed while the question is open, its contents not destroyed yet: Open opens nothing (logged)', async () => {
  const { lockDownContents } = await importSecurity();
  const window = fakeWindow();
  const question = fakeQuestion({ hold: true });
  const { contents, opened, logged } = lockedDown(lockDownContents, { question, windowGone: () => window.destroyed });
  contents.isDestroyed = () => false; // not yet: the contents lag behind their window
  contents.click();
  contents.pageNavigates('https://example.com/a');
  window.destroy();
  question.open();
  await settle();
  assert.deepEqual(opened, [], 'the window is gone, its contents not yet: Open opens nothing');
  contents.windowOpen({ url: 'https://example.com/b', disposition: 'foreground-tab' });
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/a'], 'the window is gone: not asked about');
  assert.deepEqual(opened, []);
  assert.deepEqual(logged, [LINE.gone('a link'), LINE.gone('window.open')]);
  // While the window is there, windowGone changes nothing: asked about, and opened on Open.
  {
    const live = fakeWindow();
    const q = fakeQuestion();
    const r = lockedDown(lockDownContents, { question: q, windowGone: () => live.destroyed });
    r.contents.isDestroyed = () => false;
    r.contents.click();
    r.contents.pageNavigates('https://example.com/c');
    await settle();
    assert.deepEqual(q.asked, ['https://example.com/c']);
    assert.deepEqual(r.opened, ['https://example.com/c']);
    assert.deepEqual(r.logged, []);
  }
  // A windowGone that throws counts as gone; one that is not a function is refused.
  {
    const q = fakeQuestion();
    const r = lockedDown(lockDownContents, { question: q, windowGone: () => { throw new Error('no window'); } });
    r.contents.click();
    r.contents.pageNavigates('https://example.com/d');
    await settle();
    assert.deepEqual(q.asked, []);
    assert.deepEqual(r.opened, []);
    assert.deepEqual(r.logged, [LINE.gone('a link')]);
  }
  assert.throws(() => lockDownContents(fakeContents(), { openExternal() {}, confirmOpen() {}, windowGone: true }), /windowGone/);
});

// One question at a time (2026-12-06). While "Open this link in your browser?" is open, every other
// outside address (a second link, a script's next window.open) is stopped and logged, without a
// second question. Once it is answered, the next address is asked about again, with or without a
// click.
test('one question at a time: a second link while the question is open is stopped and logged; after the answer the next one asks', async () => {
  const { lockDownContents } = await importSecurity();
  const question = fakeQuestion({ hold: true });
  const { contents, opened, logged } = lockedDown(lockDownContents, { question });
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/first'), 'stopped');
  assert.equal(contents.pageNavigates('https://example.com/second'), 'stopped');
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/first'], 'one question');
  assert.deepEqual(opened, [], 'nothing opens before the answer');
  assert.deepEqual(logged, [LINE.oneAtATime('a link')]);
  question.open();
  await settle();
  assert.deepEqual(opened, ['https://example.com/first'], 'Open: the link asked about opens, once');
  // The next click asks about the next one (and only that one).
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/third'), 'stopped');
  assert.equal(contents.pageNavigates('https://example.com/fourth'), 'stopped');
  question.cancel();
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/first', 'https://example.com/third']);
  assert.deepEqual(opened, ['https://example.com/first'], 'Cancel: nothing more opens');
  assert.deepEqual(logged, [LINE.oneAtATime('a link'), LINE.oneAtATime('a link'), LINE.cancelled('a link')]);
  // After the answer, an address nobody clicked is asked about too.
  assert.equal(contents.pageNavigates('https://example.com/fifth'), 'stopped');
  question.open();
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/first', 'https://example.com/third', 'https://example.com/fifth']);
  assert.deepEqual(opened, ['https://example.com/first', 'https://example.com/fifth']);
  // Own pages and blocked addresses are not held up by an open question.
  contents.click();
  contents.pageNavigates('https://example.com/sixth');
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html'), 'goes ahead', 'an own page goes ahead while a question is open');
  assert.equal(contents.pageNavigates('mailto:someone@example.com'), 'stopped');
  question.cancel();
  await settle();
  assert.match(logged[logged.length - 2], /^Plannr: blocked a link to mailto:, because mailto: addresses are never opened\.$/);
  assert.deepEqual(contents.loaded, []);
});

test('a 20-call window.open flood gives one question, after a click or with nobody clicking', async () => {
  const { lockDownContents } = await importSecurity();
  for (const clicked of [true, false]) {
    const question = fakeQuestion({ hold: true });
    const { contents, opened, logged } = lockedDown(lockDownContents, { question });
    if (clicked) contents.click();
    for (let i = 0; i < 20; i += 1) {
      const { answer, window } = contents.windowOpen({ url: `https://example.com/flood/${i}`, disposition: 'foreground-tab' });
      assert.deepEqual(answer, { action: 'deny' }, `call ${i}`);
      assert.equal(window, null, `call ${i}`);
    }
    await settle();
    const label = clicked ? 'after a click' : 'nobody clicked';
    assert.deepEqual(question.asked, ['https://example.com/flood/0'], `${label}: one question, for the first call`);
    assert.equal(logged.length, 19, logged.join('\n'));
    for (const line of logged) assert.equal(line, LINE.oneAtATime('window.open'));
    question.open();
    await settle();
    assert.deepEqual(opened, ['https://example.com/flood/0'], `${label}: Open opens the one asked about`);
  }
  // The flood while the answer comes at once, but all in one go (one script run): still one question.
  {
    const { contents, opened, logged, question } = lockedDown(lockDownContents);
    for (let i = 0; i < 20; i += 1) contents.windowOpen({ url: `https://example.com/flood/${i}`, disposition: 'foreground-tab' });
    await settle();
    assert.deepEqual(question.asked, ['https://example.com/flood/0']);
    assert.deepEqual(opened, ['https://example.com/flood/0']);
    assert.equal(logged.length, 19);
  }
  // A window.open and a link after one click (a script on the click, then the link itself): one
  // question, for whichever came first.
  {
    const question = fakeQuestion({ hold: true });
    const { contents, opened, logged } = lockedDown(lockDownContents, { question });
    contents.click();
    contents.windowOpen({ url: 'https://example.com/script', disposition: 'foreground-tab' });
    assert.equal(contents.pageNavigates('https://example.com/link'), 'stopped');
    question.cancel();
    await settle();
    assert.deepEqual(question.asked, ['https://example.com/script']);
    assert.deepEqual(opened, []);
    assert.deepEqual(logged, [LINE.oneAtATime('a link'), LINE.cancelled('window.open')]);
  }
});

// A held Enter is one press (2026-11-29; kept with the double-click protection, 2026-12-06): the key
// downs the system repeats while Enter is held (isAutoRepeat) belong to the first one, so the link
// they follow again is stopped and logged without another question. A new Enter (its first key
// down), Space's key up and a click start again.
test('a held Enter asks once; the key downs it repeats do not ask again', async () => {
  const { lockDownContents } = await importSecurity();
  for (const hold of [false, true]) {
    const question = fakeQuestion({ hold });
    const { contents, opened, logged } = lockedDown(lockDownContents, { question });
    const follow = (url) => assert.equal(contents.pageNavigates(url), 'stopped', url);
    contents.key('Enter', 'keyDown');
    follow('https://example.com/enter');
    await settle();
    for (let i = 0; i < 3; i += 1) {
      contents.repeat('Enter');
      follow('https://example.com/enter');
      await settle();
    }
    if (hold) question.open();
    await settle();
    const label = hold ? 'the question still open' : 'answered at once';
    assert.deepEqual(question.asked, ['https://example.com/enter'], `Enter held down (${label}): one question`);
    assert.deepEqual(opened, ['https://example.com/enter'], `Enter held down (${label}): one link`);
    const why = hold ? LINE.oneAtATime('a link') : LINE.runAsked('a link');
    assert.deepEqual(logged, [why, why, why], label);
    // A new Enter (its key up, then a new first key down) is a new press: it asks again.
    logged.length = 0;
    contents.key('Enter', 'keyUp');
    contents.key('Enter', 'keyDown');
    follow('https://example.com/enter-again');
    if (hold) question.open();
    await settle();
    assert.deepEqual(question.asked, ['https://example.com/enter', 'https://example.com/enter-again'], label);
    assert.deepEqual(opened, ['https://example.com/enter', 'https://example.com/enter-again'], label);
    assert.deepEqual(logged, []);
  }
});

// A double-click is one press (2026-12-04, third review), and asks once (2026-12-06: "Keep the
// double-click protection"). Chromium numbers the clicks of a quick run on one spot (clickCount 1,
// 2, 3 on the button down; the button up has the same number unless the pointer left the roughly
// 2 px double-click square while the button was down, when it comes with clickCount 0). Once a run
// has asked, the outside addresses that come after its second click are stopped and logged, until
// a new press. The link of the first click is followed before the second click comes, so the tests
// send them in that order. Each case runs twice: with the question answered at once (it is closed
// when the second click comes: the second click of the run arrives just after the dialog closed),
// and with the question still open until the end (a person still reading it).
for (const hold of [false, true]) {
  const why = (way) => (hold ? LINE.oneAtATime(way) : LINE.runAsked(way));
  const finish = async (question) => {
    while (question.waiting.length) question.open();
    await settle();
  };
  const name = hold ? 'the question still open' : 'the question answered at once';
  test(`a double-click or triple-click asks once and opens once (${name})`, async () => {
    const { lockDownContents } = await importSecurity();
    const follow = (contents, url) => assert.equal(contents.pageNavigates(url), 'stopped', url);
    {
      // A double-click on an outside link: one question, it opens once; the second click's
      // navigation is logged.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      follow(contents, 'https://example.com/double');
      await settle();
      contents.click('left', 2);
      follow(contents, 'https://example.com/double');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/double'], 'a double-click asks once');
      assert.deepEqual(opened, ['https://example.com/double'], 'a double-click opens the link once');
      assert.deepEqual(logged, [why('a link')]);
    }
    {
      // A triple-click: once; the second and third clicks' navigations are logged.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      for (const clickCount of [1, 2, 3]) {
        contents.click('left', clickCount);
        follow(contents, 'https://example.com/triple');
        await settle();
      }
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/triple'], 'a triple-click asks once');
      assert.deepEqual(opened, ['https://example.com/triple'], 'a triple-click opens the link once');
      assert.deepEqual(logged, [why('a link'), why('a link')]);
    }
    // A middle-button double-click on a link, and a double-click on a target="_blank" link: Chromium
    // hands each click to the window-open handler. Once each.
    for (const [button, disposition] of [['middle', 'background-tab'], ['left', 'foreground-tab']]) {
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      for (const clickCount of [1, 2]) {
        contents.click(button, clickCount);
        const { answer } = contents.windowOpen({ url: 'https://example.com/tab', frameName: '', features: '', disposition });
        assert.deepEqual(answer, { action: 'deny' });
        await settle();
      }
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/tab'], `${button} double-click (${disposition})`);
      assert.deepEqual(opened, ['https://example.com/tab'], `${button} double-click (${disposition})`);
      assert.deepEqual(logged, [why('window.open')], `${button} double-click (${disposition})`);
    }
    {
      // A link with a dblclick listener that calls window.open: one question, the link opens once;
      // its second navigation and the listener's window.open are logged.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      follow(contents, 'https://example.com/link');
      await settle();
      contents.click('left', 2);
      follow(contents, 'https://example.com/link');
      contents.windowOpen({ url: 'https://example.com/on-dblclick', disposition: 'foreground-tab' });
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/link']);
      assert.deepEqual(opened, ['https://example.com/link']);
      assert.deepEqual(logged, [why('a link'), why('window.open')]);
    }
    {
      // Both clicks before either navigation (sent in one go): still one question.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      contents.click('left', 2);
      follow(contents, 'https://example.com/first');
      await settle();
      follow(contents, 'https://example.com/second');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/first']);
      assert.deepEqual(opened, ['https://example.com/first']);
      assert.deepEqual(logged, [why('a link')]);
    }
    {
      // A double-click on something that is not a link, whose dblclick listener calls window.open
      // twice: the first window.open is the run's one question; the second is logged.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      contents.click('left', 2);
      contents.windowOpen({ url: 'https://example.com/on-dblclick', disposition: 'foreground-tab' });
      await settle();
      contents.windowOpen({ url: 'https://example.com/again', disposition: 'foreground-tab' });
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/on-dblclick']);
      assert.deepEqual(opened, ['https://example.com/on-dblclick']);
      assert.deepEqual(logged, [why('window.open')]);
    }
    {
      // A new click after the run (clickCount 1 again: Chromium starts a new run once the system's
      // double-click time has passed or the pointer has moved more than about 2 px) asks again.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      follow(contents, 'https://example.com/a');
      await settle();
      contents.click('left', 2);
      follow(contents, 'https://example.com/a');
      await finish(question);
      contents.click('left', 1);
      follow(contents, 'https://example.com/b');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/a', 'https://example.com/b']);
      assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/b']);
      assert.deepEqual(logged, [why('a link')]);
    }
    {
      // A button up that does not say its clickCount (or says 0) after no button down counts as a
      // new first click: after a double-click that asked, it asks again.
      for (const mouse of [{ type: 'mouseUp', button: 'left' }, { type: 'mouseUp', button: 'left', clickCount: 0 }]) {
        const { contents, opened, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
        contents.click('left', 1);
        follow(contents, 'https://example.com/a');
        await settle();
        contents.click('left', 2);
        follow(contents, 'https://example.com/a');
        await finish(question);
        contents.emit('before-mouse-event', {}, mouse);
        follow(contents, 'https://example.com/plain');
        await finish(question);
        assert.deepEqual(question.asked, ['https://example.com/a', 'https://example.com/plain'], JSON.stringify(mouse));
        assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/plain'], JSON.stringify(mouse));
      }
    }
  });

  // A hand that moves while the button is down (2026-12-05, fourth review). When the pointer leaves
  // the system's double-click square (about 2 px each way) while the button is down, Chromium sends
  // that button up with clickCount 0, not 2, though its button down said 2 and the page still gets
  // the second click (detail 2, and a dblclick). Measured with mouse messages posted to a real
  // Electron 45 window: a double-click whose second click moved 3 px or more while held opened the
  // link twice, and so did a triple-click whose third click moved. Such a button up is still part of
  // the run: it is a first click only if the button down that started it was not numbered above 1.
  test(`a double-click whose second click moves while the button is down still asks once (${name})`, async () => {
    const { lockDownContents } = await importSecurity();
    const follow = (contents, url) => assert.equal(contents.pageNavigates(url), 'stopped', url);
    {
      // Down 1, up 1, the link; then down 2, up 0, the link: one question, it opens once.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      follow(contents, 'https://example.com/moved');
      await settle();
      contents.mouse('mouseDown', 'left', 2);
      contents.mouse('mouseUp', 'left', 0);
      follow(contents, 'https://example.com/moved');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/moved'], 'a double-click with a moving second click asks once');
      assert.deepEqual(opened, ['https://example.com/moved'], 'a double-click with a moving second click opens the link once');
      assert.deepEqual(logged, [why('a link')]);
    }
    {
      // A triple-click whose third click moves: once; the second and third clicks are logged.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      follow(contents, 'https://example.com/triple-moved');
      await settle();
      contents.click('left', 2);
      follow(contents, 'https://example.com/triple-moved');
      await settle();
      contents.mouse('mouseDown', 'left', 3);
      contents.mouse('mouseUp', 'left', 0);
      follow(contents, 'https://example.com/triple-moved');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/triple-moved']);
      assert.deepEqual(opened, ['https://example.com/triple-moved']);
      assert.deepEqual(logged, [why('a link'), why('a link')]);
    }
    // The middle button on a link, and the left button on a target="_blank" link (window-open): once.
    for (const [button, disposition] of [['middle', 'background-tab'], ['left', 'foreground-tab']]) {
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click(button, 1);
      contents.windowOpen({ url: 'https://example.com/tab-moved', frameName: '', features: '', disposition });
      await settle();
      contents.mouse('mouseDown', button, 2);
      contents.mouse('mouseUp', button, 0);
      contents.windowOpen({ url: 'https://example.com/tab-moved', frameName: '', features: '', disposition });
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/tab-moved'], `${button} (${disposition})`);
      assert.deepEqual(opened, ['https://example.com/tab-moved'], `${button} (${disposition})`);
      assert.deepEqual(logged, [why('window.open')], `${button} (${disposition})`);
    }
    {
      // Still a first click: a single click whose button up says 0 after a first button down (down
      // 1, up 0). After a run whose second click moved, a new click (down 1, up 1) asks again.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.mouse('mouseDown', 'left', 1);
      contents.mouse('mouseUp', 'left', 0);
      follow(contents, 'https://example.com/single');
      await settle();
      contents.mouse('mouseDown', 'left', 2);
      contents.mouse('mouseUp', 'left', 0);
      follow(contents, 'https://example.com/single');
      await finish(question);
      contents.click('left', 1);
      follow(contents, 'https://example.com/next');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/single', 'https://example.com/next']);
      assert.deepEqual(opened, ['https://example.com/single', 'https://example.com/next']);
      assert.deepEqual(logged, [why('a link')]);
    }
    {
      // Each button has its own run: after a left double-click that asked, a middle button down
      // numbered 2 does not make the next left click part of a run.
      const { contents, opened, logged, question } = lockedDown(lockDownContents, { question: fakeQuestion({ hold }) });
      contents.click('left', 1);
      follow(contents, 'https://example.com/a');
      await settle();
      contents.click('left', 2);
      follow(contents, 'https://example.com/a');
      await finish(question);
      contents.mouse('mouseDown', 'middle', 2);
      contents.click('left', 1);
      follow(contents, 'https://example.com/left');
      await finish(question);
      assert.deepEqual(question.asked, ['https://example.com/a', 'https://example.com/left']);
      assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/left']);
      assert.deepEqual(logged, [why('a link')]);
    }
  });
}

// What a double-click leaves behind. The rules cannot tell which click an address came with, so
// after a double-click or triple-click has asked, every outside address up to the next new press
// (a first click, a first Enter key down, Space's key up) is taken as one of its later clicks:
// stopped and logged, not asked about. Without that, a second click whose navigation reaches the
// rules just after the question was answered would ask again.
test('after a double-click has asked, outside addresses are stopped until the next new press', async () => {
  const { lockDownContents } = await importSecurity();
  for (const [press, startAgain] of [
    ['a click', (c) => c.click('left', 1)],
    ['Enter', (c) => c.key('Enter', 'keyDown')],
    ['Space', (c) => { c.key(' ', 'keyDown'); c.key(' ', 'keyUp'); }],
  ]) {
    const { contents, opened, logged, question } = lockedDown(lockDownContents);
    contents.click('left', 1);
    contents.pageNavigates('https://example.com/link');
    await settle();
    contents.click('left', 2); // a second click whose own navigation comes late
    contents.windowOpen({ url: 'https://example.com/late', disposition: 'foreground-tab' });
    await settle();
    // Keys that are no press (letters, Escape, Enter's key up, Space's key down) start nothing again.
    contents.press('a');
    contents.press('Escape');
    contents.key('Enter', 'keyUp');
    contents.key(' ', 'keyDown');
    contents.pageNavigates('https://example.com/script');
    await settle();
    assert.deepEqual(question.asked, ['https://example.com/link'], press);
    assert.deepEqual(logged, [LINE.runAsked('window.open'), LINE.runAsked('a link')], press);
    startAgain(contents);
    contents.pageNavigates('https://example.com/after');
    await settle();
    assert.deepEqual(question.asked, ['https://example.com/link', 'https://example.com/after'], `${press} starts again`);
    assert.deepEqual(opened, ['https://example.com/link', 'https://example.com/after'], press);
  }
  // A single click that asked leaves nothing behind: the next address asks, with nobody clicking.
  const { contents, question } = lockedDown(lockDownContents);
  contents.click('left', 1);
  contents.pageNavigates('https://example.com/link');
  await settle();
  contents.pageNavigates('https://example.com/script');
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/link', 'https://example.com/script']);
});

test('own pages, blocked addresses, sub-frames and redirects never ask and do not count as the run\'s question', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged, question } = lockedDown(lockDownContents);
  contents.click('left', 1);
  contents.click('left', 2);
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html'), 'goes ahead');
  contents.windowOpen({ url: 'app://plannr/home.html', disposition: 'foreground-tab' });
  assert.equal(contents.pageNavigates('mailto:someone@example.com'), 'stopped');
  contents.windowOpen({ url: 'https://user:pw@example.com/', disposition: 'foreground-tab' });
  assert.equal(contents.redirects('https://example.com/redirect'), 'stopped');
  assert.equal(contents.pageNavigates('https://example.com/frame', { mainFrame: false }), 'stopped');
  await settle();
  assert.deepEqual(question.asked, [], 'none of them is asked about');
  // So the double-click has not asked yet: the first outside address after it asks.
  assert.equal(contents.pageNavigates('https://example.com/after'), 'stopped');
  await settle();
  assert.deepEqual(question.asked, ['https://example.com/after']);
  assert.deepEqual(opened, ['https://example.com/after'], 'the run had not asked yet');
  assert.deepEqual(contents.loaded, ['app://plannr/home.html']);
  assert.equal(logged.length, 4, logged.join('\n'));
  for (const line of logged) assert.doesNotMatch(line, /question|Cancel|double-click/, line);
});
