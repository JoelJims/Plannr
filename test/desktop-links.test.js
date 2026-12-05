// The desktop trial's link rules (desktop/security.js: linkAction and lockDownContents). The owner's
// decision (2026-11-28): links to Plannr's own pages (app://plannr/...) stay in the app; http and
// https links open in the system browser, never inside the app; everything else is blocked.
// These tests run WITHOUT Electron: the window's contents and the system browser are recording
// stand-ins. The real window is checked by the self-test (`node desktop/smoke.js`).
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
// The contents also hold a clock (`now`) that the tests move by hand.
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
  c.time = 5000;
  c.now = () => c.time;
  c.wait = (ms) => { c.time += ms; };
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

function lockedDown(lockDownContents, openExternal, log) {
  const contents = fakeContents();
  const opened = [];
  const logged = [];
  lockDownContents(contents, {
    openExternal: openExternal || ((url) => { opened.push(url); return Promise.resolve(); }),
    log: log || ((message) => { logged.push(String(message)); }),
    now: contents.now,
  });
  return { contents, opened, logged };
}

// will-redirect has its own rule (below): a redirect is never opened outside.
for (const event of ['will-navigate']) {
  test(`${event}: an own page goes ahead; http(s) is stopped and opened outside; anything else is stopped and not opened`, async () => {
    const { lockDownContents } = await importSecurity();
    const { contents, opened } = lockedDown(lockDownContents);
    const handler = contents.handlers[event];
    assert.equal(typeof handler, 'function', `a ${event} handler is set`);

    for (const url of ['app://plannr/cash-flow.html', 'app://plannr/home.html']) {
      const e = navEvent(url);
      handler(e, url);
      assert.equal(e.defaultPrevented, false, `${url} opens in the app window`);
    }
    assert.deepEqual(opened, [], 'an own page never goes to the system browser');

    for (const url of ['https://example.com/help?q=1', 'http://example.com/page']) {
      const e = navEvent(url);
      contents.click(); // a person clicked it (see the gate's own test below)
      handler(e); // the current form: the URL only on the event
      assert.equal(e.defaultPrevented, true, `${url} does not load inside the app`);
      assert.deepEqual(opened.splice(0), [url], `${url} goes to the system browser, exactly as given`);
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
    assert.deepEqual(contents.loaded, [], 'the handler never loads anything itself');
  });
}

test('will-redirect: an own page goes ahead; anything else is stopped and logged, never opened outside (nobody clicked it)', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged } = lockedDown(lockDownContents);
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
    for (const url of outside) assert.equal(contents.redirects(url, { mainFrame }), 'stopped', `${url} (main frame: ${mainFrame})`);
  }
  const other = ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:someone@example.com', 'data:text/html,x',
    'ftp://example.com/', 'app://plannr.evil/home.html', 'app://other/', 'https://user:pass@example.com/', 'not a url'];
  for (const url of other) assert.equal(contents.redirects(url), 'stopped', url);
  await settle();
  assert.deepEqual(opened, [], 'a redirect never opens the system browser');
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
});

test('will-frame-navigate: a sub-frame loads only own pages; anything else is stopped, logged, never opened outside', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['will-frame-navigate'], 'function', 'a will-frame-navigate handler is set');

  // An own page may load in a frame (as far as the link rules go).
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html', { mainFrame: false }), 'goes ahead');
  assert.deepEqual(logged, []);

  // http(s) in a sub-frame (an <iframe src>, a frame's own link or location, a form or
  // window.open aimed at a frame's name): stopped, and NOT opened in the system browser, because
  // nobody clicked it; logged with why.
  const outside = ['https://example.com/', 'http://example.com/embed?x=1', 'https://plannr-selftest.invalid/?iframe'];
  for (const url of outside) assert.equal(contents.pageNavigates(url, { mainFrame: false }), 'stopped', url);
  // Everything else in a sub-frame is stopped too.
  const other = ['file:///C:/x', 'data:text/html,x', 'javascript:alert(1)', 'about:blank', 'blob:app://plannr/1',
    'mailto:someone@example.com', 'app://other/', 'app://plannr:8080/', 'https://user:pw@example.com/', 'not a url'];
  for (const url of other) assert.equal(contents.pageNavigates(url, { mainFrame: false }), 'stopped', url);
  await settle();
  assert.deepEqual(opened, [], 'a sub-frame never opens the system browser');
  assert.deepEqual(contents.loaded, []);
  assert.equal(logged.length, outside.length + other.length, logged.join('\n'));
  assert.match(logged[0], /^Plannr: blocked a frame to https:\/\/example\.com, because a frame may show only Plannr's own pages.*not opened in the system browser/);
  assert.match(logged[3], /^Plannr: blocked a frame to file:, because file: addresses are never opened\.$/);
  assert.match(logged[11], /^Plannr: blocked a frame to https:\/\/example\.com, because it has a user name or password in it\.$/);
  for (const line of logged) assert.doesNotMatch(line, /embed|x=1|iframe|alert|someone|\bpw\b/, line);

  // The main frame is left to will-navigate (Electron sends will-frame-navigate first, then
  // will-navigate): an http(s) link opens outside exactly once, an own page goes ahead.
  logged.length = 0;
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/help'), 'stopped');
  assert.equal(contents.pageNavigates('app://plannr/home.html'), 'goes ahead');
  await settle();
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
});

