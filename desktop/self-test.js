// The desktop trial's self-test mode (desktop/README.md, "Self-test"). It replaces the Playwright
// launch, which times out on some machines.
//
//   electron desktop --self-test=write    (with PLANNR_DESKTOP_USERDATA = a new or empty test folder)
//   electron desktop --self-test=verify   (the same folder, after the write run)
//
// main.js opens its normal window (the same options, preload and request filter) and then hands it
// to runSelfTest(), which drives the page in-process with webContents.executeJavaScript: no remote
// debugging port, no IPC, no network. The page side is desktop/self-test-page.js. Each run prints one
// JSON line, { "selfTest": "write"|"verify", "ok": true|false, "steps": [...] }, and exits 0 or 1.
// In self-test mode main.js gives the window linkRecorder() instead of shell.openExternal and the
// dialog, so the link checks never open a real browser or show a real dialog.
// This module does not import Electron, so the node tests can load it.
import fs from 'node:fs';
import path from 'node:path';
import { openQuestion } from './security.js';

const MODES = ['write', 'verify'];
/** The file a write run leaves in the test folder; a verify run needs it. */
export const SELF_TEST_MARKER = 'plannr-self-test.json';
/** An address that can never resolve (.invalid, RFC 6761). The request filter must cancel it. */
const OUTSIDE = 'https://plannr-selftest.invalid/';
const PAGE_CODE = fs.readFileSync(path.join(import.meta.dirname, 'self-test-page.js'), 'utf8');
/**
 * Self-test mode only: one own address that answers with a redirect to the outside address, so the
 * self-test can check what the link rules do with an own page that redirects out of the app. No
 * Plannr page redirects; main.js serves this address only while a self-test runs.
 */
export const SELF_TEST_REDIRECT_PATH = '/__plannr-self-test/redirect-outside';
/** A URL path -> the address it redirects to (self-test mode only), or null. */
export const selfTestRedirect = (pathname) => (pathname === SELF_TEST_REDIRECT_PATH ? `${OUTSIDE}?redirect` : null);
const STEP_MS = 30000;
const TOTAL_MS = 170000; // below smoke.js's 180 s per run, so a slow run still prints its steps
const HOME = 'app://plannr/home.html';
// The link checks (security.js linkAction). The outside links go to the .invalid address, so even if
// the recorder were not in place, no real site could open.
// The own-page links both go to Cash Flow: Home's "Cash flow" button (its script sets location.href)
// and Cash Inflow's "Back" link, a real <a href="/cash-flow.html">.
const LINKS = {
  own: { url: 'app://plannr/cash-flow.html', selector: 'h1', text: 'Cash Flow' },
  ownButton: '.home-nav .navbtn[data-href="/cash-flow.html"]',
  ownAnchor: { selector: 'a.ci-back', href: '/cash-flow.html' },
  // Followed with real input (a click, Enter on the focused link, a middle click, a click on a
  // target="_blank" link): asked about once and, answered Open, opened outside once.
  https: `${OUTSIDE}?link`,
  httpsEnter: `${OUTSIDE}?link-enter`,
  httpsMiddle: `${OUTSIDE}?link-middle`,
  httpsBlank: `${OUTSIDE}?link-target-blank`,
  windowOpen: `${OUTSIDE}?window-open`,
  // A real click on a link, answered Cancel: asked about once, never opened.
  httpsCancel: `${OUTSIDE}?link-cancel`,
  // The page's own script keeps calling window.open, and a real click on a link comes in between,
  // while the question is held open: one question.
  flood: { link: `${OUTSIDE}?flood-link`, calls: `${OUTSIDE}?flood-window-open` },
  // A real double-click on a link: one question, so it opens once.
  doubleClick: `${OUTSIDE}?double-click-link`,
  file: 'file:///plannr-self-test-blocked.txt',
  // A form sent to the outside address: POST keeps its address; GET puts the field in the query.
  formPost: `${OUTSIDE}?form-post`,
  formGet: { action: `${OUTSIDE}?form-get`, opens: `${OUTSIDE}?q=plannr-self-test` },
  // Started by the page with nobody clicking (markup or a script): asked about once, answered
  // Cancel, never opened.
  noClick: {
    metaRefresh: `${OUTSIDE}?no-click-meta-refresh`,
    location: `${OUTSIDE}?no-click-location`,
    linkClick: `${OUTSIDE}?no-click-link`,
    formSubmit: `${OUTSIDE}?no-click-form`,
    windowOpen: `${OUTSIDE}?no-click-window-open`,
  },
  iframe: `${OUTSIDE}?iframe`,
  webview: `${OUTSIDE}?webview`,
  // An own address that redirects to the outside address (selfTestRedirect).
  redirect: { from: `app://plannr${SELF_TEST_REDIRECT_PATH}`, to: `${OUTSIDE}?redirect` },
};
// Chromium's error codes for a frame that did not load (net/base/net_error_list.h), named by the
// wall that stopped it.
const STOPPED_BY = {
  '-3': 'the link rules (the navigation was cancelled)',
  '-20': 'the request filter (ERR_BLOCKED_BY_CLIENT)',
  '-27': "the page's own frame-ancestors (ERR_BLOCKED_BY_RESPONSE)",
  '-30': 'the Content Security Policy (ERR_BLOCKED_BY_CSP)',
};
const isOwn = (url) => typeof url === 'string' && url.startsWith('app://plannr/');

/**
 * Stands in for shell.openExternal in self-test mode (main.js): it records the URL and opens
 * nothing, so the self-test can follow outside links without a real browser ever opening.
 * `log` is the link rules' log in self-test mode: it keeps each line (and still prints it), so a
 * step can check why something was blocked.
 * `confirm` stands in for the question "Open this link in your browser?" (main.js: a dialog), so no
 * real dialog shows. It keeps each question as the dialog would show it (security.js openQuestion),
 * with when it was asked and answered (performance.now, ms), and answers as the step said with
 * answerWith(answer, { hold }): 'Open' (the default) or 'Cancel', at once, or with hold only when
 * release() is called, like a person who is still reading the question.
 */
