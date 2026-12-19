# Plannr desktop (trial)

**Trial.** This folder is a first, minimal try of the desktop app from
`docs/cross-platform-plan.md` (§4.4 and §5). It has an unsigned trial installer (below); it is not
released and not supported.
Nothing outside this folder depends on it.

## What it is

- A minimal Electron app (Electron `45.3.2`, pinned exactly in `desktop/package.json`).
- It shows the same pages as the phone, from `public/`.
- `/api/...` is answered inside the app by the shared core (`core/routes/*`), registered the same
  way as in `server.js` and `public/local-api.js` (`desktop/core-api.js`).
- The data is one SQLite file, `plannr.db`, in Electron's userData folder, through `db.js` and
  `node:sqlite`. It is a new, empty database. The app never opens `data/plannr.db`.

## How to run it

```
cd desktop
npm install
npm start
```

- `npm install` here installs Electron into `desktop/node_modules` only (git-ignored). It does not
  touch the root `node_modules`.
- To use a test folder instead of the real userData folder, set `PLANNR_DESKTOP_USERDATA` to an
  empty folder first. Use this for every test and trial.
- Only one copy runs at a time (single-instance lock), so two windows never open the same file.

## Installing the trial on Windows

An **unsigned** Windows installer of the trial, for trying it out. Confirmed by a per-user install
on Windows 11 on 2026-12-19 (`Plannr Trial Setup 0.1.0.exe` built from `6c8dd3c`).

**Build it** (from the project root; the settings are in `electron-builder.yml`):

```
npm ci
cd desktop; npm ci; cd ..
npm run sync:public-modules
npx electron-builder --win
```

The installer is `dist-desktop\Plannr Trial Setup 0.1.0.exe` (git-ignored). Check its SHA-256
(`Get-FileHash <file>`) before you run a copy someone gave you.

**Install it:**
1. Double-click the installer.
2. Windows shows "Windows protected your PC", because the build is not signed. Click
   **More info**, check that the publisher is "Unknown publisher", then click **Run anyway**.
3. Choose **Only for me** (no administrator rights needed), keep the suggested folder, click
   **Install**, then **Finish**. It installs to `%LOCALAPPDATA%\Programs\Plannr Trial` and adds
   "Plannr Trial" to the Start menu.
4. Start "Plannr Trial" from the Start menu. The first start takes about 15 seconds and shows an
   empty Plannr: the app has a database of its own and never opens `data/plannr.db` or the phone's.

**Where the data is:** `%APPDATA%\plannr` (`C:\Users\<you>\AppData\Roaming\plannr`; press Win+R and
type `%APPDATA%\plannr`). The Plannr data is the one file `plannr.db` in it; everything else there
(`Cache`, `GPUCache`, `Local Storage`, `Preferences`, ...) is Electron's own. The folder is named
after the package name, not "Plannr Trial" (`docs/cross-platform-plan.md` §4.4; the owner decided on
2026-12-19 to keep `plannr`, §10). To keep a copy, close the app first, then copy `plannr.db`.

**Uninstall it:** Settings → Apps → Installed apps → "Plannr Trial 0.1.0" → ⋯ → **Uninstall**.
Uninstalling keeps the data folder on purpose (`deleteAppDataOnUninstall: false`); to remove the
trial data too, delete `%APPDATA%\plannr` yourself afterwards.

## Self-test

The app can test itself. It opens its normal window (the same options, preload and request filter)
and drives the page from the main process with `webContents.executeJavaScript`. There is no remote
debugging port, no IPC and no network. This replaces the Playwright launch, which timed out.

The easy way runs the app twice, from the repository root:

```
node desktop/smoke.js              (makes a new folder in the system temp folder)
node desktop/smoke.js <folder>     (makes a new folder inside <folder>)
```

It prints each step and then `SMOKE PASS` (exit code 0) or `SMOKE FAIL` (exit code 1). The test
folder is kept, and its path is printed. A window opens for about 20 seconds per run.

The two runs, by hand (PowerShell, in `desktop/`, on a new empty folder):

```
$env:PLANNR_DESKTOP_USERDATA = '<absolute path of a new empty folder>'
npx electron . --self-test=write
npx electron . --self-test=verify
```