test('will-attach-webview: a <webview> never attaches, whatever its address (the wall behind webviewTag: false)', async () => {
  const { lockDownContents, windowOptions } = await importSecurity();
  assert.equal(windowOptions('/x/preload.cjs').webPreferences.webviewTag, false, 'webviewTag stays off');
  const { contents, opened, logged } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['will-attach-webview'], 'function', 'a will-attach-webview handler is set');
  const sources = ['https://example.com/page?x=1', 'app://plannr/home.html', 'file:///C:/x', undefined];
  for (const src of sources) {
    assert.equal(contents.attachWebview(src === undefined ? {} : { src }), 'destroyed', String(src));
  }
  await settle();
  assert.deepEqual(opened, [], 'a <webview> address is never opened outside');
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
  const { contents, opened, logged } = lockedDown(lockDownContents);
  assert.equal(typeof contents.handlers['did-create-window'], 'function', 'a did-create-window handler is set');
  // The window-open handler always denies, so Electron never makes a window and never sends
  // did-create-window.
  for (const url of ['https://example.com/', 'app://plannr/cash-flow.html', 'mailto:someone@example.com']) {
    const { answer, window } = contents.windowOpen({ url, frameName: 'w', features: 'noopener,width=300', disposition: 'new-window' });
    assert.deepEqual(answer, { action: 'deny' }, url);
    assert.equal(window, null, `no window for ${url}`);
  }
  await settle();
  opened.length = 0;
  logged.length = 0;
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
  assert.equal(logged.length, 4, logged.join('\n'));
  assert.match(logged[0], /^Plannr: blocked a new window to https:\/\/example\.com, because the app is one window \(window\.open is always denied\)\.$/);
  assert.match(logged[1], /^Plannr: blocked a new window to app:\/\/plannr, because/);
  for (const line of logged) assert.doesNotMatch(line, /x\?y=1|home\.html/, line);
});

test('window.open / target=_blank: never a new window; an own page loads in the same window; http(s) opens outside', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened } = lockedDown(lockDownContents);
  assert.equal(typeof contents.openHandler, 'function', 'a window-open handler is set');

  assert.deepEqual(contents.openHandler({ url: 'app://plannr/cash-flow.html', disposition: 'foreground-tab' }), { action: 'deny' });
  await settle();
  assert.deepEqual(contents.loaded, ['app://plannr/cash-flow.html'], 'the own page loads in the same window');
  assert.deepEqual(opened, []);

  for (const url of ['https://example.com/help', 'http://example.com/']) {
    contents.click();
    assert.deepEqual(contents.openHandler({ url, disposition: 'new-window' }), { action: 'deny' }, url);
    assert.deepEqual(opened.splice(0), [url], `${url} goes to the system browser, exactly as given`);
  }

  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:someone@example.com', 'data:text/html,x',
    'about:blank', 'app://plannr.evil/', 'https://user@example.com/', '']) {
    assert.deepEqual(contents.openHandler({ url, disposition: 'new-window' }), { action: 'deny' }, JSON.stringify(url));
  }
  await settle();
  assert.deepEqual(opened, [], 'nothing blocked reaches the system browser');
  assert.deepEqual(contents.loaded, ['app://plannr/cash-flow.html'], 'nothing blocked loads in the window');
});

