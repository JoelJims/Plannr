# Plannr desktop (trial)

**Trial.** This folder is a first, minimal try of the desktop app from
`docs/cross-platform-plan.md` (§4.4 and §5). It is not packaged, not released and not supported.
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
  keeps the link rules' log lines. Each check watches every `will-navigate`, sub-frame
  `will-frame-navigate` and `will-redirect` (and whether the link rules stopped it), what loaded in
  any frame (`did-frame-navigate`) and what did not (`did-fail-provisional-load`, with the wall that
  stopped it), the recorder, new windows and webviews:
  - `link-https-goes-outside`: a visible `https://plannr-selftest.invalid/?link` link on Home,
    clicked with real input (`webContents.sendInputEvent`, a left button down and up on it), is
    stopped, the page stays the same document, and the recorder holds exactly that URL;
  - `link-https-enter-goes-outside`: the same with Enter pressed on the focused link (real input);
  - `window-open-https-goes-outside`: a visible button whose click calls
    `window.open('https://plannr-selftest.invalid/?window-open')`, clicked with real input:
    `window.open` answers `null`, no window is made, the page stays, and the recorder holds exactly
    that URL;
  - `link-https-middle-click-goes-outside` and `link-target-blank-goes-outside`: a visible link
    clicked with the middle button, and a visible `target="_blank"` link clicked with the left button
    (Chromium hands both to the window-open handler): no window is made, the page stays, and the
    recorder holds exactly that URL, once;
  - `link-file-blocked` and `link-mailto-blocked`: a `file:` and a `mailto:` link change nothing and
    nothing is recorded. Chromium refuses the `file:` link before `will-navigate`, so that step can
    only show that nothing opens, and its detail says so; `test/desktop-links.test.js` proves that
    the rule blocks `file:`;
  - `form-post-goes-outside` and `form-get-goes-outside`: a form sent to the `.invalid` address
    (POST, then GET) by a real click on its submit button is stopped, the page stays, and the
    recorder holds the form's address (for GET, with the field in its query; a POST's fields are not
    passed on);
  - `no-click-meta-refresh-blocked`, `no-click-script-location-blocked`,
    `no-click-script-link-click-blocked`, `no-click-script-form-submit-blocked` and
    `no-click-script-window-open-blocked`: the page sends itself to the `.invalid` address with
    nobody clicking (no real input for more than a second): a `<meta http-equiv="refresh">` put in
    as markup (no script, as an unescaped value put into `innerHTML` would be), a script's
    `location.href`, a script's `el.click()` on a link, a script's `form.submit()` (POST) and a
    script's `window.open`. Each is stopped, the link rules log exactly one line, "blocked ... because
    nobody clicked it just before", nothing is recorded, and the page stays the same document;
  - `one-click-opens-one-outside-link`: one real click on a visible outside link while a script in
    the page calls `window.open` to the `.invalid` address every 25 ms, from 0.3 s before the click
    to 1.7 s after it. Exactly one address is recorded (the link, or the `window.open` that came
    first after the click), every other call and the link (if it was not the one) are logged
    "because nobody clicked it just before", and the page stays the same document. The calls run
    in the page through `executeJavaScript`, not from a timer in the page: Chromium slows a page's
    timers down while its window is covered (a first try made 79 calls in one run and 2 in the next);
  - `double-click-opens-one-outside-link`: a real double-click on a visible outside link, its two
    clicks numbered 1 and 2 (`clickCount`), as the system numbers a double-click's clicks. Each try
    clicks its own address (`?double-click-link&try=1`, 2, 3), so a navigation that comes late is
    never taken for a later try's. The second click is sent once the first click's navigation has
    reached the link rules (at least 120 ms, at most 400 ms after the first click); by then the link
    is recorded once and nothing is logged. The second click's navigation reaches the link rules
    too and is the one line logged "because nobody clicked it just before"; the link is still
    recorded once, and the page stays the same document. A try proves nothing either way only for
    what was measured: the first click's navigation had not reached the link rules when the second
    click was due (the second click's press could then be the one that navigation used up, as when
    every click counted), or the second click's navigation came more than 950 ms after it (a little
    under the one second: rules that counted the second click would block it too) or not within
    5 s. Such a try is kept in the step's detail and tried again, up to three tries. Anything else
    that is wrong ends the step at once: the link recorded twice, or not at the first click; a
    navigation not stopped, or to another address (so a second-click navigation more than 5 s late
    comes during the next try and fails it); a log line missing or extra. After the last try the
    step waits until its clicks no longer count, and anything that reached the link rules or the
    recorder after the last try's count fails the step;
  - `iframe-outside-not-loaded`: an `<iframe>` pointed at the `.invalid` address loads nothing,
    nothing is recorded, no window is made and the page stays. Its detail names the wall that stopped
    it: today the Content Security Policy (`frame-src`, `ERR_BLOCKED_BY_CSP`), before
    `will-frame-navigate` is ever sent;
  - `webview-tag-inert`: a `<webview>` pointed at the `.invalid` address stays a plain element and
    never attaches;
  - `redirect-outside-blocked`: an own address that redirects to the `.invalid` address (served only
    in self-test mode: `selfTestRedirect` in `self-test.js`, answered by `main.js`), first clicked as
    a link and then loaded with `webContents.loadURL`. The own address goes ahead, both redirects are
    stopped and logged, nothing is recorded, and the page stays the same document;
  - `own-page-button-opens-in-app`: Home's own "Cash flow" button (its script sets `location.href`)
    opens `app://plannr/cash-flow.html` in the same window, the navigation was not stopped, nothing
    is recorded, and the Cash Flow page loads;
  - `own-page-anchor-opens-in-app`, on Cash Inflow after the entry steps: the page's own "Back"
    link, a real `<a class="ci-back" href="/cash-flow.html">` with no target, is clicked and must do
    the same. This is the link that did nothing while every navigation was blocked.
