// The desktop trial's security settings (docs/cross-platform-plan.md §5.1), kept apart from main.js
// so the tests can check them without Electron.

/** The BrowserWindow options: Electron's secure defaults, set explicitly. */
export function windowOptions(preloadPath) {
  return {
    width: 1200,
    height: 820,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false, // otherwise Electron downloads dictionaries
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false, // a file or link dropped on the window never navigates it
    },
  };
}

/** Only the app's own scheme may load. Everything else (http, https, file, ws, data, ...) is cancelled. */
export const allowRequest = (url) => typeof url === 'string' && url.startsWith('app://plannr/');

// Where a link may go (the owner's decision, 2026-11-28; desktop/README.md, "Links"):
//   'app'      Plannr's own pages (app://plannr/...) open in the app window;
//   'external' http and https links open in the system browser, never inside the app (from
//              will-navigate and window.open only, and only after the person answers Open to
//              "Open this link in your browser?": lockDownContents);
//   'block'    everything else: file:, javascript:, data:, blob:, mailto:, tel:, ftp:, ws:, any
//              other scheme, another app: host (app://plannr.evil/, app://other/) and anything that
//              is not a valid absolute URL.
// A link with a user name or password is blocked too, http(s) or app:. The app never makes one, and
// it is a known way to dress up an address (https://plannr@evil.example/ goes to evil.example).
// Chromium hands the handlers canonical URLs, which never hold spaces or control characters; a
// string that does could be read one way here and another way by the program that opens it, so it
// is blocked.
export const linkAction = (url) => linkDecision(url).action;

/** linkAction with the reason for a block: { action, reason } (reason only when action is 'block'). */
export function linkDecision(url) {
  const block = (reason) => ({ action: 'block', reason });
  if (typeof url !== 'string') return block('it is not a valid absolute address');
  if (/[\u0000- \u007f]/.test(url)) return block('it has spaces or control characters in it');
  let u;
  try { u = new URL(url); } catch { return block('it is not a valid absolute address'); }
  if (u.username !== '' || u.password !== '') return block('it has a user name or password in it');
  // u.host includes any port, so app://plannr:8080/ is blocked as well.
  if (u.protocol === 'app:') return u.host === 'plannr' ? { action: 'app' } : block("it is another app: address, not one of Plannr's own pages");
  if (u.protocol === 'http:' || u.protocol === 'https:') return u.hostname !== '' ? { action: 'external' } : block('it has no host');
  return block(`${u.protocol} addresses are never opened`);
}

// What a log line may say about an address: its scheme and host (with any port), never a user
// name, password, path, query or fragment, which can hold a password or personal data.
export function describeUrl(url) {
  if (typeof url !== 'string') return '(not a valid address)';
  let u;
  try { u = new URL(url); } catch { return '(not a valid address)'; }
  return u.host ? `${u.protocol}//${u.host}` : u.protocol;
}

// The question before an http(s) link goes to the system browser (the owner's decision, 2026-12-06:
// "Replace the 1-second rule with a confirmation dialog"). main.js shows it with Electron's
// dialog.showMessageBox(window, openQuestion(url)). Button 0 is Open. Cancel is the default button
// (defaultId) and the answer when the dialog is closed or Escape is pressed (cancelId), so Enter on
// the default, Escape and closing the dialog all mean Cancel.
/** The question's text, word for word. */
export const OPEN_QUESTION = 'Open this link in your browser?';
/**
 * The longest address the question shows, in characters. Only the path is cut to keep it there, and
 * then ends in "…". The scheme and host are never cut, since the host says where the link really
 * goes: a host longer than this shows in full, with the path cut to "/…".
 */
export const QUESTION_ADDRESS_MAX = 200;
/**
 * The options for dialog.showMessageBox. The detail is where the link goes, so the person can judge
 * it: the scheme, the host (with any port; a name in other letters in Chromium's xn-- spelling, so
 * look-alike letters show) and the path. Never the query or fragment: they can be long, and hold a
 * password or personal data.
 */