test('window.open: features, noopener, a name, the click disposition and a form POST change nothing', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged } = lockedDown(lockDownContents);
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
  assert.deepEqual(contents.loaded, variants.map(() => 'app://plannr/cash-flow.html'), 'an own page loads in the same window (as a plain GET)');
  assert.equal(logged.length, 2 * variants.length, logged.join('\n'));
});

test('link handlers: a failing system browser does not break the window; openExternal must be passed', async () => {
  const { lockDownContents } = await importSecurity();
  for (const openExternal of [() => { throw new Error('no browser'); }, () => Promise.reject(new Error('no browser'))]) {
    const { contents } = lockedDown(lockDownContents, openExternal);
    const e = navEvent('https://example.com/');
    contents.click();
    assert.doesNotThrow(() => contents.handlers['will-navigate'](e));
    assert.equal(e.defaultPrevented, true);
    contents.click();
    assert.deepEqual(contents.openHandler({ url: 'https://example.com/' }), { action: 'deny' });
  }
  await settle(); // a rejected openExternal is handled (an unhandled rejection would fail this file)
  for (const options of [undefined, {}, { openExternal: 'yes' }]) {
    assert.throws(() => lockDownContents(fakeContents(), options), /openExternal/, JSON.stringify(options));
  }
});

test('a blocked link is logged with why; the log names only the scheme and host, never a password, path or query', async () => {
  const { lockDownContents, describeUrl } = await importSecurity();
  assert.equal(typeof describeUrl, 'function', 'security.js exports describeUrl');
  const { contents, opened, logged } = lockedDown(lockDownContents);
  assert.equal(contents.pageNavigates('mailto:someone@example.com?subject=hello'), 'stopped');
  assert.equal(contents.pageNavigates('https://user:hunter2@example.com/private/path?token=abc#frag'), 'stopped');
  assert.equal(contents.pageNavigates('file:///C:/Users/someone/notes.txt'), 'stopped');
  assert.equal(contents.pageNavigates('app://plannr.evil/home.html?x=1'), 'stopped');
  assert.equal(contents.pageNavigates('not a url'), 'stopped');
  assert.deepEqual(contents.windowOpen({ url: 'javascript:alert(1)', disposition: 'new-window' }).answer, { action: 'deny' });
  assert.deepEqual(contents.windowOpen({ url: 'https://:hunter2@example.com/x?y=2', disposition: 'new-window' }).answer, { action: 'deny' });
  await settle();
  assert.deepEqual(opened, [], 'nothing blocked is opened');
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

  // Own pages and http(s) links are not blocked, so they are not logged.
  logged.length = 0;
  assert.equal(contents.pageNavigates('app://plannr/cash-flow.html'), 'goes ahead');
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/help'), 'stopped');
  contents.click();
  contents.windowOpen({ url: 'https://example.com/help', disposition: 'foreground-tab' });
  contents.windowOpen({ url: 'app://plannr/cash-flow.html', disposition: 'foreground-tab' });
  await settle();
  assert.deepEqual(logged, []);

  // log must be a function when given; without it, a blocked link goes to console.warn.
  assert.throws(() => lockDownContents(fakeContents(), { openExternal: () => {}, log: 'yes' }), /log/);
  const warned = [];
  const realWarn = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  try {
    const bare = fakeContents();
    lockDownContents(bare, { openExternal: () => {} });
    bare.pageNavigates('mailto:someone@example.com');
  } finally {
    console.warn = realWarn;
  }
  assert.equal(warned.length, 1, warned.join('\n'));
  assert.match(warned[0], /^Plannr: blocked .*mailto:/);
});