- `--self-test=write`, in this order:
  1. the window checks (below), the security checks (below) and the link checks (below), on Home;
  2. it opens Cash Inflow, adds an entry with a unique reason through the form, edits it (amount and
     reason, with the "Save changes?" dialog) and checks that the edited row shows and is saved. It
     leaves `plannr-self-test.json` in the folder;
  3. still on Cash Inflow, its own "Back" link must open Cash Flow in the same window
     (`own-page-anchor-opens-in-app`, below);
  4. last, the window itself is sent to `https://plannr-selftest.invalid/` and the request filter
     must cancel it (`ERR_BLOCKED_BY_CLIENT`, not a DNS error). It is last because Chromium then
     shows its error page in another renderer process, and a load back to `app://plannr` after that
     sometimes waited 30 s and failed with `ERR_FAILED`.
- `--self-test=verify` (a restart on the same folder): the same window, security and link checks,
  then the edited entry is still on the Cash Inflow page and in `/api/cash-in`, then Cash Inflow's
  "Back" link, then the request filter check.
- The window checks (`window-shown`): the window is visible, not minimised, its content area has a
  non-zero width and height, it is on `app://plannr/home.html` and not loading, and the page itself
  reports a complete document, a non-zero viewport and the Home navigation visible.
- The security checks: the page has no `require`, `process`, `module` or `Buffer`;
  `window.plannrDesktop` is exactly `{ runtime: 'desktop' }` and frozen; the running window has
  `contextIsolation` and `sandbox` on and `nodeIntegration` and `webviewTag` off; a page request to
  `https://plannr-selftest.invalid/` fails. `.invalid` never resolves. (Electron does not report
  `navigateOnDragDrop` back, so only the node tests check it.)