export function openQuestion(url) {
  let shown;
  try {
    const u = new URL(url);
    const where = `${u.protocol}//${u.host}`;
    let pathname = u.pathname;
    if (where.length + pathname.length > QUESTION_ADDRESS_MAX && pathname.length > 1) {
      pathname = `${pathname.slice(0, Math.max(1, QUESTION_ADDRESS_MAX - where.length - 1))}…`;
    }
    shown = where + pathname;
  } catch {
    shown = '(not a valid address)';
  }
  return { type: 'question', message: OPEN_QUESTION, detail: shown, buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true };
}

// Why an http(s) address is not opened (lockDownContents's log lines).
const ONE_AT_A_TIME = 'only one question is asked at a time';
const RUN_ASKED = 'a double-click, triple-click or held Enter asks only once';
const CANCELLED = 'the person chose Cancel';
const NOT_ASKED = 'the question could not be asked';
const GONE = 'the window is gone';

// A double-click asks once (the owner's decision, 2026-12-06: "Keep the double-click protection").
// Electron 45's navigation events and window-open details do not say which click, if any, started
// them (electron.d.ts: WebContentsWillNavigateEventParams, HandlerDetails), but the main process
// sees real input before the page acts on it: 'before-mouse-event' and 'before-input-event' on the
// window's contents. A press is a click (left or middle button up), Enter (key down) or Space (key
// up). A double-click or triple-click is one press with later clicks: Chromium numbers the clicks of
// a quick run on one spot (clickCount 1, 2, 3 on the button down), and a link double-clicked is
// followed once per click (2026-12-04: an ordinary double-click opened the same link twice). The
// button up usually has its button down's number, but when the pointer moved out of the system's
// double-click square (about 2 px each way) while the button was down, Chromium sends that button
// up with clickCount 0, and the page still gets the second click (2026-12-05, mouse messages posted
// to a real Electron 45 window). So a button up is a later click if it or the button down that
// started it is numbered above 1; otherwise (also with no clickCount, or 0, after a first button
// down or none) it is a new first click. Enter counts on its key down (a focused link follows, a
// form sends, on Enter's key down); the key downs the system repeats while Enter is held
// (isAutoRepeat) are later presses of the same run, since a held Enter follows a focused link again
// on each. Space counts on its key up (a focused button presses on it). Electron reports a raw key
// down as 'keyDown'.
const isRunClick = (mouse) => mouse.clickCount > 1;
// -> (mouse event) => 'first' (a new press), 'later' (a later click of a run) or null (no click).
// It keeps, per button, whether that button's last button down was a later click of a run, until
// its button up.
function clickCounter() {
  const downOfRun = new Map();
  return (mouse) => {
    if (!mouse || (mouse.button !== 'left' && mouse.button !== 'middle')) return null;
    if (mouse.type === 'mouseDown') {
      downOfRun.set(mouse.button, isRunClick(mouse));
      return null;
    }
    if (mouse.type !== 'mouseUp') return null;
    const ofRun = downOfRun.get(mouse.button) === true;
    downOfRun.delete(mouse.button);
    return ofRun || isRunClick(mouse) ? 'later' : 'first';
  };
}
// (key event) => 'first', 'later' or null, as clickCounter.
function keyPress(input) {
  if (!input) return null;
  if (input.type === 'keyDown' && input.key === 'Enter') return input.isAutoRepeat === true ? 'later' : 'first';
  if (input.type === 'keyUp' && input.key === ' ' && input.isAutoRepeat !== true) return 'first';
  return null;
}

// Hand a link to the system browser. If that fails (no browser, the system refuses), the app window
// stays as it is: the link simply does not open.
function openOutside(openExternal, href) {
  try {
    const opening = openExternal(href);
    if (opening && typeof opening.catch === 'function') opening.catch((e) => console.error('Plannr: the link could not be opened in the system browser:', e && e.message));
  } catch (e) {
    console.error('Plannr: the link could not be opened in the system browser:', e && e.message);
  }
}

/**
 * The link rules (linkAction) on a window's contents. `openExternal` opens a URL in the system
 * browser: shell.openExternal in the app, a recorder in the self-test, so no real browser opens there.
 * `confirmOpen(url)` asks the person "Open this link in your browser?" and answers a promise of true
 * (Open) or anything else (Cancel): a dialog on the window in the app (main.js), a recorder in the
 * self-test, so no real dialog shows there. `windowGone()` answers true when the window these contents
 * belong to is gone (main.js asks the window; default: never). `log` gets one line for every address
 * the rules block or do not open, with why (default: console.warn). The line names only the address's
 * scheme and host (describeUrl).
 */