// Outside links nobody clicked (2026-11-29). Electron 45's navigation events and window-open
// details do not say whether a person started them (electron.d.ts:25651-25740,
// WebContentsWill*NavigateEventParams; :23034, HandlerDetails), but the main process sees real
// input before the page acts on it (before-mouse-event, before-input-event). So an http(s) address
// from will-navigate or window.open is opened in the system browser only within USER_INPUT_MS of a
// real click (left or middle button up), Enter or Space; otherwise it is stopped and logged.
test('an http(s) link nobody clicked is stopped and logged, never opened: will-navigate and window.open', async () => {
  const security = await importSecurity();
  const { lockDownContents } = security;
  const USER_INPUT_MS = 1000; // checked against security.js's export at the end
  const { contents, opened, logged } = lockedDown(lockDownContents);
  const URL_ = 'https://example.com/help?q=secret';
  const ways = {
    'a link': () => contents.pageNavigates(URL_),
    'window.open': () => {
      const { answer, window } = contents.windowOpen({ url: URL_, frameName: '', features: '', disposition: 'foreground-tab' });
      assert.deepEqual(answer, { action: 'deny' });
      assert.equal(window, null);
      return 'stopped';
    },
  };
  // [what came just before, whether the link opens]
  const cases = [
    ['nothing (a script or <meta refresh>)', () => {}, false],
    ['a left click', () => contents.click('left'), true],
    ['a middle click', () => contents.click('middle'), true],
    ['a right click', () => contents.click('right'), false],
    ['a left button down only', () => contents.mouse('mouseDown'), false],
    ['mouse moves and a wheel', () => { contents.mouse('mouseMove'); contents.mouse('mouseEnter'); contents.mouse('mouseWheel'); }, false],
    ['Enter, key down', () => contents.key('Enter', 'keyDown'), true],
    ['Enter on the number pad', () => contents.key('Enter', 'keyDown', 'NumpadEnter'), true],
    ['Space, key up (a button)', () => contents.key(' ', 'keyUp'), true],
    // Enter acts on its key down and Space on its key up (a real window: a focused link follows on
    // Enter's key down, a focused button presses on Space's key up), so only that half counts: one
    // press, one chance. A key the system repeats while it is held down never counts.
    ['Enter, key up only', () => contents.key('Enter', 'keyUp'), false],
    ['Space, key down only', () => contents.key(' ', 'keyDown'), false],
    ['Enter held down: a repeated key down only', () => contents.repeat('Enter'), false],
    ['Space held down: repeated key downs, then its key up', () => { contents.key(' ', 'keyDown'); contents.repeat(' '); contents.repeat(' '); contents.key(' ', 'keyUp'); }, true],
    ['other keys', () => { contents.press('a'); contents.press('Escape'); contents.press('Tab'); contents.press('Shift'); }, false],
    ['empty input events', () => { contents.emit('before-mouse-event', {}, undefined); contents.emit('before-input-event', {}, null); contents.emit('input-event', {}, undefined); }, false],
    [`a click ${USER_INPUT_MS} ms before`, () => { contents.click(); contents.wait(USER_INPUT_MS); }, true],
    [`a click ${USER_INPUT_MS + 1} ms before`, () => { contents.click(); contents.wait(USER_INPUT_MS + 1); }, false],
    [`Enter ${USER_INPUT_MS + 1} ms before`, () => { contents.press('Enter'); contents.wait(USER_INPUT_MS + 1); }, false],
  ];
  for (const [way, follow] of Object.entries(ways)) {
    for (const [before, input, opens] of cases) {
      contents.wait(USER_INPUT_MS + 1); // earlier input no longer counts
      opened.length = 0;
      logged.length = 0;
      input();
      assert.equal(follow(), 'stopped', `${way} after ${before}: never loads in the window`);
      await settle();
      assert.deepEqual(contents.loaded, [], `${way} after ${before}: nothing loads in the window`);
      if (opens) {
        assert.deepEqual(opened, [URL_], `${way} after ${before}: opened in the system browser`);
        assert.deepEqual(logged, [], `${way} after ${before}: not logged`);
      } else {
        assert.deepEqual(opened, [], `${way} after ${before}: NOT opened in the system browser`);
        assert.equal(logged.length, 1, `${way} after ${before}: logged once: ${logged.join(' | ')}`);
        assert.equal(logged[0], `Plannr: blocked ${way} to https://example.com, because nobody clicked it just before (a page or a script started it), so it is not opened in the system browser.`);
      }
    }
  }

  // The gate is only for http(s): an own page needs no click, and a click does not open anything
  // else (another scheme, a user name or password).
  contents.wait(USER_INPUT_MS + 1);
  opened.length = 0;
  logged.length = 0;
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
  assert.deepEqual(opened, [], 'a click opens no blocked address');
  assert.equal(logged.length, 6, logged.join('\n'));
  for (const line of logged) assert.doesNotMatch(line, /nobody clicked/, line);

  // now must be a function when given; without it, the real clock is used.
  assert.throws(() => lockDownContents(fakeContents(), { openExternal: () => {}, now: 'soon' }), /now/);
  const realOpened = [];
  const realLogged = [];
  const real = fakeContents();
  lockDownContents(real, { openExternal: (url) => { realOpened.push(url); }, log: (m) => realLogged.push(m) });
  assert.equal(real.pageNavigates('https://example.com/a'), 'stopped');
  real.click();
  assert.equal(real.pageNavigates('https://example.com/b'), 'stopped');
  assert.deepEqual(realOpened, ['https://example.com/b'], 'with the real clock: only the clicked link opens');
  assert.equal(realLogged.length, 1, realLogged.join('\n'));
  assert.equal(security.USER_INPUT_MS, USER_INPUT_MS, 'security.js exports USER_INPUT_MS (the self-test waits it out)');
});