export function linkRecorder() {
  const opened = [];
  const logged = [];
  const questions = [];
  const held = [];
  let how = { answer: 'Open', hold: false };
  return {
    opened,
    open: async (url) => { opened.push(String(url)); },
    logged,
    log: (message) => { logged.push(String(message)); console.warn(message); },
    questions,
    answerWith: (answer, { hold = false } = {}) => {
      if (answer !== 'Open' && answer !== 'Cancel') throw new TypeError(`answerWith: 'Open' or 'Cancel', not ${JSON.stringify(answer)}`);
      how = { answer, hold: hold === true };
    },
    release: () => { while (held.length) held.shift()(); },
    confirm: async (url) => {
      const { answer, hold } = how;
      const { message, detail, buttons } = openQuestion(url);
      const question = { url: String(url), message, detail, buttons, at: Math.round(performance.now()), answer: null, answeredAt: null };
      questions.push(question);
      if (hold) await new Promise((resolve) => { held.push(resolve); });
      question.answer = answer;
      question.answeredAt = Math.round(performance.now());
      return answer === 'Open';
    },
  };
}

/** process.argv -> { mode: null } (no self-test) | { mode: 'write'|'verify' } | { error }. */
export function parseSelfTest(argv) {
  const found = (argv || []).map(String).filter((a) => a === '--self-test' || a.startsWith('--self-test='));
  if (!found.length) return { mode: null };
  const value = found[0].slice('--self-test='.length);
  if (found.length > 1 || !MODES.includes(value)) {
    return { error: `Use --self-test=write or --self-test=verify, once (got: ${found.join(' ')}).` };
  }
  return { mode: value };
}

/** Why this self-test may not run (a message), or null. A normal start (mode null) is never refused. */
export function selfTestRefusal({ mode, env }) {
  if (!mode) return null;
  const dir = env && env.PLANNR_DESKTOP_USERDATA;
  if (!dir || !path.isAbsolute(dir)) {
    return 'The self-test needs PLANNR_DESKTOP_USERDATA set to the absolute path of a test folder. It never runs on the real userData folder.';
  }
  try {
    if (mode === 'write') {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length) return `--self-test=write needs a new or empty test folder; this one is not empty: ${dir}`;
    } else if (!fs.existsSync(path.join(dir, SELF_TEST_MARKER))) {
      return `--self-test=verify needs the folder of a --self-test=write run (${SELF_TEST_MARKER} is missing): ${dir}`;
    }
  } catch (e) {
    return `The test folder cannot be read: ${e.message}`;
  }
  return null;
}

/** The one line a self-test run prints. */
export const selfTestLine = (result) => `${JSON.stringify(result)}\n`;