export function lockDownContents(contents, { openExternal, confirmOpen, windowGone = () => false, log = (message) => console.warn(message) } = {}) {
  if (typeof openExternal !== 'function') {
    throw new TypeError('lockDownContents needs openExternal (shell.openExternal, or the self-test recorder).');
  }
  if (typeof confirmOpen !== 'function') {
    throw new TypeError('lockDownContents needs confirmOpen (the question before an http(s) link opens: a dialog, or the self-test recorder).');
  }
  if (typeof windowGone !== 'function') throw new TypeError('lockDownContents: windowGone must be a function.');
  if (typeof log !== 'function') throw new TypeError('lockDownContents: log must be a function.');
  const say = (verb, what, url, reason) => {
    try { log(`Plannr: ${verb} ${what} to ${describeUrl(url)}, because ${reason}.`); } catch { /* a log that fails changes nothing */ }
  };
  const blocked = (what, url, reason) => say('blocked', what, url, reason);
  const notOpened = (what, url, reason) => say('did not open', what, url, reason);
  // The window is gone when its contents are destroyed or windowGone() says so. Both are needed: in a
  // real Electron 45 window, after BrowserWindow.destroy() the window says it is destroyed at once,
  // but its contents still say they are not for a while (11-107 ms, 2026-12-10), and an Open in that
  // gap opened the link (2026-12-07). A windowGone that throws counts as gone.
  const windowIsGone = () => {
    try { return windowGone() === true; } catch { return true; }
  };
  const gone = () => (typeof contents.isDestroyed === 'function' && contents.isDestroyed() === true) || windowIsGone();

  // The run of clicks the latest press started (see clickCounter above): whether an outside address
  // has been asked about since its first press, and whether it has had a later click (a double-click's
  // second click, a triple-click's third, a repeated Enter). A new press starts a new run.
  let run = { asked: false, repeated: false };
  const pressed = (kind) => {
    if (kind === 'first') run = { asked: false, repeated: false };
    else if (kind === 'later') run.repeated = true;
  };
  const isClick = clickCounter();
  contents.on('before-mouse-event', (_event, mouse) => pressed(isClick(mouse)));
  contents.on('before-input-event', (_event, input) => pressed(keyPress(input)));
  // Whether "Open this link in your browser?" is open now. One question at a time, per window.
  let asking = false;

  // An http(s) address from will-navigate or window.open (the navigation itself is always stopped).
  // It is asked about, and opened in the system browser only on Open, unless:
  //   - a question is open: it is stopped and logged, with no second question (so a script's
  //     window.open flood, or a double-click's second click while the person reads the question,
  //     gives one question);
  //   - the run of clicks it may have come with has asked already and has had a later click: it is
  //     stopped and logged. The rules cannot tell which click an address came with, so every
  //     outside address from then until the next new press is taken as the double-click's. So a
  //     double-click's second click that reaches the rules just after the question was answered
  //     does not ask again, and the first click's answer stands.
  // An own page or a blocked address never gets here: it never asks and does not count as asked.
  const outsideLink = (what, url) => {
    if (asking) {
      blocked(what, url, ONE_AT_A_TIME);
      return;
    }
    if (run.asked && run.repeated) {
      blocked(what, url, RUN_ASKED);
      return;
    }
    run.asked = true;
    // What is asked about is what is opened.
    ask(what, new URL(url).href).catch((e) => console.error('Plannr: the link could not be asked about:', e && e.message));
  };
  // Ask, then open on Open. Nothing opens if the window is gone (before or after the question), if
  // the question cannot be asked (confirmOpen throws or rejects), or on any answer but true.
  const ask = async (what, href) => {
    if (gone()) {
      notOpened(what, href, GONE);
      return;
    }
    asking = true;
    let answer;
    let failed = false;
    try {
      answer = await confirmOpen(href);
    } catch {
      failed = true;
    } finally {
      asking = false;
    }
    if (failed) notOpened(what, href, NOT_ASKED);
    else if (gone()) notOpened(what, href, GONE);
    else if (answer !== true) notOpened(what, href, CANCELLED);
    else openOutside(openExternal, href);
  };
  // The URL is on the event; the second argument is Electron's deprecated copy of it.
  const urlOf = (event, deprecatedUrl) => (event && typeof event.url === 'string' ? event.url : deprecatedUrl);
  // will-navigate, the main frame (a link click, location.href = ..., a form, <meta refresh>): an
  // own page goes ahead in this window; anything else is stopped, and an http(s) link is asked about
  // and goes to the system browser instead on Open.
  contents.on('will-navigate', (event, deprecatedUrl) => {
    const url = urlOf(event, deprecatedUrl);
    const { action, reason } = linkDecision(url);
    if (action === 'app') return;
    event.preventDefault();
    if (action === 'external') outsideLink('a link', url);
    else blocked('a link', url, reason);
  });
  // will-redirect: a server redirect, in any frame, for any navigation, also one nobody clicked (a
  // webContents.loadURL, such as the first page at start-up). An own page goes ahead; anything else
  // is stopped and logged, and an http(s) address is NOT opened in the system browser: a redirect
  // is not a link anyone clicked. (No Plannr page redirects.)
  contents.on('will-redirect', (event, deprecatedUrl) => {
    const url = urlOf(event, deprecatedUrl);
    const { action, reason } = linkDecision(url);
    if (action === 'app') return;
    event.preventDefault();
    blocked('a redirect', url, action === 'external'
      ? 'a redirect is not a link anyone clicked, so it is not opened in the system browser'
      : reason);
  });
  // will-frame-navigate: Electron sends it for every frame, before will-navigate. The main frame is
  // left to will-navigate above. In a sub-frame (an <iframe src>, a frame's own link or location, a
  // form or window.open aimed at a frame's name) only an own page may load. Anything else is
  // stopped and logged, and an http(s) address is NOT opened in the system browser: nobody clicked
  // it, and opening it would open browser tabs on its own. An event that does not say it is the
  // main frame is taken as a sub-frame. (Today the Content Security Policy's frame-src stops an
  // outside frame even before this event; this is the wall behind it.)
  contents.on('will-frame-navigate', (event) => {
    if (event && event.isMainFrame === true) return;
    const url = event && event.url;
    const { action, reason } = linkDecision(url);
    if (action === 'app') return;
    event.preventDefault();
    blocked('a frame', url, action === 'external'
      ? "a frame may show only Plannr's own pages, and it is not opened in the system browser because nobody clicked it"
      : reason);
  });
  // will-attach-webview: webviewTag is off (windowOptions), so a <webview> stays a plain element.
  // Should one ever be about to attach anyway, it is destroyed, whatever its address, and logged.
  contents.on('will-attach-webview', (event, _webPreferences, params) => {
    event.preventDefault();
    blocked('a <webview>', params && params.src, 'the app never shows a <webview> (webviewTag is off)');
  });
  // did-create-window: the window-open handler below always denies, so Electron never makes a
  // child window and never sends this. Should a window be made anyway, it is destroyed at once and
  // logged: the app is one window on one database.
  contents.on('did-create-window', (window, details) => {
    blocked('a new window', details && details.url, 'the app is one window (window.open is always denied)');
    try { window.destroy(); } catch { /* already gone */ }
  });
  // window.open and target=_blank never make a second window: the app is one window on one
  // database (the single-instance lock). An own page loads in the same window instead, so it opens
  // as a plain link would (a page can already go to its own pages with location.href, so this
  // allows nothing new); an http(s) link is asked about and goes to the system browser on Open;
  // anything else does nothing.
  contents.setWindowOpenHandler(({ url } = {}) => {
    const { action, reason } = linkDecision(url);
    if (action === 'app') {
      // After the handler has answered, so the load does not run inside Chromium's window-open call.
      Promise.resolve().then(() => contents.loadURL(url)).catch((e) => console.error('Plannr: the page could not be opened:', e && e.message));
    } else if (action === 'external') {
      outsideLink('window.open', url);
    } else {
      blocked('window.open', url, reason);
    }
    return { action: 'deny' };
  });
}

/** Every permission request and check is denied (the trial has no notifications yet). */
export function denyPermissions(session) {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
}