// One press, one outside link (2026-11-29, second review). The first http(s) address after a real
// click, Enter or Space uses that press up; every next one is stopped and logged as one nobody
// clicked, until the next press. Before, one click let every http(s) address in the next second
// through: in a real window a script's window.open every 50 ms got 20 browser tabs from one click.
const nobodyClickedLine = (way) => `Plannr: blocked ${way} to https://example.com, because nobody clicked it just before (a page or a script started it), so it is not opened in the system browser.`;

test('one click, then two links (will-navigate): only the first opens, the second is stopped and logged', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged } = lockedDown(lockDownContents);
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/first'), 'stopped');
  assert.equal(contents.pageNavigates('https://example.com/second'), 'stopped');
  await settle();
  assert.deepEqual(opened, ['https://example.com/first'], 'one click opens one outside link');
  assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  // The next click opens the next one (and only that one).
  contents.wait(10);
  contents.click();
  assert.equal(contents.pageNavigates('https://example.com/third'), 'stopped');
  assert.equal(contents.pageNavigates('https://example.com/fourth'), 'stopped');
  await settle();
  assert.deepEqual(opened, ['https://example.com/first', 'https://example.com/third']);
  assert.deepEqual(logged, [nobodyClickedLine('a link'), nobodyClickedLine('a link')]);
  assert.deepEqual(contents.loaded, []);
});

test('one click, then two window.open calls (or a flood, or one of each): only the first opens', async () => {
  const { lockDownContents } = await importSecurity();
  {
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click();
    for (const url of ['https://example.com/first', 'https://example.com/second']) {
      const { answer, window } = contents.windowOpen({ url, frameName: '', features: '', disposition: 'foreground-tab' });
      assert.deepEqual(answer, { action: 'deny' }, url);
      assert.equal(window, null, url);
    }
    await settle();
    assert.deepEqual(opened, ['https://example.com/first'], 'one click opens one window.open address');
    assert.deepEqual(logged, [nobodyClickedLine('window.open')]);
  }
  {
    // The second review's flood: a script calls window.open every 50 ms; one click in between.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click();
    for (let i = 0; i < 20; i += 1) {
      contents.windowOpen({ url: `https://example.com/flood/${i}`, disposition: 'foreground-tab' });
      contents.wait(50);
    }
    await settle();
    assert.deepEqual(opened, ['https://example.com/flood/0'], 'one click, 20 window.open calls: one opens');
    assert.equal(logged.length, 19, logged.join('\n'));
    for (const line of logged) assert.equal(line, nobodyClickedLine('window.open'));
  }
  {
    // A window.open and a link after one click (a script on the click, then the link itself).
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click();
    contents.windowOpen({ url: 'https://example.com/script', disposition: 'foreground-tab' });
    assert.equal(contents.pageNavigates('https://example.com/link'), 'stopped');
    await settle();
    assert.deepEqual(opened, ['https://example.com/script']);
    assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  }
});

