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
//              will-navigate and window.open only right after a person's click, and one per
//              click: lockDownContents);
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

// Outside links nobody clicked. Electron 45's navigation events and window-open details do not say
// whether a person started them (electron.d.ts: WebContentsWillNavigateEventParams, HandlerDetails),
// but the main process sees real input before the page acts on it: 'before-mouse-event' and
// 'before-input-event' on the window's contents. A page's own script or markup (location.href,
// el.click(), form.submit(), window.open, a <meta refresh>) makes no such input. So an http(s)
// address from will-navigate or window.open opens in the system browser only if a real click (left
// or middle button up; of a double-click, its first click only), Enter or Space came at most
// USER_INPUT_MS before it, and only the first such address after that press: opening it uses the
// press up. Every other one is stopped and logged. This is a heuristic: a script that runs within
// that time after a real click (or markup that a click makes the page show) can still get its one
// address through.
/** How long after a real click, Enter or Space an http(s) link may still open outside, in ms. */
export const USER_INPUT_MS = 1000;
const NOBODY_CLICKED = 'nobody clicked it just before (a page or a script started it), so it is not opened in the system browser';
// One press counts once (checked in a real Electron 45 window, 2026-11-29): a click counts on its
// button up (the page acts on the click after it), never its button down. A double-click or
// triple-click is one press: Chromium numbers the clicks of a quick run on one spot (clickCount 1,
// 2, 3 on the button down), and only the first click of the run counts (2026-12-04: when every
// click counted, an ordinary double-click opened the same link twice). The button up usually has
// its button down's number, but when the pointer moved out of the system's double-click square
// (about 2 px each way) while the button was down, Chromium sends that button up with clickCount 0,
// and the page still gets the second click (2026-12-05, mouse messages posted to a real Electron 45
// window: a double-click whose second click moved 3 px while held opened the link twice). So a
// button up counts only if neither it nor the button down that started it is numbered above 1. A
// button up that gives no clickCount, or 0, counts as a first click when its button down did not
// say 2 or more, or when no button down was seen. Enter counts on its key down only (a focused link
// follows, a form sends, on Enter's key down; its key up comes a moment later from a real keyboard,
// and counting it too let one Enter open two addresses). Space counts on its key up only (a focused
// button presses on Space's key up). A key the system repeats while it is held down (isAutoRepeat)
// never counts. Electron reports a raw key down as 'keyDown'.
const isRunClick = (mouse) => mouse.clickCount > 1;
// -> (mouse event) => whether it is a click that counts. It keeps, per button, whether that button's
// last button down was a later click of a run, until its button up.
function clickCounter() {
  const downOfRun = new Map();
  return (mouse) => {
    if (!mouse || (mouse.button !== 'left' && mouse.button !== 'middle')) return false;
    if (mouse.type === 'mouseDown') {
      downOfRun.set(mouse.button, isRunClick(mouse));
      return false;
    }
    if (mouse.type !== 'mouseUp') return false;
    const ofRun = downOfRun.get(mouse.button) === true;
    downOfRun.delete(mouse.button);
    return !ofRun && !isRunClick(mouse);
  };
}
const isPress = (input) => !!input && input.isAutoRepeat !== true
  && ((input.type === 'keyDown' && input.key === 'Enter') || (input.type === 'keyUp' && input.key === ' '));

// Hand a link to the system browser. If that fails (no browser, the system refuses), the app window
// stays as it is: the link simply does not open.
function openOutside(openExternal, url) {
  const href = new URL(url).href; // what was checked is what is opened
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
 * `log` gets one line for every address the rules block, with why (default: console.warn). The line
 * names only the address's scheme and host (describeUrl). `now` is a millisecond clock for the
 * "nobody clicked" check (default: performance.now; the tests pass their own).
 */
export function lockDownContents(contents, { openExternal, log = (message) => console.warn(message), now = () => performance.now() } = {}) {
  if (typeof openExternal !== 'function') {
    throw new TypeError('lockDownContents needs openExternal (shell.openExternal, or the self-test recorder).');
  }
  if (typeof log !== 'function') throw new TypeError('lockDownContents: log must be a function.');
  if (typeof now !== 'function') throw new TypeError('lockDownContents: now must be a function.');
  const blocked = (what, url, reason) => {
    try { log(`Plannr: blocked ${what} to ${describeUrl(url)}, because ${reason}.`); } catch { /* a log that fails changes nothing */ }
  };
  // The last real click, Enter or Space in this window that has not opened an outside link yet
  // (see USER_INPUT_MS above).
  let lastInput = -Infinity;
  const isClick = clickCounter();
  contents.on('before-mouse-event', (_event, mouse) => { if (isClick(mouse)) lastInput = now(); });
  contents.on('before-input-event', (_event, input) => { if (isPress(input)) lastInput = now(); });
  const someoneClicked = () => now() - lastInput <= USER_INPUT_MS;
  // An http(s) address from will-navigate or window.open: to the system browser if a person just
  // clicked and that press has not opened one yet, else blocked and logged. The press is used up
  // before the address is handed over, so it is used up even if the system browser fails. An own
  // page or a blocked address never gets here, so it does not use a press up.
  const outsideLink = (what, url) => {
    if (!someoneClicked()) {
      blocked(what, url, NOBODY_CLICKED);
      return;
    }
    lastInput = -Infinity;
    openOutside(openExternal, url);
  };
  // The URL is on the event; the second argument is Electron's deprecated copy of it.
  const urlOf = (event, deprecatedUrl) => (event && typeof event.url === 'string' ? event.url : deprecatedUrl);
  // will-navigate, the main frame (a link click, location.href = ..., a form, <meta refresh>): an
  // own page goes ahead in this window; anything else is stopped, and an http(s) link a person just
  // clicked goes to the system browser instead.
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
  // allows nothing new); an http(s) link a person just clicked goes to the system browser;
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