- Each run prints one JSON line, `{ "selfTest": "write"|"verify", "ok": true|false, "steps": [...] }`,
  and exits 0 or 1. It stops at the first failed step, except the five `no-click-...` steps,
  `one-click-opens-one-outside-link` and `double-click-opens-one-outside-link`: each leaves the
  window as it was even when it fails (every next step checks that), so one run shows all seven.
- The link checks fail when a link rule is broken: with http(s) links let into the window,
  `link-https-goes-outside` fails (the window leaves Home for an error page and nothing is recorded);
  with own pages blocked, `own-page-button-opens-in-app` fails (the window stays on Home), and with
  that step also left out, so the run gets to Cash Inflow, `own-page-anchor-opens-in-app` fails (the
  navigation to Cash Flow is stopped and the window stays on Cash Inflow). These were tried as
  temporary edits (2026-11-28). `redirect-outside-blocked` failed before redirects had their own
  rule (2026-11-29): both redirects were in the recorder, so a normal start would have opened the
  browser for them. The five `no-click-...` steps failed before the "nobody clicked" check
  (2026-11-29): all five addresses were in the recorder and nothing was logged.
  `one-click-opens-one-outside-link` failed before a press was used up (2026-11-29): one click put 33
  addresses in the recorder (the link and 32 of the script's `window.open` calls).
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
everything else.** One function, `linkAction(url)` in `security.js`, decides where an address may
go:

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
| `will-navigate`: the main frame, started by the page (a click, `location.href`, a form GET or POST, `<meta refresh>`, `history.back()`/`forward()`) | Goes ahead | Stopped; opened in the system browser if a person just clicked (below), else logged and **not** opened | Stopped, logged |
| `setWindowOpenHandler`: `window.open` (any features, `noopener`, a name), `target="_blank"`, a form with `target="_blank"`. Always `deny`: never a second window | Loads in the same window (as a plain GET) | Opened in the system browser if a person just clicked (below), else logged and **not** opened | Logged |
| `will-frame-navigate` in a sub-frame (an `<iframe src>`, a frame's own link or location, a form or `window.open` aimed at a frame's name) | Goes ahead | Stopped, logged, **not** opened: nobody clicked it | Stopped, logged |
| `will-redirect`: a server redirect, in any frame, also for a load nobody clicked (`loadURL`) | Goes ahead | Stopped, logged, **not** opened: a redirect is not a link | Stopped, logged |
| `will-attach-webview` | Destroyed, logged | Destroyed, logged | Destroyed, logged |
| `did-create-window` (never sent, since window-open always denies) | Destroyed, logged | Destroyed, logged | Destroyed, logged |

- Every block writes one log line with why (`console.warn`; the recorder in self-test mode). It
  names only the address's scheme and host (`describeUrl`), never a user name, password, path or
  query.
- A frame or redirect to an http(s) address is not opened outside, because that would open browser
  tabs without anyone clicking.
- "A person just clicked": Electron 45's navigation events and window-open details do not say
  whether a person started them (`WebContentsWillNavigateEventParams`, `HandlerDetails` in
  `electron.d.ts`), but the main process sees real input before the page acts on it
  (`before-mouse-event`, `before-input-event`). `lockDownContents` keeps the time of the last real
  click, Enter or Space in the window, and opens an http(s) address from `will-navigate` or
  `window.open` in the system browser only if that came at most one second (`USER_INPUT_MS`,
  1000 ms) before. Otherwise the address was started by the page itself (a `<meta refresh>`, a
  script's `location.href`, `el.click()`, `form.submit()` or `window.open`, or markup that got in
  through `innerHTML`): it is stopped and logged, "because nobody clicked it just before", and not
  opened. Own pages need no click. This is a heuristic, not a proof (see "What does not work yet").
  No Plannr page links outside (`index.html`'s refresh goes to `home.html`, an own page), so every
  outside navigation the app sees today comes from unexpected content.
- One click opens at most one outside link: the first http(s) address after a press uses it up,
  and any other in that second (a second link, a script's next `window.open`) is stopped and logged
  the same way, until the next press. An own page or a blocked address does not use a press up.
  Each press counts once, on the half the page acts on (checked in a real Electron 45 window): a
  click on its button up (left or middle), Enter on its key down (a focused link follows, a form
  sends), Space on its key up (a focused button presses). Enter's key up and Space's key down do
  not count, nor do the key downs the system repeats while a key is held down (`isAutoRepeat`).
  Typing Space or Enter in a text field counts as a press too.
- A double-click or triple-click is one press. Chromium numbers the clicks of a quick run on one
  spot (`clickCount` 1, 2, 3 on the button down), and only the first click of the run counts: a
  button up counts only if neither it nor the button down that started it is numbered above 1.
  The button up usually has its button down's number, but when the pointer moves out of the
  system's double-click square (about 2 px each way) while the button is down, Chromium sends that
  button up with `clickCount` 0, and the page still gets the second click and a `dblclick`. A button
  up that gives no number, or 0, counts as a first click only when its button down was not numbered
  2 or more (or no button down was seen). So a double-click on an outside link opens it once, also when the
  hand moves during the second click, and the second click's navigation is stopped and logged; a
  page's `dblclick` listener can still use the first click's press if nothing else used it. Until
  2026-12-04 every click of the run counted: an ordinary double-click opened the same link twice and
  a triple-click three times (only two clicks sent in the same instant opened it once). Until
  2026-12-05 a double-click whose second click moved 3 px or more while held still opened the link
  twice (its button up said 0).
- A file or link dropped on the window never navigates (`navigateOnDragDrop: false`).
- The system browser gets the URL as parsed, so what was checked is what opens. If it cannot open,
  the window stays as it is.
- Other walls stay behind the link rules: the Content Security Policy (`default-src 'self'`, so
  frames only from `app://plannr`; `object-src 'none'`, so no `<embed>` or `<object>`;
  `frame-ancestors 'none'`, so the pages refuse to be framed at all); the request filter cancels
  every request that is not `app://plannr/`; and every permission is denied, including Electron's
  `openExternal` permission for links to other programs. The policy has no `form-action`, so a form
  sent to an outside address reaches `will-navigate` and, when a person sent it, the system
  browser, as a link would.

## Files

| File | What it does |
|---|---|
| `main.js` | The main process: the `app://plannr` scheme, the window, the request block |
| `core-api.js` | The shared core on `userData/plannr.db`, answered in-process |
| `paths.js` | The path check for `app://plannr/...` (only files inside `public/`) |
| `security.js` | The window options, the request filter, the link rules (`linkAction`), the permission block |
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
  - only `app://plannr/` requests load; outside navigation and new windows are refused; permissions
    are denied;
  - the main-process files have no `http`, `https`, `net`, `fetch` or `listen(`.
- The link rules (`test/desktop-links.test.js`, without Electron): the `linkAction` table, and every
  handler with a stand-in window contents that calls them in Electron 45's order (`will-frame-navigate`
  before `will-navigate`) and a stand-in system browser: own pages go ahead; a main-frame http(s)
  link a person just clicked is stopped and opened outside once, with exactly that URL; an http(s)
  link or `window.open` with no real click, Enter or Space in the last second (or only a right
  click, a button down, a mouse move, another key, Enter's key up, Space's key down, a key held
  down) is stopped, logged and not opened, and one at exactly one second still opens; one press
  opens one outside link (a second link or `window.open` after the same click, or 19 of a 20-call
  `window.open` flood, is stopped and logged; an own page or a blocked address does not use the
  press up; a system browser that fails does); a double-click or triple-click opens one (on a
  link, with the middle button, on a `target="_blank"` link, or a link with a `dblclick` listener
  that calls `window.open`; also when the last click's button up says 0 after a button down
  numbered 2 or 3, as when the hand moves during that click), a `dblclick` listener elsewhere gets
  the first click's unused press, and a new click after the run opens again; a sub-frame or redirect to http(s)
  is stopped and not opened; `file:`, `javascript:`, `mailto:` and the rest are stopped and nothing
  is opened; window-open always answers deny, whatever its features; a webview never attaches; a
  window made anyway is destroyed; `navigateOnDragDrop` is off; and the log lines say why, with only
  the scheme and host.
- Links between Plannr's own pages open in the window (Home's "Cash flow" button and Cash Inflow's
  "Back" link, both checked by the self-test).
- The smoke run passes (2026-12-04, Windows 11, Electron 45.3.2): write 34 steps, verify 32 steps.
  So the window opens, adding and editing an entry in it works, the entry is there after a restart,
  and the link rules hold in the real window.
- The node tests for the self-test (`test/desktop-selftest.test.js`, `test/desktop-smoke.test.js`)
  run `main.js` with a stand-in for Electron. They check the refusals, the argument, that the
  self-test window has exactly the normal security options and handlers, that a clicked https link
  goes to `shell.openExternal` in a normal start and to the recorder (never `shell.openExternal`) in
  self-test mode, that an https link nobody clicked is stopped and logged and never reaches
  `shell.openExternal`, and that the main process has no remote debugging, inspector, open port or
  network module. They also run the step `double-click-opens-one-outside-link` (`doubleClickStep`)
  on a stand-in window with the real link rules and a clock the test moves: a double-click that
  opens the link once passes in one try; with the link rules planted to count every click it fails,
  also when a try's second navigation comes 1.6 s late and the next try's two clicks make one
  navigation, and when a try's first navigation comes after its second click; a try whose second
  click makes no navigation is tried again, and three such fail; a navigation after the tries have
  looked fails the step.
- These desktop tests run in the first pass of `npm test` only (against `server.js`); they do not go
  through `test/helpers.js`, so the phone-code pass does not run them.

## What does not work yet

- The self-test never opens the real system browser (by design). That a normal start hands http(s)
  links to `shell.openExternal` is checked only by the node test with the Electron stand-in; nobody
  has clicked an outside link in a normal window yet. Plannr's pages have no outside links today.
- A `file:` link is stopped by Chromium itself ("Not allowed to load local resource") before
  `will-navigate`, so the self-test shows that it is blocked but not that the link rule blocked it
  (the node tests cover the rule). A `mailto:` link does reach `will-navigate` and is stopped there.
- An own page opened by a `<form target="_blank" method="post">` would load in the same window as a
  plain GET, without the form's data. No Plannr page has such a form. A form a person sends to an
  outside address opens that address in the system browser without its fields (POST) or with them in
  the query (GET).
- "A person just clicked" is a heuristic. One click, Enter or Space opens at most one outside link,
  but which link is not checked: a script or `<meta refresh>` that waits for the person's next
  click, Enter or Space anywhere in the window (also Space or Enter typed into a text field) can
  still get its one http(s) address through, ahead of the link the person clicked (that link is
  then stopped and logged). The strict alternative would be a confirmation dialog from the main
  process, naming the scheme and host, before `openExternal`; that is an owner decision. A
  double-click counts once because Chromium numbers its clicks (`clickCount`); that was checked
  in a real Electron 45 window on Windows with `sendInputEvent` and with mouse messages posted to
  the window (so Chromium numbered the clicks itself, also when the pointer moved while a button
  was down), not with a real mouse, and not on macOS or Linux. Two clicks further apart in time or
  place than the system takes for a double-click are two presses (Chromium numbers both 1 and the
  page gets two clicks, no `dblclick`), so they can open two addresses. The other way round, a real click
  whose navigation reaches the main process more than a second later (a very busy machine, or a
  page that waits before it follows a link) is stopped and logged. Not checked: a tap on a touch
  screen and a screen reader's "activate link" may not count as a click (the check watches mouse
  buttons and the Enter and Space keys only), so such a link may be stopped and logged. A touch tap
  made through the DevTools protocol in a scratch Electron 45 run reached the page only as
  `touchStart`/`touchEnd` and did not follow the link at all, so it proved nothing. Plannr's pages
  have no outside links today, so none of this changes what a user sees now.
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
- No packaging, installer, icon, code signing or auto-update. `@electron/fuses` is not set.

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
| Navigation | The link rules ("Links" above, where the owner's decision is quoted): own pages load in the window; `will-navigate` and `setWindowOpenHandler` (always deny) hand http(s) links to the system browser when a person just clicked (a real click, Enter or Space at most 1 s before; one outside link per press), and stop and log any other; an address with a user name or password, and everything else, is blocked; `will-frame-navigate` and `will-redirect` allow only own pages and never open anything; `will-attach-webview` and `did-create-window` destroy what they get; every block is logged |
| Permissions | Every permission request and check is denied |
| Content Security Policy | Sent with every page: only `app://plannr`; inline scripts are allowed because the pages use them |
| Main process | No network calls, no remote debugging, no inspector (tests check the source) |
| Self-test | The same window, options, preload, request filter and link rules; driven with `executeJavaScript`; outside links go to a recorder, never a real browser |