test('a held key does not open the gate again; a press is one press (down and up together)', async () => {
  const { lockDownContents } = await importSecurity();
  const { contents, opened, logged } = lockedDown(lockDownContents);
  const follow = (url) => { assert.equal(contents.pageNavigates(url), 'stopped', url); };
  // Enter held down on a link: its first key down opens the link; the key downs the system repeats
  // while it is held (isAutoRepeat) open nothing, nor does its key up when it is let go.
  contents.key('Enter', 'keyDown');
  follow('https://example.com/enter');
  for (let i = 0; i < 3; i += 1) {
    contents.wait(30);
    contents.repeat('Enter');
    follow(`https://example.com/held-${i}`);
  }
  contents.key('Enter', 'keyUp');
  follow('https://example.com/after-enter-up');
  await settle();
  assert.deepEqual(opened, ['https://example.com/enter'], 'Enter held down: one link');
  assert.equal(logged.length, 4, logged.join('\n'));
  for (const line of logged) assert.equal(line, nobodyClickedLine('a link'));

  // Space: its key down (also repeated) opens nothing; its key up opens one.
  opened.length = 0;
  logged.length = 0;
  contents.wait(10);
  contents.key(' ', 'keyDown');
  follow('https://example.com/space-down');
  contents.repeat(' ');
  follow('https://example.com/space-held');
  contents.key(' ', 'keyUp');
  follow('https://example.com/space-up');
  follow('https://example.com/space-up-again');
  // A click: its button down opens nothing, its button up opens one.
  contents.wait(10);
  contents.mouse('mouseDown');
  follow('https://example.com/mouse-down');
  contents.mouse('mouseUp');
  follow('https://example.com/mouse-up');
  follow('https://example.com/mouse-up-again');
  await settle();
  assert.deepEqual(opened, ['https://example.com/space-up', 'https://example.com/mouse-up']);
  assert.equal(logged.length, 5, logged.join('\n'));

  // A repeated key down alone, with nothing before it, opens nothing either.
  opened.length = 0;
  logged.length = 0;
  contents.wait(1001);
  contents.repeat('Enter');
  follow('https://example.com/repeat-only');
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(logged, [nobodyClickedLine('a link')]);
});