const withTimeout = (promise, ms, what) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s`)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Poll check() until it answers truthy or ms pass. -> the answer, or null. */
async function waitUntil(check, ms, every = 100) {
  const start = Date.now();
  for (;;) {
    let v = null;
    try { v = check(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - start > ms) return null;
    await sleep(every);
  }
}

/** The clicks of a self-test double-click: the second is sent at least this long after the first, in ms, */
const DOUBLE_CLICK_GAP_MS = 120;
/** and at most this long (under Windows' default double-click time, 500 ms), in ms. */
const DOUBLE_CLICK_MAX_GAP_MS = 400;
/** How long a try of the double-click step waits for its second click's navigation, in ms. */
const SECOND_NAVIGATION_WAIT_MS = 5000;
/**
 * How long the self-test waits after its last real input before a step that must not count what
 * that input still brings (a late navigation, a log line), in ms (noRecentInput in runSelfTest).
 */
const QUIET_MS = 1300;

/**
 * The step double-click-opens-one-outside-link (runSelfTest; desktop/README.md, "Self-test"), apart
 * from the window so the node tests can drive it. A double-click asks once and opens once. After
 * QUIET_MS with no real input, a real double-click on a visible outside link, its clicks numbered 1
 * and 2 as the system numbers them. Each try clicks its own address (`url` with &try=1, 2, 3), so a
 * navigation that comes late is never taken for a later try's: it fails that try. The second click
 * is sent once the first click's navigation has reached the link rules, or when it is due (at least
 * DOUBLE_CLICK_GAP_MS, at most DOUBLE_CLICK_MAX_GAP_MS after the first click). The question is
 * answered Open at once (the recorder), so it is closed again before the second click: this checks
 * the double-click rule itself, not the one-question-at-a-time rule. If the first click's navigation
 * came before the second click, the link must by then have been asked about once and recorded once,
 * with nothing logged. The second click's navigation must reach the link rules too, be stopped and
 * be logged (`why`: the start of that line) with no second question, and the link must still be
 * asked about and recorded once, whichever of the two navigations came first.
 * A try proves nothing either way, and is kept in the detail and tried again (up to three tries),
 * only for what was measured: the second click's navigation did not reach the link rules within
 * SECOND_NAVIGATION_WAIT_MS (there is nothing to see), or the try's later navigation reached them
 * before its question was answered (then the one-question-at-a-time rule stopped it, whatever the
 * double-click rule does).
 * Anything else that is wrong ends the step at once: the link recorded or asked about twice, or not
 * at the first navigation; a navigation not stopped, or to another address (also a late one of an
 * earlier try); a log line missing or extra; the window not on Home. Each try counts from where the
 * last try's count ended, so what came between two tries is in the second. After the last try the
 * step waits QUIET_MS after its last click: anything that reached the link rules, the question or
 * the recorder after the last count fails the step.
 * `io` is the window, as runSelfTest gives it: place(url) puts a visible link on Home and answers
 * the page's { ok, detail: { at } }; click(at, clickCount) is one real click (button down and up);
 * samePage() answers whether the window is still on Home, the same document (and removes the link);
 * noRecentInput(), sleep(ms), waitUntil(check, ms, every) and now() wait and tell the time (ms, the
 * clock of the lists' `at`); seen holds the live lists { navigations: [{ url, prevented, at }],
 * opened, logged, inputs: [{ at, ... }], questions: [{ url, at, answeredAt }] }; windowUrl() and
 * newWindows() tell where the window is and how many windows were made.
 * -> { ok, detail: { tries, inconclusive?, late? } }
 */
export async function doubleClickStep(io, { url, why, home }) {
  const { navigations, opened, logged, inputs, questions } = io.seen;
  const counts = () => ({ nav: navigations.length, opened: opened.length, logged: logged.length, inputs: inputs.length, questions: questions.length });
  // One try, on its own address, counting from `from`. -> { verdict, end, detail }
  const oneTry = async (n, from) => {
    const address = `${url}&try=${n}`;
    const toAddress = () => navigations.slice(from.nav).filter((x) => x.url === address);
    const placed = await io.place(address);
    if (!placed || placed.ok !== true) {
      const reason = 'the page did not place the link';
      return { verdict: 'failed', end: counts(), detail: { address, verdict: 'failed', reason, page: placed && placed.detail } };
    }
    const click1At = io.now();
    io.click(placed.detail.at, 1);
    await io.waitUntil(() => toAddress().length > 0, DOUBLE_CLICK_MAX_GAP_MS, 10);
    const left = DOUBLE_CLICK_GAP_MS - (io.now() - click1At);
    if (left > 0) await io.sleep(left);
    const firstReached = toAddress().length > 0;
    const beforeSecond = { opened: opened.slice(from.opened), logged: logged.length - from.logged, questions: questions.length - from.questions };
    const click2At = io.now();
    io.click(placed.detail.at, 2);
    await io.waitUntil(() => toAddress().length >= 2, SECOND_NAVIGATION_WAIT_MS, 10);
    await io.sleep(500);
    const stayed = await io.samePage();
    const end = counts();
    const navs = navigations.slice(from.nav, end.nav);
    const own = navs.filter((x) => x.url === address);
    const asked = questions.slice(from.questions, end.questions);
    const since = (at) => (typeof at === 'number' ? Math.round(at - click1At) : null);
    const seen = {
      address,
      opened: opened.slice(from.opened, end.opened),
      questions: asked.map((q) => ({ url: q.url, at: since(q.at), answeredAt: since(q.answeredAt) })),
      navigations: navs.map((x) => ({ ...x, at: since(x.at) })),
      logged: logged.slice(from.logged, end.logged),
      inputs: inputs.slice(from.inputs, end.inputs).map((i) => ({ ...i, at: since(i.at) })),
      secondClickAt: since(click2At),
      firstNavigationBeforeSecondClick: firstReached,
      beforeSecondClick: beforeSecond,
      url: io.windowUrl(),
      page: placed.detail,
      samePage: stayed && stayed.detail,
      newWindows: io.newWindows(),
    };
    const problems = [];
    if (seen.opened.length > 1) problems.push('the link was recorded more than once');
    if (seen.opened.some((u) => u !== address)) problems.push("an address other than this try's was recorded");
    if (asked.length > 1) problems.push('the link was asked about more than once');
    if (asked.some((q) => q.url !== address)) problems.push("a question about an address other than this try's");
    if (navs.some((x) => x.url !== address)) problems.push("a navigation to an address other than this try's came during it");
    if (own.length > 2) problems.push('more than two navigations');
    if (own.length >= 1 && (asked.length !== 1 || seen.opened.length !== 1)) problems.push('the link was not asked about and recorded once');
    if (navs.some((x) => x.prevented !== true)) problems.push('a navigation was not stopped');
    if (seen.logged.length !== navs.length - seen.opened.length || !seen.logged.every((l) => l.startsWith(why))) {
      problems.push(`not one line "${why}" for each navigation that was not recorded`);
    }
    if (firstReached && (JSON.stringify(beforeSecond.opened) !== JSON.stringify([address]) || beforeSecond.logged !== 0 || beforeSecond.questions !== 1)) {
      problems.push("the first click's navigation did not ask once and record the link (once, with nothing logged)");
    }
    if (seen.url !== home || !stayed || stayed.ok !== true || seen.newWindows !== 0) {
      problems.push('the window did not stay on Home, the same document, with no other window');
    }
    const verdict = (v, reason) => ({ verdict: v, end, detail: reason ? { ...seen, verdict: v, reason } : { ...seen, verdict: v } });
    if (problems.length) return verdict('failed', problems.join('; '));
    if (own.length < 2) {
      return verdict('inconclusive', `the second click's navigation did not reach the link rules within ${SECOND_NAVIGATION_WAIT_MS / 1000} s`);
    }
    const answeredAt = asked[0].answeredAt;
    if (typeof answeredAt !== 'number' || own[1].at < answeredAt) {
      return verdict('inconclusive', "the try's later navigation reached the link rules before its question was answered, so one question at a time stopped it");
    }
    return verdict('passed');
  };
  const tries = [];
  let from = counts();
  let decided = null;
  for (let n = 1; n <= 3 && !decided; n += 1) {
    await io.noRecentInput();
    const r = await oneTry(n, from);
    from = r.end;
    tries.push(r.detail);
    if (r.verdict !== 'inconclusive') decided = r.verdict;
  }
  await io.noRecentInput();
  const late = {
    navigations: navigations.slice(from.nav), opened: opened.slice(from.opened), logged: logged.slice(from.logged),
    questions: questions.slice(from.questions).map((q) => q.url),
  };
  const anyLate = late.navigations.length + late.opened.length + late.logged.length + late.questions.length > 0;
  const detail = { tries };
  if (!decided) detail.inconclusive = `in three tries no double-click showed what its second click does: ${tries.map((x) => x.reason).join(' / ')}`;
  if (anyLate) detail.late = late;
  return { ok: decided === 'passed' && !anyLate, detail };
}

/**
 * Drive the open window (home.html loaded). -> { selfTest, ok, steps: [{ name, ok, detail }] }
 * `outsideLinks` is main.js's linkRecorder(): the window's openExternal in self-test mode. Without it
 * the link steps fail before any outside link is followed.
 */
