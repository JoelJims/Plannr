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
//   'external' http and https links open in the system browser, never inside the app;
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
 * names only the address's scheme and host (describeUrl).
 */
export function lockDownContents(contents, { openExternal, log = (message) => console.warn(message) } = {}) {
  if (typeof openExternal !== 'function') {
    throw new TypeError('lockDownContents needs openExternal (shell.openExternal, or the self-test recorder).');
  }
  if (typeof log !== 'function') throw new TypeError('lockDownContents: log must be a function.');
  const blocked = (what, url, reason) => {
    try { log(`Plannr: blocked ${what} to ${describeUrl(url)}, because ${reason}.`); } catch { /* a log that fails changes nothing */ }
  };
  // The URL is on the event; the second argument is Electron's deprecated copy of it.
  const urlOf = (event, deprecatedUrl) => (event && typeof event.url === 'string' ? event.url : deprecatedUrl);
  // will-navigate, the main frame (a link click, location.href = ..., a form, <meta refresh>): an
  // own page goes ahead in this window; anything else is stopped, and an http(s) link goes to the
  // system browser instead.
  contents.on('will-navigate', (event, deprecatedUrl) => {
    const url = urlOf(event, deprecatedUrl);
    const { action, reason } = linkDecision(url);
    if (action === 'app') return;
    event.preventDefault();
    if (action === 'external') openOutside(openExternal, url);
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
  // allows nothing new); an http(s) link goes to the system browser; anything else does nothing.
  contents.setWindowOpenHandler(({ url } = {}) => {
    const { action, reason } = linkDecision(url);
    if (action === 'app') {
      // After the handler has answered, so the load does not run inside Chromium's window-open call.
      Promise.resolve().then(() => contents.loadURL(url)).catch((e) => console.error('Plannr: the page could not be opened:', e && e.message));
    } else if (action === 'external') {
      openOutside(openExternal, url);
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