// A double-click is one press (2026-12-04, third review). Chromium numbers the clicks of a quick
// run on one spot (clickCount 1, 2, 3 on the button down; the button up has the same number unless
// the pointer left the roughly 2 px double-click square while the button was down, when it comes
// with clickCount 0); only the first click of a run counts.
// Before, every click of the run counted again: in a real Electron 45 window an ordinary
// double-click (its clicks 30 to 300 ms apart) opened the same outside link twice, and a
// triple-click three times. The link of the first click is followed before the second click comes,
// so the tests send them in that order.
test('a double-click or triple-click is one press: only its first click counts', async () => {
  const { lockDownContents } = await importSecurity();
  const follow = (contents, url) => assert.equal(contents.pageNavigates(url), 'stopped', url);
  {
    // A double-click on an outside link: it opens once; the second click's navigation is logged.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    follow(contents, 'https://example.com/double');
    contents.wait(120);
    contents.click('left', 2);
    follow(contents, 'https://example.com/double');
    await settle();
    assert.deepEqual(opened, ['https://example.com/double'], 'a double-click opens the link once');
    assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  }
  {
    // A triple-click: once; the second and third clicks' navigations are logged.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    for (const clickCount of [1, 2, 3]) {
      contents.click('left', clickCount);
      follow(contents, 'https://example.com/triple');
      contents.wait(120);
    }
    await settle();
    assert.deepEqual(opened, ['https://example.com/triple'], 'a triple-click opens the link once');
    assert.deepEqual(logged, [nobodyClickedLine('a link'), nobodyClickedLine('a link')]);
  }
  // A middle-button double-click on a link, and a double-click on a target="_blank" link: Chromium
  // hands each click to the window-open handler. Once each.
  for (const [button, disposition] of [['middle', 'background-tab'], ['left', 'foreground-tab']]) {
    const { contents, opened, logged } = lockedDown(lockDownContents);
    for (const clickCount of [1, 2]) {
      contents.click(button, clickCount);
      const { answer } = contents.windowOpen({ url: 'https://example.com/tab', frameName: '', features: '', disposition });
      assert.deepEqual(answer, { action: 'deny' });
      contents.wait(120);
    }
    await settle();
    assert.deepEqual(opened, ['https://example.com/tab'], `${button} double-click (${disposition})`);
    assert.deepEqual(logged, [nobodyClickedLine('window.open')], `${button} double-click (${disposition})`);
  }
  {
    // A link with a dblclick listener that calls window.open: the link opens once; its second
    // navigation and the listener's window.open are logged.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    follow(contents, 'https://example.com/link');
    contents.wait(120);
    contents.click('left', 2);
    follow(contents, 'https://example.com/link');
    contents.windowOpen({ url: 'https://example.com/on-dblclick', disposition: 'foreground-tab' });
    await settle();
    assert.deepEqual(opened, ['https://example.com/link']);
    assert.deepEqual(logged, [nobodyClickedLine('a link'), nobodyClickedLine('window.open')]);
  }
  {
    // Both clicks before either navigation (sent in one go): still once.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    contents.click('left', 2);
    follow(contents, 'https://example.com/first');
    follow(contents, 'https://example.com/second');
    await settle();
    assert.deepEqual(opened, ['https://example.com/first']);
    assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  }
  {
    // A double-click on something that is not a link, whose dblclick listener calls window.open:
    // the first click's press is still there (nothing used it), so that one window.open opens, once.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    contents.wait(120);
    contents.click('left', 2);
    contents.windowOpen({ url: 'https://example.com/on-dblclick', disposition: 'foreground-tab' });
    contents.windowOpen({ url: 'https://example.com/again', disposition: 'foreground-tab' });
    await settle();
    assert.deepEqual(opened, ['https://example.com/on-dblclick']);
    assert.deepEqual(logged, [nobodyClickedLine('window.open')]);
  }
  {
    // A new click after the run (clickCount 1 again: Chromium starts a new run once the system's
    // double-click time has passed or the pointer has moved more than about 2 px) is a new press.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    follow(contents, 'https://example.com/a');
    contents.wait(120);
    contents.click('left', 2);
    follow(contents, 'https://example.com/a');
    contents.wait(600);
    contents.click('left', 1);
    follow(contents, 'https://example.com/b');
    await settle();
    assert.deepEqual(opened, ['https://example.com/a', 'https://example.com/b']);
    assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  }
  {
    // A button up that does not say its clickCount (or says 0) counts as a click, as before.
    for (const mouse of [{ type: 'mouseUp', button: 'left' }, { type: 'mouseUp', button: 'left', clickCount: 0 }]) {
      const { contents, opened, logged } = lockedDown(lockDownContents);
      contents.emit('before-mouse-event', {}, mouse);
      follow(contents, 'https://example.com/plain');
      await settle();
      assert.deepEqual(opened, ['https://example.com/plain'], JSON.stringify(mouse));
      assert.deepEqual(logged, []);
    }
  }
});