- The link checks, in the real window (see "Links" below). In self-test mode the window's
  `openExternal` is a recorder (`linkRecorder()` in `self-test.js`), not `shell.openExternal`, so no
  real browser ever opens; the outside links also go to the `.invalid` address. The recorder also
  stands in for the question "Open this link in your browser?", so no real dialog shows: each step
  tells it the answer (Open or Cancel, given at once or held until the step lets it go), and it
  keeps every question it was asked (the address, the message, the detail and the buttons). It
  also keeps the link rules' log lines. Each check watches every `will-navigate`, sub-frame
  `will-frame-navigate` and `will-redirect` (and whether the link rules stopped it), what loaded in
  any frame (`did-frame-navigate`) and what did not (`did-fail-provisional-load`, with the wall that
  stopped it), the questions, the recorder, new windows and webviews. Every check of an outside
  link checks that exactly the expected addresses were asked about, once each, with the message
  "Open this link in your browser?", the detail `https://plannr-selftest.invalid/` and the buttons
  Open and Cancel. Every other check (`file:`, frames, webviews, redirects, own pages) checks that
  nothing was asked:
  - `link-https-goes-outside`: a visible `https://plannr-selftest.invalid/?link` link on Home,
    clicked with real input (`webContents.sendInputEvent`, a left button down and up on it), is
    stopped and asked about once; the recorder answers Open, the page stays the same document, and
    the recorder holds exactly that URL;
  - `link-https-cancel-opens-nothing`: the same with its own address, answered Cancel. It is asked
    about once, nothing is recorded, the link rules log exactly one line, "did not open ... because
    the person chose Cancel", and the page stays the same document;
  - `link-https-enter-goes-outside`: as `link-https-goes-outside`, with Enter pressed on the focused
    link (real input);
  - `window-open-https-goes-outside`: a visible button whose click calls
    `window.open('https://plannr-selftest.invalid/?window-open')`, clicked with real input and
    answered Open: `window.open` answers `null`, no window is made, the page stays, and the recorder
    holds exactly that URL;
  - `link-https-middle-click-goes-outside` and `link-target-blank-goes-outside`: a visible link
    clicked with the middle button, and a visible `target="_blank"` link clicked with the left button
    (Chromium hands both to the window-open handler), answered Open: no window is made, the page
    stays, and the recorder holds exactly that URL, once;
  - `link-file-blocked`: a `file:` link changes nothing, nothing is asked and nothing is recorded.
    Chromium refuses the `file:` link before `will-navigate`, so that step can only show that
    nothing opens, and its detail says so; `test/desktop-links.test.js` proves that the rule blocks
    `file:` (and `mailto:`);
  - `form-post-goes-outside` and `form-get-goes-outside`: a form sent to the `.invalid` address
    (POST, then GET) by a real click on its submit button is stopped and asked about once; on Open
    the page stays, and the recorder holds the form's address (for GET, with the field in its
    query; a POST's fields are not passed on);
  - `no-click-meta-refresh-asks`, `no-click-script-location-asks`,
    `no-click-script-link-click-asks`, `no-click-script-form-submit-asks` and
    `no-click-script-window-open-asks`: the page sends itself to the `.invalid` address with nobody
    clicking: a `<meta http-equiv="refresh">` put in as markup (no script, as an unescaped value put
    into `innerHTML` would be), a script's `location.href`, a script's `el.click()` on a link, a
    script's `form.submit()` (POST) and a script's `window.open`. Before each, the self-test sends
    no real input for 1.3 s (`QUIET_MS`), so what an earlier click still brings is not counted. Each
    is stopped and asked about once, like a link a person clicked. The recorder answers Cancel, the
    link rules log exactly one line, "did not open ... because the person chose Cancel", nothing is
    recorded, and the page stays the same document;
  - `window-open-flood-asks-once`: a script in the page calls `window.open` to the `.invalid`
    address every 25 ms for 2 s, and one real click on a visible outside link comes 0.3 s in. The
    recorder holds the first question open (a person still reading it) until the flood is over, then
    answers Open. There must be exactly one question (for the script's first call, or for the link
    if the main process saw it first), nothing in the recorder before the answer and exactly that
    one address after it, every other call and the link (if it was not the one) logged "blocked ...
    because only one question is asked at a time", and the page the same document. The calls run in
    the page through `executeJavaScript`, not from a timer in the page: Chromium slows a page's
    timers down while its window is covered (a first try made 79 calls in one run and 2 in the next);
  - `double-click-opens-one-outside-link`: a real double-click on a visible outside link, its two
    clicks numbered 1 and 2 (`clickCount`), as the system numbers a double-click's clicks. Each try
    clicks its own address (`?double-click-link&try=1`, 2, 3), so a navigation that comes late is
    never taken for a later try's. The recorder answers Open at once, so the question is closed
    again before the second click: the step checks the double-click rule, not the one question at a
    time. The second click is sent once the first click's navigation has reached the link rules (at
    least 120 ms, at most 400 ms after the first click); by then the link has been asked about once
    and recorded once, and nothing is logged. The second click's navigation reaches the link rules
    too. It is not asked about, and it is the one line logged, "blocked ... because a double-click,
    triple-click or held Enter asks only once". The link is still asked about and recorded once, and
    the page stays the same document. A try proves nothing either way only for what was measured:
    the second click's navigation did not reach the link rules within 5 s (there is nothing to see),
    or it reached them before the question was answered (then the one-question-at-a-time rule
    stopped it, whatever the double-click rule does). Such a try is kept in the step's detail and
    tried again, up to three tries. Anything else that is wrong ends the step at once: the link asked
    about or recorded twice, or not at the first navigation; a navigation not stopped, or to another
    address (so a second-click navigation more than 5 s late comes during the next try and fails
    it); a log line missing or extra. After the last try the step waits 1.3 s after its last click,
    and anything that reached the link rules, the questions or the recorder after the last try's
    count fails the step;
  - `iframe-outside-not-loaded`: an `<iframe>` pointed at the `.invalid` address loads nothing,
    nothing is asked or recorded, no window is made and the page stays. Its detail names the wall
    that stopped it: today the Content Security Policy (`frame-src`, `ERR_BLOCKED_BY_CSP`), before
    `will-frame-navigate` is ever sent;
  - `webview-tag-inert`: a `<webview>` pointed at the `.invalid` address stays a plain element and
    never attaches;
  - `redirect-outside-blocked`: an own address that redirects to the `.invalid` address (served only
    in self-test mode: `selfTestRedirect` in `self-test.js`, answered by `main.js`), first clicked as
    a link and then loaded with `webContents.loadURL`. The own address goes ahead, both redirects are
    stopped and logged, nothing is asked or recorded, and the page stays the same document;
  - `own-page-button-opens-in-app`: Home's own "Cash flow" button (its script sets `location.href`)
    opens `app://plannr/cash-flow.html` in the same window, the navigation was not stopped, nothing
    is asked or recorded, and the Cash Flow page loads;
  - `own-page-anchor-opens-in-app`, on Cash Inflow after the entry steps: the page's own "Back"
    link, a real `<a class="ci-back" href="/cash-flow.html">` with no target, is clicked and must do
    the same. This is the link that did nothing while every navigation was blocked.