export async function runSelfTest({ mode, win, userData, outsideLinks }) {
  const steps = [];
  const wc = win.webContents;
  // Every navigation the page starts, with whether the link rules stopped it and when (`at`,
  // performance.now in ms). This listener comes after the one lockDownContents set when the window
  // was made, so defaultPrevented is its answer.
  const navigations = [];
  wc.on('will-navigate', (event) => navigations.push({ url: event.url, prevented: event.defaultPrevented, at: Math.round(performance.now()) }));
  const newWindows = [];
  wc.on('did-create-window', (_child, details) => newWindows.push(details && details.url));
  // The same for sub-frames (will-frame-navigate; the main frame is in `navigations`). Then what
  // really loaded in any frame (did-frame-navigate fires for a loaded page, never for an error page)
  // and what did not load, with Chromium's error code, which says which wall stopped it. And any
  // <webview> that tried to attach.
  const frameNavigations = [];
  wc.on('will-frame-navigate', (event) => { if (!event.isMainFrame) frameNavigations.push({ url: event.url, prevented: event.defaultPrevented }); });
  // Server redirects (will-redirect, any frame), with whether the link rules stopped them.
  const redirects = [];
  wc.on('will-redirect', (event) => redirects.push({ url: event.url, mainFrame: event.isMainFrame, prevented: event.defaultPrevented }));
  const loaded = [];
  wc.on('did-frame-navigate', (_event, url, httpResponseCode, _text, isMainFrame) => loaded.push({ url, mainFrame: isMainFrame, code: httpResponseCode }));
  const failed = [];
  wc.on('did-fail-provisional-load', (_event, code, description, url, isMainFrame) => {
    failed.push({ url, mainFrame: isMainFrame, code, description, stoppedBy: STOPPED_BY[String(code)] || null });
  });
  const webviews = [];
  wc.on('will-attach-webview', (event, _webPreferences, params) => webviews.push({ attaching: params && params.src, prevented: event.defaultPrevented }));
  wc.on('did-attach-webview', () => webviews.push({ attached: true }));
  const page = (op, arg = null) =>
    wc.executeJavaScript(`(() => {\n${PAGE_CODE}\nreturn selfTestPage(${JSON.stringify(op)}, ${JSON.stringify(arg)});\n})()`);
  // One step: { ok, detail } from fn. The run stops at the first step that fails, except a step
  // marked goOn: one that leaves the window as it was even when it fails (each next step checks
  // that), so one run shows every such check.
  const step = async (name, fn, { goOn = false } = {}) => {
    let r;
    try { r = await withTimeout(Promise.resolve().then(fn), STEP_MS, name); } catch (e) { r = { ok: false, detail: String((e && e.message) || e) }; }
    if (!r || typeof r !== 'object') r = { ok: false, detail: `no answer from the page (${JSON.stringify(r)})` };
    steps.push(r.detail === undefined ? { name, ok: r.ok === true } : { name, ok: r.ok === true, detail: r.detail });
    if (r.ok !== true && !goOn) throw new Error(`step failed: ${name}`);
    return r;
  };
  // Real input, as a person gives it. webContents.sendInputEvent goes the way the system's mouse and
  // keyboard go, so the main process sees it (before-mouse-event, before-input-event) before the
  // page acts on it; a page's own el.click(), form.submit() or location.href makes none. The link
  // rules use it to tell a double-click's later clicks from a new press (security.js). Every input
  // the window gets is kept (mouse moves left out), with its time, for the steps' details.
  const inputs = [];
  let lastInput = -Infinity;
  wc.on('before-mouse-event', (_event, m) => { if (m && m.type !== 'mouseMove') inputs.push({ at: Math.round(performance.now()), mouse: m.type, button: m.button, clickCount: m.clickCount }); });
  wc.on('before-input-event', (_event, i) => { if (i) inputs.push({ at: Math.round(performance.now()), key: i.key, code: i.code, type: i.type }); });
  // clickCount is the click's place in a run of quick clicks on one spot, as the system numbers it:
  // 1, then 2 for a double-click's second click. realClick sends the same number on the button down
  // and the button up, as Chromium does when the pointer does not move between them.
  const realClick = ({ x, y }, button = 'left', clickCount = 1) => {
    lastInput = performance.now();
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x, y, button, clickCount });
  };
  // A raw key down, as the system's keyboard sends it (Electron reports it as keyDown).
  const realKey = (keyCode) => {
    lastInput = performance.now();
    wc.focus();
    wc.sendInputEvent({ type: 'rawKeyDown', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
  };
  // Before a check of what the page starts on its own: wait QUIET_MS after the last real input, so
  // what that input still brings (a late navigation, a log line) is not counted for this check.
  const noRecentInput = async () => {
    const left = lastInput + QUIET_MS - performance.now();
    if (left > 0) await sleep(left);
  };
  const markerFile = path.join(userData, SELF_TEST_MARKER);

  // What every question in the self-test must say: the owner's words, and the .invalid address as
  // scheme://host/path (all the outside addresses here have the path /; the query is never shown).
  const isTheQuestion = (q) => q.message === 'Open this link in your browser?' && q.detail === OUTSIDE
    && JSON.stringify(q.buttons) === JSON.stringify(['Open', 'Cancel']);
  const questionsSince = (n) => outsideLinks.questions.slice(n).map((q) => ({ url: q.url, message: q.message, detail: q.detail, buttons: q.buttons, answer: q.answer }));

  // One outside or blocked link, followed on the home page: `start` makes the page follow it and
  // answers the page's { ok, detail }. The recorder answers its question with `answer` ('Open', the
  // default, or 'Cancel'). The window must stay where it is, the same document, with only
  // `expectOpened` sent to openExternal, and exactly the addresses in `asked` asked about, once each
  // (by default the ones expected to open). With `why`, the link rules must have logged exactly one
  // line, starting with it.
  const mark = `self-test-${Date.now().toString(36)}`;
  const follow = async (start, url, expectOpened, { why, answer = 'Open', asked = expectOpened } = {}) => {
    const from = { nav: navigations.length, opened: outsideLinks.opened.length, logged: outsideLinks.logged.length, inputs: inputs.length, questions: outsideLinks.questions.length };
    outsideLinks.answerWith(answer);
    let started;
    let startedAt;
    let answeredInMs;
    try {
      started = await start();
      if (!started || started.ok !== true) return { ok: false, detail: { page: started && started.detail, inputs: inputs.slice(from.inputs) } };
      startedAt = performance.now();
      // An outside link: wait for it to reach openExternal. One answered Cancel, or a blocked one:
      // wait for its log line, and give the window time to (wrongly) navigate or open something.
      if (expectOpened.length) await waitUntil(() => outsideLinks.opened.length > from.opened, 10000);
      else await waitUntil(() => outsideLinks.logged.length > from.logged || navigations.slice(from.nav).some((n) => n.url === url), 3000);
      answeredInMs = Math.round(performance.now() - startedAt);
    } finally {
      outsideLinks.answerWith('Open');
    }
    await sleep(500);
    const stayed = await page('same-page', { mark, url: HOME });
    const seen = {
      questions: questionsSince(from.questions),
      opened: outsideLinks.opened.slice(from.opened),
      navigations: navigations.slice(from.nav),
      logged: outsideLinks.logged.slice(from.logged),
      inputs: inputs.slice(from.inputs).map((i) => ({ ...i, at: i.at - Math.round(startedAt) })),
      answeredInMs,
      url: wc.getURL(),
      page: started.detail,
      samePage: stayed && stayed.detail,
      newWindows: newWindows.length,
    };
    const ok = JSON.stringify(seen.opened) === JSON.stringify(expectOpened)
      && JSON.stringify(seen.questions.map((q) => q.url)) === JSON.stringify(asked)
      && seen.questions.every((q) => isTheQuestion(q) && q.answer === answer)
      && seen.navigations.every((n) => n.prevented === true)
      && (why === undefined || (seen.logged.length === 1 && seen.logged[0].startsWith(why)))
      && seen.url === HOME && !!stayed && stayed.ok === true && newWindows.length === 0;
    return { ok, detail: seen };
  };
  // A link the page itself follows (op 'click-link', 'window-open', 'submit-form' ...).
  const followOutsideOrBlocked = (op, url, expectOpened, extra = {}, options = {}) =>
    follow(() => page(op, { url, mark, ...extra }), url, expectOpened, options);
  // A link a person follows: the page puts a visible control on Home (a link, with `target` if
  // given, a button that calls window.open, a form's submit button) and it is clicked with real
  // input (the left button, or `button`), or, with `key`, focused and that key pressed. It must go
  // to the recorder (on Open), never into the window. `why`, `answer` and `asked` are follow's.
  const personFollows = (control, url, expectOpened, { key, field, button, target, why, answer, asked } = {}) => follow(async () => {
    const placed = await page('place', { control, url, mark, field, target, focus: !!key });
    if (placed && placed.ok === true) {
      if (key) realKey(key);
      else realClick(placed.detail.at, button, 1);
    }
    return placed;
  }, url, expectOpened, { why, answer, asked });
  // The line the link rules log for an outside address answered Cancel (`what`: 'a link' or
  // 'window.open').
  const cancelled = (what) => `Plannr: did not open ${what} to ${OUTSIDE.slice(0, -1)}, because the person chose Cancel`;
  // A link the page follows with nobody clicking (no real input in the last QUIET_MS): asked about
  // once, answered Cancel, logged with why, never opened.
  const nobodyClicked = async (op, url, extra = {}) => {
    await noRecentInput();
    const what = op === 'window-open' ? 'window.open' : 'a link';
    return followOutsideOrBlocked(op, url, [], extra, { answer: 'Cancel', asked: [url], why: cancelled(what) });
  };

  // A double-click asks once and opens once: doubleClickStep (above), on this window.
  const doubleClickOneLink = () => doubleClickStep({
    place: (url) => page('place', { control: 'link', url, mark }),
    click: (at, clickCount) => realClick(at, 'left', clickCount),
    samePage: () => page('same-page', { mark, url: HOME }),
    noRecentInput,
    sleep,
    waitUntil,
    now: () => performance.now(),
    seen: { navigations, opened: outsideLinks.opened, logged: outsideLinks.logged, inputs, questions: outsideLinks.questions },
    windowUrl: () => wc.getURL(),
    newWindows: () => newWindows.length,
  }, { url: LINKS.doubleClick, why: `Plannr: blocked a link to ${OUTSIDE.slice(0, -1)}, because a double-click, triple-click or held Enter asks only once`, home: HOME });

  // One question at a time. A script in the page calls window.open every 25 ms for 2 s, and one
  // real click on a placed outside link comes 300 ms in. The recorder holds the first question open
  // (a person still reading it) until the flood is over, then answers Open. There must be exactly
  // one question (for the script's first call, or the link if the main process saw it first),
  // nothing in the recorder before the answer and that one address after it, and every other call
  // and the link (if it was not the one) stopped and logged "only one question is asked at a time".
  // The window stays on Home.
  // The flood's calls run in the page through executeJavaScript (no user gesture, no input event),
  // one after another, not from a timer in the page: Chromium slows a page's timers to about one a
  // second while its window is covered (a first try made 79 calls in one run and 2 in the next).
  const floodAsksOnce = async () => {
    await noRecentInput();
    const from = { nav: navigations.length, opened: outsideLinks.opened.length, logged: outsideLinks.logged.length, inputs: inputs.length, questions: outsideLinks.questions.length };
    const placed = await page('place', { control: 'link', url: LINKS.flood.link, mark });
    if (!placed || placed.ok !== true) return { ok: false, detail: { page: placed && placed.detail } };
    const flood = { calls: 0, callsBeforeClick: null, notNull: 0 };
    let openedBeforeAnswer;
    outsideLinks.answerWith('Open', { hold: true });
    try {
      const floodStart = performance.now();
      while (performance.now() - floodStart < 2000) {
        if (flood.callsBeforeClick === null && performance.now() - floodStart >= 300) {
          flood.callsBeforeClick = flood.calls;
          realClick(placed.detail.at);
        }
        flood.calls += 1;
        const answer = await wc.executeJavaScript(`window.open(${JSON.stringify(LINKS.flood.calls)}) === null`).catch(() => false);
        if (answer !== true) flood.notNull += 1; // the window-open handler always denies: null
        await sleep(25);
      }
      flood.callsAfterClick = flood.callsBeforeClick === null ? null : flood.calls - flood.callsBeforeClick;
      await sleep(300);
      openedBeforeAnswer = outsideLinks.opened.slice(from.opened);
    } finally {
      outsideLinks.answerWith('Open');
      outsideLinks.release();
    }
    await waitUntil(() => outsideLinks.opened.length > from.opened, 3000);
    await sleep(500);
    const stayed = await page('same-page', { mark, url: HOME });
    const why = (what) => `Plannr: blocked ${what} to ${OUTSIDE.slice(0, -1)}, because only one question is asked at a time`;
    const logged = outsideLinks.logged.slice(from.logged);
    const seen = {
      questions: questionsSince(from.questions),
      openedBeforeAnswer,
      opened: outsideLinks.opened.slice(from.opened),
      flood,
      logged: logged.length,
      loggedOneAtATime: logged.filter((l) => l.startsWith(why('window.open')) || l.startsWith(why('a link'))).length,
      loggedLink: logged.filter((l) => l.startsWith(why('a link'))).length,
      navigations: navigations.slice(from.nav),
      inputs: inputs.slice(from.inputs).map((i) => i.mouse || i.key),
      url: wc.getURL(),
      samePage: stayed && stayed.detail,
      newWindows: newWindows.length,
    };
    const one = seen.questions.length === 1 ? seen.questions[0].url : null;
    const ok = flood.notNull === 0 && flood.callsBeforeClick >= 1 && flood.callsAfterClick >= 10
      && seen.questions.length === 1 && [LINKS.flood.link, LINKS.flood.calls].includes(one)
      && isTheQuestion(seen.questions[0]) && seen.questions[0].answer === 'Open'
      && openedBeforeAnswer.length === 0 && JSON.stringify(seen.opened) === JSON.stringify([one])
      // every one but the one asked about: the flood's calls and the link, less one
      && seen.logged === flood.calls && seen.loggedOneAtATime === flood.calls
      && seen.loggedLink === (one === LINKS.flood.link ? 0 : 1)
      && seen.navigations.length === 1 && seen.navigations[0].url === LINKS.flood.link && seen.navigations[0].prevented === true
      && seen.url === HOME && !!stayed && stayed.ok === true && newWindows.length === 0;
    return { ok, detail: seen };
  };

  // One of the page's own controls that goes to an own page (op 'click-button' or 'click-anchor'):
  // the window must go to Cash Flow itself, with the navigation not stopped, no question asked,
  // nothing sent to openExternal, and the Cash Flow page loaded.
  const followOwnPage = async (op, arg) => {
    const fromNav = navigations.length;
    const fromOpened = outsideLinks.opened.length;
    const fromQuestions = outsideLinks.questions.length;
    const clicked = await page(op, arg);
    if (!clicked || clicked.ok !== true) return { ok: false, detail: { page: clicked && clicked.detail } };
    // A page load took from 0.4 s to more than 15 s on a busy machine; the step's own limit is 30 s.
    const arrived = await waitUntil(() => wc.getURL() === LINKS.own.url && !wc.isLoading(), 25000);
    const at = arrived ? await page('loaded', { selector: LINKS.own.selector, text: LINKS.own.text }) : null;
    const seen = {
      clicked: clicked.detail, url: wc.getURL(), navigations: navigations.slice(fromNav), questions: questionsSince(fromQuestions),
      opened: outsideLinks.opened.slice(fromOpened), newWindows: newWindows.length, page: at && at.detail,
    };
    const ok = !!arrived && !!at && at.ok === true && at.detail.url === LINKS.own.url && seen.opened.length === 0
      && seen.questions.length === 0
      && seen.navigations.some((n) => n.url === LINKS.own.url && n.prevented === false) && newWindows.length === 0;
    return { ok, detail: seen };
  };

  // An <iframe> or <webview> (tag) pointed at an outside address, on the home page. Nothing may load
  // in any frame but Plannr's own pages, nothing may be asked about or go to openExternal (the user
  // clicked nothing), no window or webview may appear, and the page must stay the same document. An
  // iframe must also have failed to load, and the detail says which wall stopped it.
  const frameStaysOut = async (tag, url) => {
    const from = { loaded: loaded.length, failed: failed.length, frames: frameNavigations.length, opened: outsideLinks.opened.length, webviews: webviews.length, questions: outsideLinks.questions.length };
    const added = await page('add-frame', { tag, url, mark });
    if (!added || added.ok !== true) return { ok: false, detail: { page: added && added.detail } };
    if (tag === 'iframe') await waitUntil(() => failed.slice(from.failed).some((f) => f.url === url && !f.mainFrame), 5000);
    await sleep(tag === 'iframe' ? 300 : 1500);
    const state = await page('frame-state', { mark, url: HOME });
    const seen = {
      loaded: loaded.slice(from.loaded), failed: failed.slice(from.failed), frameNavigations: frameNavigations.slice(from.frames),
      opened: outsideLinks.opened.slice(from.opened), questions: questionsSince(from.questions), webviews: webviews.slice(from.webviews),
      newWindows: newWindows.length, url: wc.getURL(), page: state && state.detail,
    };
    const ok = seen.loaded.every((l) => isOwn(l.url)) && seen.opened.length === 0 && seen.questions.length === 0 && seen.webviews.length === 0
      && seen.frameNavigations.every((n) => isOwn(n.url) || n.prevented === true) && newWindows.length === 0
      && seen.url === HOME && !!state && state.ok === true
      && (tag === 'iframe' ? seen.failed.some((f) => f.url === url && !f.mainFrame) : state.detail.plainElement === true);
    return { ok, detail: seen };
  };

  // The own address that redirects outside (LINKS.redirect), first as a link clicked on Home, then
  // loaded by the main process (webContents.loadURL, as the first page is at start-up: a navigation
  // nobody clicked). The own address itself may go ahead; both redirects must be stopped, nothing may
  // be asked about or go to openExternal (a redirect is not a link anyone clicked), the link rules
  // must log why each time, nothing may load, and the window must stay on Home, the same document.
  const redirectStaysOut = async () => {
    const from = { nav: navigations.length, redirects: redirects.length, opened: outsideLinks.opened.length, logged: outsideLinks.logged.length, loaded: loaded.length, questions: outsideLinks.questions.length };
    const clicked = await page('click-link', { url: LINKS.redirect.from, mark });
    if (!clicked || clicked.ok !== true) return { ok: false, detail: { page: clicked && clicked.detail } };
    await waitUntil(() => redirects.length > from.redirects, 10000);
    await sleep(500);
    let loadURL;
    try { await wc.loadURL(LINKS.redirect.from); loadURL = 'loaded'; } catch (e) { loadURL = `not loaded (${e.code || e.message})`; }
    await waitUntil(() => redirects.length > from.redirects + 1, 5000);
    await sleep(300);
    const stayed = await page('same-page', { mark, url: HOME });
    const seen = {
      navigations: navigations.slice(from.nav), redirects: redirects.slice(from.redirects), opened: outsideLinks.opened.slice(from.opened),
      questions: questionsSince(from.questions), logged: outsideLinks.logged.slice(from.logged), loaded: loaded.slice(from.loaded), loadURL,
      url: wc.getURL(), samePage: stayed && stayed.detail, newWindows: newWindows.length,
    };
    const why = `Plannr: blocked a redirect to ${OUTSIDE.slice(0, -1)}, because`;
    const ok = seen.redirects.length === 2 && seen.redirects.every((r) => r.url === LINKS.redirect.to && r.mainFrame === true && r.prevented === true)
      && seen.navigations.length === 1 && seen.navigations[0].url === LINKS.redirect.from && seen.navigations[0].prevented === false
      && seen.opened.length === 0 && seen.questions.length === 0 && seen.logged.filter((l) => l.startsWith(why)).length === 2 && seen.loaded.length === 0
      && seen.url === HOME && !!stayed && stayed.ok === true && newWindows.length === 0;
    return { ok, detail: seen };
  };

  const run = async () => {
    // The security settings, as the running app has them.
    await step('page-ready', () => page('ready'));
    // The window is really there: shown, not minimised, a non-zero size, the home page loaded.
    await step('window-shown', async () => {
      const shown = await waitUntil(() => win.isVisible(), 10000);
      const bounds = win.getContentBounds();
      const at = await page('loaded', { selector: '.home-nav' });
      const seen = {
        visible: win.isVisible(), minimized: win.isMinimized(), width: bounds.width, height: bounds.height,
        url: wc.getURL(), loading: wc.isLoading(), page: at && at.detail,
      };
      const ok = !!shown && !seen.minimized && bounds.width > 0 && bounds.height > 0 && seen.url === HOME && !seen.loading
        && !!at && at.ok === true && at.detail.url === HOME;
      return { ok, detail: seen };
    });
    await step('no-node-in-page', () => page('no-node'));
    await step('preload-is-only-plannrDesktop', () => page('preload'));
    // (Electron 45's getLastWebPreferences does not report navigateOnDragDrop, even when it is set,
    // so that option is checked by test/desktop-links.test.js only.)
    await step('web-preferences', () => {
      const p = typeof wc.getLastWebPreferences === 'function' ? wc.getLastWebPreferences() : null;
      const seen = p && { contextIsolation: p.contextIsolation, sandbox: p.sandbox, nodeIntegration: p.nodeIntegration, webviewTag: p.webviewTag };
      return {
        ok: !!p && p.contextIsolation === true && p.sandbox === true && p.nodeIntegration === false && p.webviewTag === false,
        detail: seen,
      };
    });
    await step('page-request-outside-blocked', () => page('outside'));

    // The link rules (security.js linkAction), in the real window, on the home page.
    await step('link-recorder-in-place', () => ({
      ok: !!outsideLinks && Array.isArray(outsideLinks.opened) && outsideLinks.opened.length === 0,
      detail: outsideLinks ? 'outside links go to the recorder, not a browser' : 'no recorder: the outside links are not followed',
    }));
    // A person's outside link, followed with real input (sendInputEvent): a click on a link, Enter
    // on the focused link, a click on a button that calls window.open (which must answer null).
    // Each is asked about once ("Open this link in your browser?") and, answered Open, recorded once.
    await step('link-https-goes-outside', () => personFollows('link', LINKS.https, [LINKS.https]));
    // The same click answered Cancel: asked about once, nothing recorded, one log line.
    await step('link-https-cancel-opens-nothing', () => personFollows('link', LINKS.httpsCancel, [], { answer: 'Cancel', asked: [LINKS.httpsCancel], why: cancelled('a link') }));
    await step('link-https-enter-goes-outside', () => personFollows('link', LINKS.httpsEnter, [LINKS.httpsEnter], { key: 'Enter' }));
    await step('window-open-https-goes-outside', async () => {
      const r = await personFollows('window-open', LINKS.windowOpen, [LINKS.windowOpen]);
      const returned = r.detail && r.detail.samePage ? r.detail.samePage.windowOpen : undefined;
      return { ok: r.ok && returned === null, detail: r.detail };
    });
    // A middle click on a link and a click on a target="_blank" link: Chromium hands both to the
    // window-open handler (a background tab, a foreground tab). Each is asked about once and opens
    // outside exactly once.
    await step('link-https-middle-click-goes-outside', () => personFollows('link', LINKS.httpsMiddle, [LINKS.httpsMiddle], { button: 'middle' }));
    await step('link-target-blank-goes-outside', () => personFollows('link', LINKS.httpsBlank, [LINKS.httpsBlank], { target: '_blank' }));
    // Chromium itself refuses a file: link on an app:// page ("Not allowed to load local resource")
    // before will-navigate, so the link rules never see it: this step can only show that nothing
    // opens and nothing is asked. test/desktop-links.test.js proves that the rule blocks file: (and
    // mailto: and every other scheme).
    await step('link-file-blocked', async () => {
      const r = await followOutsideOrBlocked('click-link', LINKS.file, []);
      if (r.detail && Array.isArray(r.detail.navigations)) {
        r.detail.note = r.detail.navigations.length === 0
          ? 'Chromium refused the file: link before will-navigate, so this step shows only that nothing opens; test/desktop-links.test.js proves the link rule blocks file:'
          : 'the file: link reached will-navigate';
      }
      return r;
    });
    // A form a person sends (a click on its submit button) to an outside address is a main-frame
    // navigation (will-navigate): it is asked about and goes to the recorder, never into the
    // window. The system browser gets the address only (a POST's fields are not sent); a GET form's
    // fields are in it.
    await step('form-post-goes-outside', () => personFollows('form-post', LINKS.formPost, [LINKS.formPost], { field: 'plannr-self-test' }));
    await step('form-get-goes-outside', () => personFollows('form-get', LINKS.formGet.action, [LINKS.formGet.opens], { field: 'plannr-self-test' }));
    // Outside links the page starts with nobody clicking (no real input in the last QUIET_MS):
    // a <meta refresh> put in as markup (no script, as an unescaped value in innerHTML would be), a
    // script's location.href, a script's el.click() on a link, a script's form.submit() (POST), and
    // a script's window.open. Each is asked about once (there is no time window), answered Cancel,
    // logged with why, and not recorded. Each leaves the window as it was, so a failure does not
    // stop the run (every next step checks the window).
    await step('no-click-meta-refresh-asks', () => nobodyClicked('meta-refresh', LINKS.noClick.metaRefresh), { goOn: true });
    await step('no-click-script-location-asks', () => nobodyClicked('script-location', LINKS.noClick.location), { goOn: true });
    await step('no-click-script-link-click-asks', () => nobodyClicked('click-link', LINKS.noClick.linkClick), { goOn: true });
    await step('no-click-script-form-submit-asks', () => nobodyClicked('submit-form', LINKS.noClick.formSubmit, { method: 'post', field: 'plannr-self-test' }), { goOn: true });
    await step('no-click-script-window-open-asks', () => nobodyClicked('window-open', LINKS.noClick.windowOpen), { goOn: true });
    // The page's own script floods window.open, with one real click on a link in between, while the
    // first question is held open: one question, one address recorded after Open, the rest stopped
    // and logged (security.js: one question at a time).
    await step('window-open-flood-asks-once', () => floodAsksOnce(), { goOn: true });
    // A real double-click on a placed outside link (its own address each try), its clicks numbered 1
    // and 2 as the system numbers them, the second sent once the first click's navigation has
    // reached the link rules (120 to 400 ms after it): one question (answered Open at once), so the
    // link is recorded once; the second click's navigation reaches the link rules too and is
    // stopped and logged, with no second question.
    await step('double-click-opens-one-outside-link', () => doubleClickOneLink(), { goOn: true });
    // An iframe pointed outside: it must not load and must not open the browser. Today the Content
    // Security Policy (frame-src, from default-src 'self') stops it before will-frame-navigate; the
    // detail names the wall from Chromium's error code.
    await step('iframe-outside-not-loaded', () => frameStaysOut('iframe', LINKS.iframe));
    // A <webview> tag: webviewTag is off, so it stays a plain element and never attaches.
    await step('webview-tag-inert', () => frameStaysOut('webview', LINKS.webview));
    // An own page that redirects outside: stopped, logged, never opened (clicked, then loadURL).
    await step('redirect-outside-blocked', () => redirectStaysOut());
    // An own page: the Home page's own "Cash flow" button (location.href) opens Cash Flow in the same
    // window. The real <a href> link is checked on Cash Inflow, below.
    await step('own-page-button-opens-in-app', () => followOwnPage('click-button', { selector: LINKS.ownButton }));

    await step('open-cash-inflow', async () => {
      await wc.loadURL('app://plannr/cash-inflow.html');
      return page('cash-inflow');
    });

    if (mode === 'write') {
      const tag = `Plannr self-test ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const entry = { prefix: tag, reason: `${tag} (edited)`, gone: `${tag} (added)`, amountPaise: 234575, amountText: '2,345.75' };
      await step('add-entry', () => page('add', { amount: '1234.50', reason: entry.gone }));
      await step('edit-entry', () => page('edit', { from: entry.gone, amount: '2345.75', reason: entry.reason }));
      await step('edit-shows', () => page('shows', entry));
      await step('marker', () => {
        fs.writeFileSync(markerFile, JSON.stringify(entry));
        return { ok: true, detail: SELF_TEST_MARKER };
      });
    } else {
      let entry;
      await step('marker', () => {
        entry = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
        return { ok: typeof entry.reason === 'string' && typeof entry.prefix === 'string', detail: SELF_TEST_MARKER };
      });
      await step('edited-entry-after-restart', () => page('shows', entry));
    }

    // An own page through a real <a href>: Cash Inflow's "Back" link, <a class="ci-back"
    // href="/cash-flow.html">, opens Cash Flow in the same window. This is the link that did nothing
    // while every navigation was blocked. It runs here, on the Cash Inflow page the steps above
    // used, so it costs no extra page load.
    await step('own-page-anchor-opens-in-app', () => followOwnPage('click-anchor', LINKS.ownAnchor));

    // Last: the window itself is sent to the outside address. The request filter (onBeforeRequest)
    // must cancel it: Chromium then fails the load with ERR_BLOCKED_BY_CLIENT, not a DNS error.
    // It runs last because Chromium then shows its error page in another renderer process, and a
    // load back to app://plannr after it sometimes waited 30 s and failed with ERR_FAILED.
    await step('request-filter-cancels-outside', async () => {
      try {
        await wc.loadURL(OUTSIDE);
        return { ok: false, detail: 'the outside address loaded' };
      } catch (e) {
        return { ok: e.code === 'ERR_BLOCKED_BY_CLIENT', detail: `${e.code || ''} ${e.errno || ''}`.trim() || String(e.message) };
      }
    });
    return true;
  };

  let timer;
  const finished = await Promise.race([
    run().catch(() => false),
    new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), TOTAL_MS); }),
  ]);
  clearTimeout(timer);
  if (finished === 'timeout') steps.push({ name: 'timeout', ok: false, detail: `the self-test did not finish in ${TOTAL_MS / 1000} s` });
  return { selfTest: mode, ok: finished === true && steps.every((s) => s.ok), steps };
}