// A hand that moves while the button is down (2026-12-05, fourth review). When the pointer leaves
// the system's double-click square (about 2 px each way) while the button is down, Chromium sends
// that button up with clickCount 0, not 2, though its button down said 2 and the page still gets
// the second click (detail 2, and a dblclick). Measured with mouse messages posted to a real
// Electron 45 window: a double-click whose second click moved 3 px or more while held opened the
// link twice, and so did a triple-click whose third click moved. Such a button up is still part of
// the run: it counts only if the button down that started it was not numbered above 1.
test('a double-click whose second click moves while the button is down is still one press', async () => {
  const { lockDownContents } = await importSecurity();
  const follow = (contents, url) => assert.equal(contents.pageNavigates(url), 'stopped', url);
  {
    // Down 1, up 1, the link; 120 ms later down 2, up 0, the link: it opens once.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    follow(contents, 'https://example.com/moved');
    contents.wait(120);
    contents.mouse('mouseDown', 'left', 2);
    contents.wait(15);
    contents.mouse('mouseUp', 'left', 0);
    follow(contents, 'https://example.com/moved');
    await settle();
    assert.deepEqual(opened, ['https://example.com/moved'], 'a double-click with a moving second click opens the link once');
    assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  }
  {
    // A triple-click whose third click moves: once; the second and third clicks are logged.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click('left', 1);
    follow(contents, 'https://example.com/triple-moved');
    contents.wait(120);
    contents.click('left', 2);
    follow(contents, 'https://example.com/triple-moved');
    contents.wait(120);
    contents.mouse('mouseDown', 'left', 3);
    contents.mouse('mouseUp', 'left', 0);
    follow(contents, 'https://example.com/triple-moved');
    await settle();
    assert.deepEqual(opened, ['https://example.com/triple-moved']);
    assert.deepEqual(logged, [nobodyClickedLine('a link'), nobodyClickedLine('a link')]);
  }
  // The middle button on a link, and the left button on a target="_blank" link (window-open): once.
  for (const [button, disposition] of [['middle', 'background-tab'], ['left', 'foreground-tab']]) {
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click(button, 1);
    contents.windowOpen({ url: 'https://example.com/tab-moved', frameName: '', features: '', disposition });
    contents.wait(120);
    contents.mouse('mouseDown', button, 2);
    contents.mouse('mouseUp', button, 0);
    contents.windowOpen({ url: 'https://example.com/tab-moved', frameName: '', features: '', disposition });
    await settle();
    assert.deepEqual(opened, ['https://example.com/tab-moved'], `${button} (${disposition})`);
    assert.deepEqual(logged, [nobodyClickedLine('window.open')], `${button} (${disposition})`);
  }
  {
    // Still a click: a single click whose button up says 0 after a first button down (down 1, up 0).
    // After a run whose second click moved, a new click (down 1, up 1) is a new press.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.mouse('mouseDown', 'left', 1);
    contents.mouse('mouseUp', 'left', 0);
    follow(contents, 'https://example.com/single');
    contents.wait(120);
    contents.mouse('mouseDown', 'left', 2);
    contents.mouse('mouseUp', 'left', 0);
    follow(contents, 'https://example.com/single');
    contents.wait(600);
    contents.click('left', 1);
    follow(contents, 'https://example.com/next');
    await settle();
    assert.deepEqual(opened, ['https://example.com/single', 'https://example.com/next']);
    assert.deepEqual(logged, [nobodyClickedLine('a link')]);
  }
  {
    // Each button has its own run: a middle button down numbered 2 does not stop a left click.
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.mouse('mouseDown', 'middle', 2);
    contents.click('left', 1);
    follow(contents, 'https://example.com/left');
    await settle();
    assert.deepEqual(opened, ['https://example.com/left']);
    assert.deepEqual(logged, []);
  }
});

test('own pages and blocked addresses do not use a press up; a failing system browser does', async () => {
  const { lockDownContents } = await importSecurity();
  {
    const { contents, opened, logged } = lockedDown(lockDownContents);
    contents.click();
    assert.equal(contents.pageNavigates('app://plannr/cash-flow.html'), 'goes ahead');
    contents.windowOpen({ url: 'app://plannr/home.html', disposition: 'foreground-tab' });
    assert.equal(contents.pageNavigates('mailto:someone@example.com'), 'stopped');
    contents.windowOpen({ url: 'https://user:pw@example.com/', disposition: 'foreground-tab' });
    assert.equal(contents.redirects('https://example.com/redirect'), 'stopped');
    assert.equal(contents.pageNavigates('https://example.com/frame', { mainFrame: false }), 'stopped');
    assert.equal(contents.pageNavigates('https://example.com/after'), 'stopped');
    await settle();
    assert.deepEqual(opened, ['https://example.com/after'], 'the press was still there for the outside link');
    assert.deepEqual(contents.loaded, ['app://plannr/home.html']);
    assert.equal(logged.length, 4, logged.join('\n'));
    for (const line of logged) assert.doesNotMatch(line, /nobody clicked it just before/, line);
  }
  // A system browser that fails still uses the press up: the address was handed over once.
  const realError = console.error;
  console.error = () => {};
  try {
    for (const openExternal of [() => { throw new Error('no browser'); }, () => Promise.reject(new Error('no browser'))]) {
      const tried = [];
      const logged = [];
      const contents = fakeContents();
      lockDownContents(contents, { openExternal: (url) => { tried.push(url); return openExternal(); }, log: (m) => logged.push(m), now: contents.now });
      contents.click();
      assert.equal(contents.pageNavigates('https://example.com/first'), 'stopped');
      contents.windowOpen({ url: 'https://example.com/second', disposition: 'foreground-tab' });
      await settle();
      assert.deepEqual(tried, ['https://example.com/first']);
      assert.deepEqual(logged, [nobodyClickedLine('window.open')]);
    }
  } finally {
    console.error = realError;
  }
});