- Each run prints one JSON line, `{ "selfTest": "write"|"verify", "ok": true|false, "steps": [...] }`,
  and exits 0 or 1. It stops at the first failed step, except the five `no-click-...` steps,
  `window-open-flood-asks-once` and `double-click-opens-one-outside-link`: each leaves the window
  as it was even when it fails (every next step checks that), so one run shows all seven.
- The link checks fail when a link rule is broken: with http(s) links let into the window,
  `link-https-goes-outside` fails (the window leaves Home for an error page and nothing is recorded);
  with own pages blocked, `own-page-button-opens-in-app` fails (the window stays on Home), and with
  that step also left out, so the run gets to Cash Inflow, `own-page-anchor-opens-in-app` fails (the
  navigation to Cash Flow is stopped and the window stays on Cash Inflow). These were tried as
  temporary edits (2026-11-28). `redirect-outside-blocked` failed before redirects had their own
  rule (2026-11-29): both redirects were in the recorder, so a normal start would have opened the
  browser for them. On 2026-12-06, with the link rules already asking but the steps not yet
  changed, the run failed in exactly the six steps that then changed: the five `no-click-...`
  steps (each address was asked about and recorded) and the flood step (its addresses were
  recorded more than once); every other step passed.
  `double-click-opens-one-outside-link` failed before only a double-click's first click counted
  (2026-12-04): the link was in the recorder twice and nothing was logged; every other step passed.
  Until 2026-12-05 every try of that step clicked the same address and sent its second click
  120 ms after the first whatever had happened, so a late navigation could be counted for the next
  try: with the link rules planted to count every click again, try 1's second navigation made
  1.6 s late and try 2's first click kept busy for 250 ms (a scratch harness in a real window),
  the step passed on try 2 (four clicks, three navigations). Now it fails there: the link is in
  the recorder twice.
- It refuses to start (one JSON line, exit 1, before any window or database) without
  `PLANNR_DESKTOP_USERDATA` set to an absolute path; `write` also needs a new or empty folder, and
  `verify` needs the folder of a `write` run. So it never adds an entry to real data.

## Links

The owner's decision: **links with credentials stay blocked; http and https links ALWAYS open in
the system browser, never in the app window; Plannr's own pages stay in the window; block
everything else.**

The owner's decision of 2026-12-06 (pull request #10): **Replace the 1-second rule with a
confirmation dialog: "Open this link in your browser?" Keep the double-click protection. Drop the
mailto: self-test step. Stays a draft.**

One function, `linkAction(url)` in `security.js`, decides where an address may go:

| Address | What happens |
|---|---|
| Plannr's own pages, `app://plannr/...` (the one origin `main.js` serves) | Stay in the app window |
| `http://` and `https://`, any host (also `localhost`) | Open in the system browser (`shell.openExternal`), never in the app window |
| A user name or password in it (`https://user:pass@...`, `https://plannr@evil.example/`, which goes to `evil.example`) | Blocked, never opened |
| Everything else | Blocked: `file:`, `javascript:`, `data:`, `blob:`, `about:`, `mailto:`, `tel:`, `ftp:`, `ws:`, `chrome:`, `devtools:`, any other scheme, another `app:` host (`app://plannr.evil/`, `app://other/`, `app://plannr:8080/`), a URL with spaces or control characters (Chromium's own URLs never have them; such a string could be read differently by the program that opens it) and anything that is not a valid absolute URL |

Chromium drops a user name, a password and a port from an `app:` address before the link rules see
it: a link or `window.open` to `app://user@plannr/x`, `app://user:pw@plannr/x` or
`app://plannr:8080/x` reaches them as `app://plannr/x` and opens as an own page (checked in a real
Electron 45 window, 2026-11-29). So in practice the user-name rule matters for http(s) addresses;
for `app:` the table says what the rule does if such an address ever reaches it (the node tests
check that).

`lockDownContents` applies it to every way an address can reach the window (Electron 45 events,
`node_modules/electron/electron.d.ts`):

| Way in | Own page | http(s) | Everything else |
|---|---|---|---|
| `will-navigate`: the main frame, started by the page (a click, `location.href`, a form GET or POST, `<meta refresh>`, `history.back()`/`forward()`) | Goes ahead | Stopped and asked about (below); opened in the system browser only on Open, else logged and **not** opened | Stopped, logged |
| `setWindowOpenHandler`: `window.open` (any features, `noopener`, a name), `target="_blank"`, a form with `target="_blank"`. Always `deny`: never a second window | Loads in the same window (as a plain GET) | Asked about (below); opened in the system browser only on Open, else logged and **not** opened | Logged |
| `will-frame-navigate` in a sub-frame (an `<iframe src>`, a frame's own link or location, a form or `window.open` aimed at a frame's name) | Goes ahead | Stopped, logged, never asked about, **not** opened: a frame is not a link anyone clicked | Stopped, logged |
| `will-redirect`: a server redirect, in any frame, also for a load the app started itself (`loadURL`) | Goes ahead | Stopped, logged, never asked about, **not** opened: a redirect is not a link | Stopped, logged |
| `will-attach-webview` | Destroyed, logged | Destroyed, logged | Destroyed, logged |
| `did-create-window` (never sent, since window-open always denies) | Destroyed, logged | Destroyed, logged | Destroyed, logged |

- Every block, and every outside address not opened, writes one log line with why (`console.warn`;
  the recorder in self-test mode). It names only the address's scheme and host (`describeUrl`),
  never a user name, password, path or query.
- A frame or redirect to an http(s) address is never asked about or opened outside: neither is a
  link anyone clicked.
- The question. Every http(s) address from `will-navigate` or `window.open` is asked about before
  anything opens. `lockDownContents` gets the question as its `confirmOpen(url)` option. In a normal
  start, `main.js` shows `dialog.showMessageBox` on the window the link came from, with the options
  from `openQuestion(url)` in `security.js`:
  - the message "Open this link in your browser?";
  - under it, where the link goes: the scheme, the host (with any port) and the path, such as
    `https://example.com/page`. Never the query or the fragment: they can be long, and hold a
    password or personal data. When the address is longer than 200 characters, only its path is
    cut, and it ends in "…". The host is never cut, since it says where the link really goes: a
    host longer than that shows in full, with the path cut to "/…";
  - two buttons, Open and Cancel. Cancel is the default button, and the answer to Escape and to
    closing the dialog, so Enter on the default button, Escape and closing the dialog all mean
    Cancel.
- Only Open opens the address in the system browser, exactly as it was asked about. Cancel opens
  nothing and logs one line, "did not open ... because the person chose Cancel". Nothing opens,
  and one line is logged, when the question cannot be asked ("because the question could not be
  asked": `confirmOpen` throws or fails) or when the window is gone before or after the question
  ("because the window is gone").
- Every outside address is asked about, whoever started it: a person's click, Enter or Space, or
  the page itself (a `<meta refresh>`, a script's `location.href`, `el.click()`, `form.submit()` or
  `window.open`, or markup that got in through `innerHTML`). Own pages never ask, and neither do
  addresses with a user name or password or any other blocked address: they are blocked first. No
  Plannr page links outside (`index.html`'s refresh goes to `home.html`, an own page), so every
  outside navigation the app sees today comes from unexpected content.
- One question at a time, per window. An outside address that comes while the question is open is
  stopped and logged, "blocked ... because only one question is asked at a time", with no second
  question. So a burst of `window.open` calls gives one question; a script that keeps calling asks
  again after each answer.
- A double-click asks once (the double-click protection). Electron 45's navigation events and
  window-open details do not say which click, if any, started them
  (`WebContentsWillNavigateEventParams`, `HandlerDetails` in `electron.d.ts`), but the main process
  sees real input before the page acts on it (`before-mouse-event`, `before-input-event`). A press
  is a click on its button up (left or middle), Enter on its key down (a focused link follows, a
  form sends) or Space on its key up (a focused button presses), and it starts a new run. Chromium
  numbers the clicks of a quick run on one spot (`clickCount` 1, 2, 3 on the button down), and a
  page follows a double-clicked link once per click. A button up is a later click of the run if it
  or the button down that started it is numbered above 1; a key down the system repeats while Enter
  is held (`isAutoRepeat`) is a later press too, since a held Enter follows a focused link again.
  Once a run has asked about an outside address and has had a later click, every outside address
  up to the next new press is stopped and logged, "blocked ... because a double-click, triple-click
  or held Enter asks only once", with no second question: the rules cannot tell which click an
  address came with. So a double-click on an outside link asks once, also when its second click
  arrives after the question was closed, and the first click's answer stands. If the second click
  arrives while the question is still open, the one-question-at-a-time rule stops it instead.
- When the pointer moves out of the system's double-click square (about 2 px each way) while the
  button is down, Chromium sends that button up with `clickCount` 0, and the page still gets the
  second click and a `dblclick`. Its button down was numbered 2, so it is still a later click, and
  the double-click still asks once. A button up with no number, or 0, after a button down numbered
  1 (or none) is a new press. The numbering is kept per button: a middle button down numbered 2
  does not make the next left click a later click. A page's `dblclick` listener on something that
  is not a link still asks once (no outside address was asked about in that run).
  Two clicks further apart in time or place than the system takes for a double-click are two
  presses (Chromium numbers both 1, and the page gets two clicks and no `dblclick`), so each can
  ask.
- The known corner: after a double-click, triple-click or held Enter that asked, every outside
  address up to the next new press is stopped without a question, also one the page starts on its
  own that has nothing to do with the double-click. The next click, Enter or Space starts a new run,
  and the next outside address asks again. A single click that asked leaves nothing behind: the
  next outside address asks, also one the page starts on its own.
- Until 2026-12-04 every click of a run counted: an ordinary double-click opened the same link
  twice and a triple-click three times. Until 2026-12-05 a double-click whose second click moved
  3 px or more while held still opened the link twice (its button up said 0).
- A file or link dropped on the window never navigates (`navigateOnDragDrop: false`).
- The system browser gets the URL as parsed, so what was checked is what opens. If it cannot open,
  the window stays as it is.
- Other walls stay behind the link rules: the Content Security Policy (`default-src 'self'`, so
  frames only from `app://plannr`; `object-src 'none'`, so no `<embed>` or `<object>`;
  `frame-ancestors 'none'`, so the pages refuse to be framed at all); the request filter cancels
  every request that is not `app://plannr/`; and every permission is denied, including Electron's
  `openExternal` permission for links to other programs. The policy has no `form-action`, so a form
  sent to an outside address reaches `will-navigate` and is asked about, as a link would be.

## Files

| File | What it does |
|---|---|
| `main.js` | The main process: the `app://plannr` scheme, the window, the request block, the link question's dialog |
| `core-api.js` | The shared core on `userData/plannr.db`, answered in-process |
| `paths.js` | The path check for `app://plannr/...` (only files inside `public/`) |
| `security.js` | The window options, the request filter, the link rules (`linkAction`, `lockDownContents`), the question's options (`openQuestion`), the permission block |
| `preload.cjs` | The preload: one frozen object, `window.plannrDesktop = { runtime: 'desktop' }` |
| `self-test.js` | The self-test mode: the `--self-test` argument, the refusals, the steps, the link recorder |
| `self-test-page.js` | The self-test's page side (run in the window, never served or imported) |
| `smoke.js` | Runs the self-test twice, write then verify (not part of `npm test`) |

## What works

- The window opens `app://plannr/home.html`. The database file is created in userData.
- Every `/api` route of the shared core is registered.
- The node tests (`test/desktop-trial.test.js`, they run without Electron) check:
  - an entry written in one run is read back after a restart;
  - the path check refuses `..`, encoded `..`, backslashes, drive letters and `//`;
  - the preload exposes exactly `window.plannrDesktop` with the key `runtime`;
  - the window's security options;
  - only `app://plannr/` requests load; outside navigation and new windows are refused (an outside
    link is asked about first, and Cancel opens nothing); permissions are denied;
  - the main-process files have no `http`, `https`, `net`, `fetch` or `listen(`.
- The link rules (`test/desktop-links.test.js`, without Electron): the `linkAction` table, and every
  handler with a stand-in window contents that calls them in Electron 45's order (`will-frame-navigate`
  before `will-navigate`), a stand-in question (it answers Open, Cancel or nothing, at once or held
  open) and a stand-in system browser:
  - the question's options: the message "Open this link in your browser?", the buttons Open and
    Cancel, Cancel the default and the answer to Escape (`defaultId` and `cancelId` 1), and the
    address shown as scheme, host and path only, with only the path cut past 200 characters (a
    host longer than that shows in full);
  - own pages go ahead and are never asked about;
  - a main-frame http(s) link and `window.open` are stopped, asked about once and opened outside
    once on Open, with exactly the URL asked about. That holds whatever came first: no input
    at all (a script or `<meta refresh>`), a left, middle or right click, a button down only, mouse
    moves, Enter, Space, Enter's key up only, Space's key down only, a repeated Enter, other keys.
    Every outside address asks;
  - Cancel, or any answer but true, opens nothing and logs one line with the scheme and host only;
    a question that fails, and a window that is gone, open nothing and are logged;
  - one question at a time: a second link while the question is open is stopped and logged, and
    after the answer the next one asks; a 20-call `window.open` flood gives one question, after a
    click or with nobody clicking;
  - a held Enter asks once;
  - a double-click or triple-click asks once and opens once, with the question answered at once
    and with it still open (on a link, with the middle button, on a `target="_blank"` link, or a
    link with a `dblclick` listener that calls `window.open`; also when the last click's button up
    says 0 after a button down numbered 2 or 3, as when the hand moves during that click); a
    `dblclick` listener elsewhere asks once; a new click after the run asks again;
  - after a double-click has asked, outside addresses are stopped until the next new press (a
    click, Enter or Space), and a single click leaves nothing behind;
  - addresses with a user name or password, `file:`, `javascript:`, `mailto:` and the rest are
    blocked, never asked about, and nothing is opened; a sub-frame or redirect to http(s) is
    stopped, never asked about and not opened; none of these counts as the run's question;
  - window-open always answers deny, whatever its features; a webview never attaches; a window made
    anyway is destroyed; `navigateOnDragDrop` is off; a system browser that fails does not break the
    window; and the log lines say why, with only the scheme and host.
- Links between Plannr's own pages open in the window (Home's "Cash flow" button and Cash Inflow's
  "Back" link, both checked by the self-test).
- The smoke run passes (2026-12-06, Windows 11, Electron 45.3.2): write 34 steps, verify 32 steps.
  So the window opens, adding and editing an entry in it works, the entry is there after a restart,
  and the link rules, with the recorder answering the question, hold in the real window.
- The node tests for the self-test (`test/desktop-selftest.test.js`, `test/desktop-smoke.test.js`)
  run `main.js` with a stand-in for Electron. They check:
  - the refusals, the argument, and that the self-test window has exactly the normal security
    options and handlers;
  - that in a normal start an https link is first asked about with `dialog.showMessageBox` on the
    window it came from, with `openQuestion`'s options, and goes to `shell.openExternal` only when
    the answer is button 0 (Open); the answers 1 (Cancel, Escape, closing), 2 and -1 open nothing
    and log one line; an https link nobody clicked is asked about too;
  - that in self-test mode an outside link goes to the recorder (never `shell.openExternal`) and no
    real dialog shows; the recorder answers each question as the step tells it, Open or Cancel, at
    once or held until `release()`;
  - the list of steps, which of them go on after a failure, and that there is no `mailto:` step;
  - that the main process has no remote debugging, inspector, open port or network module.
- They also run the step `double-click-opens-one-outside-link` (`doubleClickStep`) on a stand-in
  window with the real link rules and a clock the test moves. A double-click that asks once and
  opens once passes in one try. With the link rules planted to ask and open on every click it fails
  on the first try. A try whose second navigation came while its question was open is tried again.
  A try whose second click makes no navigation is tried again, and three such fail. A late second
  navigation decides its own try, and one more than 5 s late fails the next try. A try whose first
  navigation came after its second click still decides. A navigation after the tries have looked
  fails the step.
- These desktop tests run in the first pass of `npm test` only (against `server.js`); they do not go
  through `test/helpers.js`, so the phone-code pass does not run them.

## What does not work yet

- The self-test never opens the real system browser and never shows the real dialog (by design:
  the recorder stands in for both). That a normal start asks with `dialog.showMessageBox` and hands
  http(s) links to `shell.openExternal` only on Open is checked only by the node tests with the
  Electron stand-in. Nobody has seen the real question on screen, pressed its buttons, Enter or
  Escape, or clicked an outside link in a normal window yet. Plannr's pages have no outside links
  today.
- A `file:` link is stopped by Chromium itself ("Not allowed to load local resource") before
  `will-navigate`, so the self-test shows that it is blocked but not that the link rule blocked it
  (the node tests cover the rule). The self-test has no `mailto:` step (the owner's decision of
  2026-12-06, quoted in "Links"); `test/desktop-links.test.js` proves that `mailto:` is blocked.
- An own page opened by a `<form target="_blank" method="post">` would load in the same window as a
  plain GET, without the form's data. No Plannr page has such a form. A form a person sends to an
  outside address opens that address in the system browser without its fields (POST) or with them in
  the query (GET).
- Not verified, for the question and the double-click protection:
  - a real mouse. A double-click asks once because Chromium numbers its clicks (`clickCount`).
    That was checked in a real Electron 45 window on Windows with `sendInputEvent`, and with mouse
    messages posted to the window (so Chromium numbered the clicks itself, also when the pointer
    moved while a button was down), not with a real mouse;
  - macOS and Linux. Only Windows 11 was tried, so neither the dialog nor the click numbering has
    been seen there;
  - screen readers and touch. Whether a screen reader reads the question and its buttons is not
    checked. A screen reader's "activate link" and a tap on a touch screen may not count as a press
    (the rules watch mouse buttons and the Enter and Space keys only). Such a link is still asked
    about, unless the last press was a double-click or held Enter that had asked (the known corner
    in "Links"). A touch tap made through the DevTools protocol in a scratch Electron 45 run reached
    the page only as `touchStart`/`touchEnd` and did not follow the link at all, so it proved
    nothing.
- After a double-click, triple-click or held Enter that asked, every outside address up to the next
  click, Enter or Space is stopped without a question, also one that has nothing to do with the
  double-click ("Links", the known corner). The person can click the link again.
- A page can still put the question up without anyone clicking (a script or `<meta refresh>`). The
  person sees where the link goes and can answer Cancel; nothing opens without Open.
- Plannr's pages have no outside links today, so none of this changes what a user sees now.
- Some rules cannot be reached in the real window, so only the node tests prove them: the sub-frame
  rule (the Content Security Policy stops an outside frame before `will-frame-navigate`, the pages
  refuse to be framed, and `about:blank`/`srcdoc` frames never send that event), the webview rule
  (`webviewTag` is off), the new-window rule (window-open always denies) and `navigateOnDragDrop`
  (Electron does not report it back, and a synthetic drop never navigates). The new-window rule was
  tried once in a scratch Electron 45 run with window-open forced to allow: each window was destroyed
  and nothing crashed.
- On a busy machine a page load took from 0.4 s to more than 15 s; the self-test waits up to 25 s
  for the Cash Flow page and 30 s per step.
- If `main.js` cannot load, Electron shows an error box and waits. The smoke run then stops after
  its time limit (3 minutes per run) with `SMOKE FAIL`.
- PDF export answers 501 ("not in the desktop trial yet").
- No "Save as" (`saveFile`), so a backup export cannot be saved from the window yet.
- No reminders or notifications.
- The pages run in "dev server" mode (the `X-Plannr-Dev-Server` marker). This stays as it is for
  now (decided 2026-11-25); there is no `desktop` mode in `public/runtime-mode.js`.
- Only an unsigned Windows trial installer (NSIS, see "Installing the trial on Windows"): no macOS or
  Linux build, no icon, no code signing, no auto-update. `@electron/fuses` is not set.

## Security settings

| Setting | Value |
|---|---|
| `contextIsolation` | `true` |
| `nodeIntegration` (also in workers and sub-frames) | `false` |
| `sandbox` | `true` |
| `webSecurity` | `true` |
| `spellcheck` | `false` (otherwise Electron downloads dictionaries) |
| `webviewTag`, `allowRunningInsecureContent`, `navigateOnDragDrop` | `false` |
| Pages | `protocol.handle` on the privileged `app://plannr` scheme. No HTTP server, no open port, no `file://` |
| Requests | `session.webRequest.onBeforeRequest` cancels every request that is not `app://plannr/` |
| Navigation | The link rules ("Links" above, where the owner's decisions are quoted): own pages load in the window; `will-navigate` and `setWindowOpenHandler` (always deny) stop every http(s) link and ask "Open this link in your browser?" in a dialog on the window (Open or Cancel; Cancel is the default and the answer to Escape and to closing it), and only Open hands the link to the system browser; one question at a time; a double-click, triple-click or held Enter asks once; an address with a user name or password, and everything else, is blocked without a question; `will-frame-navigate` and `will-redirect` allow only own pages and never ask or open anything; `will-attach-webview` and `did-create-window` destroy what they get; every block, and every link not opened, is logged |
| Permissions | Every permission request and check is denied |
| Content Security Policy | Sent with every page: only `app://plannr`; inline scripts are allowed because the pages use them |
| Main process | No network calls, no remote debugging, no inspector (tests check the source) |
| Self-test | The same window, options, preload, request filter and link rules; driven with `executeJavaScript`; outside links go to a recorder, never a real browser, and the recorder answers the question, so no real dialog shows |
