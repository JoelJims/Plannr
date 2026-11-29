// "Send PDF" on a daily report reminder, the Overview side (npm run test:remind-send),
// docs/share-and-reminder-pdf-plan.md, section 4. The reminder's button opens
// /overview.html?send=1&part=<part>&theme=<theme> (public/notifications.js). Overview must take ?send
// out of the address first (so a reload or Back never builds or sends again), build that part and
// theme, then follow the "Send PDFs to" setting through public/share-pdf.js: WhatsApp -> ShareTo,
// Email -> MailComposer with the saved recipients and subject, Ask each time -> the share sheet, with
// the same fallbacks and offline note as the Overview buttons. If the PDF cannot be made, it says so
// and calls nothing that shares. Nothing is ever sent: WhatsApp, the mail app or the sheet only opens.
// Overview's PDF section (#ovPdfPart) then shows the reminder's part, also when the PDF failed, so
// tapping Download PDF again (after the share sheet was closed, say) makes that part again; it still
// asks the theme. A plain Overview load, without ?send, shows Whole overview.
//
// In Chromium, under local-server.js (static files only, no database), as a 320 px Android phone,
// with recording stand-ins for the phone's plugins (the same ones as test-ui/ws2c-share.js), and a
// PdfGenerator stand-in that records which part and theme it was asked for and can be told to fail.
// A plain browser (no app plugins) checks that ?send only shows a short note.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const http = require('http');

const PORT = 8131; // its own port: no other test-ui suite uses it
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const CORE = '/node_modules/@capacitor/core/dist/index.js';
const PDFGEN = '/node_modules/@capgo/capacitor-pdf-generator/dist/esm/index.js';
const CORE_STANDIN = `export * from '${CORE}?real';
export function registerPlugin(name) { return window.__native.plugin(name); }
export const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true, registerPlugin };
`;
// The PDF plugin: records the part (from the file name local-api.js gives it) and the theme (the
// page background of the PDF's HTML, core/overview-pdf.js), and answers a PDF that says both.
const PDF_STANDIN = `export const PdfGenerator = {
  async fromData(options) {
    const n = window.__native;
    const part = (/^plannr-overview-(\\w+)\\.pdf$/.exec(options.fileName) || [])[1] || '?';
    const theme = /body \\{[^}]*background: #15161a/.test(options.data) ? 'dark' : /body \\{[^}]*background: #ffffff/.test(options.data) ? 'light' : '?';
    n.pdf.push({ part, theme });
    n.ever.push('PdfGenerator.fromData');
    if (n.behave.pdf === 'error') throw new Error('stand-in PDF plugin failed');
    return { type: 'base64', base64: btoa('%PDF-1.4 stand-in part=' + part + ' theme=' + theme) };
  },
};
`;
const CACHE = 'file:///data/user/0/com.plannr.app/cache/';

let failures = 0;
const check = (name, ok, detail) => { console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failures++; };

// Runs in the page before any of its scripts (as test-ui/ws2c-share.js). The suite sets behave/offline
// through sessionStorage before a page load, because each check is a fresh load of Overview.
function nativeStandIns() {
  const saved = JSON.parse(sessionStorage.getItem('__nativeSetup') || '{}');
  Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !(window.__native && window.__native.offline) });
  const calls = [];
  const ever = [];
  window.__native = {
    calls,
    ever,
    pdf: [],
    offline: !!saved.offline,
    behave: Object.assign({ whatsapp: 'opened', mail: 'yes', share: 'ok', pdf: 'ok' }, saved.behave || {}),
    plugin(name) {
      return new Proxy({}, {
        get(_, method) {
          if (typeof method !== 'string' || method === '$$typeof') return undefined;
          if (method === 'toJSON') return () => ({});
          return (...args) => window.__native.call(name, method, args);
        },
      });
    },
    async call(plugin, method, args) {
      if (method === 'then') { ever.push(`${plugin}.then`); throw new Error(`"${plugin}.then()" is not implemented on android`); }
      calls.push({ plugin, method, args: JSON.parse(JSON.stringify(args.filter((a) => typeof a !== 'function'))) });
      ever.push(`${plugin}.${method}`);
      const b = window.__native.behave;
      if (plugin === 'Filesystem' && method === 'writeFile') return { uri: 'file:///data/user/0/com.plannr.app/cache/' + args[0].path };
      if (plugin === 'ShareTo' && method === 'whatsapp') {
        if (b.whatsapp === 'error') throw new Error('stand-in ShareTo failed');
        return b.whatsapp === 'opened' ? { opened: true, app: 'com.whatsapp' } : { opened: false, reason: 'not-installed' };
      }
      if (plugin === 'MailComposer' && method === 'canComposeMail') return { canCompose: b.mail !== 'none' };
      if (plugin === 'MailComposer' && method === 'composeMail') return { status: 'unknown' };
      if (plugin === 'Share' && method === 'share') {
        if (b.share === 'cancel') throw new Error('Share canceled'); // the user closed the share sheet
        return {};
      }
      if (method === 'addListener') return { remove: async () => {} };
      return {};
    },
  };
}

const waitForServer = () => new Promise((resolve, reject) => {
  const started = Date.now();
  const tryOnce = () => http.get(`${BASE}/overview.html`, (res) => { res.resume(); resolve(); })
    .on('error', () => (Date.now() - started > 10000 ? reject(new Error('local-server.js did not start')) : setTimeout(tryOnce, 150)));
  tryOnce();
});

(async () => {
  // local-server.js serves files only and opens no database; PLANNR_DB is set anyway, to a temp path.
  const env = { ...process.env, PLANNR_DB: path.join(os.tmpdir(), `plannr-remind-send-${process.pid}.db`) };
  const server = spawn(process.execPath, ['local-server.js', String(PORT)], { cwd: ROOT, stdio: 'ignore', env });
  const browser = await chromium.launch();
  const outside = [];
  const outsideOf = (p) => p.on('request', (r) => { if (!r.url().startsWith(BASE + '/') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url()); });
  try {
    await waitForServer();

    // ---- 1. a plain browser (no app plugins): ?send shows Overview with a short note, nothing breaks ----
    {
      const page = await (await browser.newContext({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true })).newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      outsideOf(page);
      await page.goto(`${BASE}/overview.html?send=1&part=pie&theme=dark`, { waitUntil: 'load' });
      check('plain browser: ?send is taken out of the address at once', await page.evaluate(() => location.search) === '', await page.evaluate(() => location.href));
      await page.waitForFunction(() => document.getElementById('ovMsg').classList.contains('show'), null, { timeout: 15000 }).catch(() => {});
      const note = ((await page.textContent('#ovMsg')) || '').trim();
      check('plain browser: a short note says sending from a reminder needs the app', await page.isVisible('#ovMsg') && /Plannr app/.test(note) && /Download PDF/.test(note), note);
      check('plain browser: Overview is shown (Download PDF works as before)', await page.isVisible('#ovPdfBtn'));
      const sel = await page.$eval('#ovPdfPart', (el) => ({ value: el.value, label: el.selectedOptions[0] && el.selectedOptions[0].textContent }));
      check('plain browser: the PDF section shows the reminder\'s part (Pie chart), for Download PDF', sel.value === 'pie' && sel.label === 'Pie chart', JSON.stringify(sel));
      check('plain browser: no page errors', errors.length === 0, errors.join(' | '));
      await page.context().close();
    }

    // ---- 2. the app (native stand-ins), as a small Android phone: 320 px wide, touch, pixel ratio 2 ----
    const context = await browser.newContext({
      viewport: { width: 320, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
    });
    await context.addInitScript(nativeStandIns);
    await context.route((url) => url.pathname === CORE && !url.search, (route) => route.fulfill({ contentType: 'text/javascript', body: CORE_STANDIN }));
    await context.route((url) => url.pathname === PDFGEN, (route) => route.fulfill({ contentType: 'text/javascript', body: PDF_STANDIN }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    outsideOf(page);

    const everAll = [];
    const keepEver = async () => { everAll.push(...await page.evaluate(() => (window.__native ? window.__native.ever : [])).catch(() => [])); };
    const setup = (s) => page.evaluate((x) => sessionStorage.setItem('__nativeSetup', JSON.stringify(x)), s);
    const setShare = (body) => page.evaluate(async (b) => {
      await import('/local-bootstrap.js');
      const r = await fetch('/api/share-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
      return r.status;
    }, body);
    const named = (list, plugin, method) => list.filter((c) => c.plugin === plugin && c.method === method);
    const sharing = (list) => list.filter((c) => ['Share', 'ShareTo', 'MailComposer'].includes(c.plugin) || (c.plugin === 'Filesystem' && c.method === 'writeFile'));
    // What Overview's PDF section (the select Download PDF and the Send buttons read) shows.
    const pdfSection = () => page.$eval('#ovPdfPart', (el) => ({ part: el.value, partLabel: el.selectedOptions[0] ? el.selectedOptions[0].textContent : '' }));
    const localDate = () => page.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
    // Open Overview as the reminder's button does, with `behave`/`offline` for this load. Waits until
    // the page has handed the PDF over (`until`: the plugin call expected) or said something, then
    // a little longer so a second, unwanted call would be seen too.
    const fromReminder = async (query, { behave = {}, offline = false, until = null } = {}) => {
      await keepEver();
      await setup({ behave, offline });
      await page.goto(`${BASE}/overview.html${query}`, { waitUntil: 'load' });
      const address = await page.evaluate(() => location.search);
      await page.waitForFunction((u) => (u
        ? window.__native.calls.some((c) => `${c.plugin}.${c.method}` === u)
        : document.getElementById('ovMsg').classList.contains('show')), until, { timeout: 20000 }).catch(() => {});
      await page.waitForFunction(() => document.getElementById('ovMsg').classList.contains('show'), null, { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(400);
      return {
        address,
        calls: await page.evaluate(() => window.__native.calls),
        pdf: await page.evaluate(() => window.__native.pdf),
        msg: ((await page.textContent('#ovMsg')) || '').trim(),
        visible: await page.isVisible('#ovMsg'),
        modal: await page.locator('[data-ch]').count(),
        ...await pdfSection(),
      };
    };
    const decoded = (w) => (w ? Buffer.from(w.args[0].data, 'base64').toString() : '');

    // Load once to set up the local database, then the settings for each target.
    await page.goto(`${BASE}/overview.html`, { waitUntil: 'load' });
    await page.waitForSelector('#ovSendRow[data-state]', { state: 'attached', timeout: 20000 });
    let shown = await pdfSection();
    check('a plain Overview load (no ?send) shows Whole overview in the PDF section', shown.part === 'full' && shown.partLabel === 'Whole overview', JSON.stringify(shown));

    // -- Ask each time (the default): the share sheet --
    let r = await fromReminder('?send=1&part=table&theme=dark', { until: 'Share.share' });
    let w = named(r.calls, 'Filesystem', 'writeFile');
    const today = await localDate();
    check('ask: ?send is out of the address before anything else', r.address === '', r.address);
    check('ask: the PDF of the reminder\'s part and theme is built (no theme question)', JSON.stringify(r.pdf) === '[{"part":"table","theme":"dark"}]' && r.modal === 0, JSON.stringify(r.pdf));
    check('ask: the PDF section shows the reminder\'s part (Transaction table)', r.part === 'table' && r.partLabel === 'Transaction table', JSON.stringify({ part: r.part, label: r.partLabel }));
    check('ask: that PDF is written to the cache', w.length === 1 && w[0].args[0].path === `plannr-overview-table-${today}.pdf` && w[0].args[0].directory === 'CACHE'
      && decoded(w[0]) === '%PDF-1.4 stand-in part=table theme=dark', JSON.stringify(w.map((c) => ({ ...c.args[0], data: decoded(c) }))));
    let sheet = named(r.calls, 'Share', 'share');
    check('ask: the share sheet opens with it; no WhatsApp, no mail app', sheet.length === 1 && sheet[0].args[0].files[0] === CACHE + w[0].args[0].path
      && r.calls.every((c) => c.plugin !== 'ShareTo' && c.plugin !== 'MailComposer'), JSON.stringify(sheet));

    // A reminder from before (or a hand-made link) with no or odd part and theme: the Full, Light PDF.
    r = await fromReminder('?send=1&part=../x&theme=neon', { until: 'Share.share' });
    check('odd part and theme: the Full, Light PDF', JSON.stringify(r.pdf) === '[{"part":"full","theme":"light"}]' && r.address === '', JSON.stringify(r.pdf));
    check('odd part: the PDF section shows Whole overview', r.part === 'full' && r.partLabel === 'Whole overview', JSON.stringify({ part: r.part, label: r.partLabel }));

    // The share sheet closed after a reminder's Send PDF: the page says to tap the button again, and
    // Download PDF then asks the theme as always and makes the reminder's part, not the Whole overview.
    r = await fromReminder('?send=1&part=table&theme=dark', { behave: { share: 'cancel' }, until: 'Share.share' });
    check('sheet closed: the page says to tap the button again', r.visible && /PDF not shared: the share sheet was closed\. Tap the button again to share it\./.test(r.msg), r.msg);
    check('sheet closed: the PDF section shows the reminder\'s part (Transaction table)', r.part === 'table' && r.partLabel === 'Transaction table', JSON.stringify({ part: r.part, label: r.partLabel }));
    await page.click('#ovPdfBtn');
    const asked = await page.waitForSelector('[data-ch="0"]', { state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
    check('tap again: Download PDF asks the theme, as always', asked);
    if (asked) {
      await page.click('[data-ch="0"]'); // Light
      await page.waitForFunction(() => window.__native.calls.filter((c) => c.plugin === 'Share' && c.method === 'share').length >= 2, null, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    const tapped = await page.evaluate(() => ({ pdf: window.__native.pdf, writes: window.__native.calls.filter((c) => c.plugin === 'Filesystem' && c.method === 'writeFile').map((c) => c.args[0].path) }));
    check('tap again: the reminder\'s part again (Transaction table, light as picked)', JSON.stringify(tapped.pdf) === '[{"part":"table","theme":"dark"},{"part":"table","theme":"light"}]'
      && tapped.writes.length === 2 && tapped.writes[1] === `plannr-overview-table-${today}.pdf`, JSON.stringify(tapped));

    await keepEver();
    r = await fromReminder('?send=1&part=pie&theme=light', { offline: true, until: 'Share.share' });
    check('ask, offline: the sheet still opens, with the offline note', named(r.calls, 'Share', 'share').length === 1
      && r.visible && /You're offline/.test(r.msg) && /the app you pick will send it/.test(r.msg), r.msg);

    // -- WhatsApp --
    check('saving target "whatsapp" works', await setShare({ target: 'whatsapp', emailTo: [], emailSubject: '' }) === 200);
    r = await fromReminder('?send=1&part=pie&theme=light', { until: 'ShareTo.whatsapp' });
    w = named(r.calls, 'Filesystem', 'writeFile');
    let wa = named(r.calls, 'ShareTo', 'whatsapp');
    check('whatsapp: the pie chart PDF, light', JSON.stringify(r.pdf) === '[{"part":"pie","theme":"light"}]' && decoded(w[0]) === '%PDF-1.4 stand-in part=pie theme=light', JSON.stringify(r.pdf));
    check('whatsapp: the PDF section shows the reminder\'s part (Pie chart)', r.part === 'pie' && r.partLabel === 'Pie chart', JSON.stringify({ part: r.part, label: r.partLabel }));
    check('whatsapp: ShareTo.whatsapp gets that file; no sheet, no mail app', wa.length === 1 && wa[0].args[0].path === `${CACHE}plannr-overview-pie-${today}.pdf`
      && named(r.calls, 'Share', 'share').length === 0 && r.calls.every((c) => c.plugin !== 'MailComposer'), JSON.stringify(wa));
    check('whatsapp: the page says to pick the chat and tap Send there', r.visible && /WhatsApp opened with the PDF attached/.test(r.msg) && /tap Send/.test(r.msg), r.msg);

    // Reload and Back after a send: nothing is built or handed over again.
    await keepEver();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#ovSendRow[data-state="native"]', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(1500);
    let again = await page.evaluate(() => ({ search: location.search, calls: window.__native.calls.filter((c) => c.plugin !== 'LocalNotifications'), pdf: window.__native.pdf }));
    check('a reload after a send does not build or send again', again.search === '' && again.pdf.length === 0 && sharing(again.calls).length === 0, JSON.stringify(again));
    await keepEver();
    await page.goto(`${BASE}/home.html`, { waitUntil: 'load' });
    await page.goBack({ waitUntil: 'load' });
    await page.waitForSelector('#ovSendRow[data-state="native"]', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(1500);
    again = await page.evaluate(() => ({ path: location.pathname, search: location.search, calls: window.__native.calls.filter((c) => c.plugin !== 'LocalNotifications'), pdf: window.__native.pdf }));
    check('Back to Overview after a send does not build or send again', again.path === '/overview.html' && again.search === '' && again.pdf.length === 0 && sharing(again.calls).length === 0, JSON.stringify(again));

    r = await fromReminder('?send=1&part=full&theme=dark', { behave: { whatsapp: 'missing' }, until: 'Share.share' });
    check('whatsapp missing: ShareTo was asked, then the share sheet opens with the PDF', named(r.calls, 'ShareTo', 'whatsapp').length === 1 && named(r.calls, 'Share', 'share').length === 1);
    check('whatsapp missing: the page says why', r.visible && /WhatsApp is not installed, so the share sheet opened instead/.test(r.msg), r.msg);

    r = await fromReminder('?send=1&part=full&theme=dark', { behave: { whatsapp: 'error' }, until: 'Share.share' });
    check('ShareTo failing: the share sheet opens and the page says why', named(r.calls, 'Share', 'share').length === 1
      && /Could not open WhatsApp/.test(r.msg) && /stand-in ShareTo failed/.test(r.msg), r.msg);

    r = await fromReminder('?send=1&part=full&theme=light', { offline: true, until: 'ShareTo.whatsapp' });
    check('whatsapp, offline: handed to WhatsApp with the offline note', named(r.calls, 'ShareTo', 'whatsapp').length === 1
      && /You're offline/.test(r.msg) && /WhatsApp will send it when you're back online/.test(r.msg), r.msg);

    // -- Email --
    check('saving target "email" with two recipients and a subject works',
      await setShare({ target: 'email', emailTo: ['a@example.com', 'b@example.org'], emailSubject: 'Site report {date}' }) === 200);
    r = await fromReminder('?send=1&part=ledger&theme=dark', { until: 'MailComposer.composeMail' });
    w = named(r.calls, 'Filesystem', 'writeFile');
    const compose = named(r.calls, 'MailComposer', 'composeMail');
    check('email: the Spending by Ledger PDF, dark', JSON.stringify(r.pdf) === '[{"part":"ledger","theme":"dark"}]' && decoded(w[0]) === '%PDF-1.4 stand-in part=ledger theme=dark', JSON.stringify(r.pdf));
    check('email: the mail app is checked for, then opened with the recipients, the subject ({date} filled in) and the PDF',
      named(r.calls, 'MailComposer', 'canComposeMail').length === 1 && compose.length === 1
      && JSON.stringify(compose[0].args[0].to) === JSON.stringify(['a@example.com', 'b@example.org'])
      && compose[0].args[0].subject === `Site report ${today}`
      && JSON.stringify(compose[0].args[0].attachments) === JSON.stringify([{ path: `${CACHE}plannr-overview-ledger-${today}.pdf` }]), JSON.stringify(compose));
    check('email: no share sheet, no WhatsApp', named(r.calls, 'Share', 'share').length === 0 && r.calls.every((c) => c.plugin !== 'ShareTo'));
    check('email: the page says to tap Send in the mail app', r.visible && /mail app opened with the PDF attached/.test(r.msg) && /tap Send/.test(r.msg), r.msg);

    r = await fromReminder('?send=1&part=table&theme=light', { behave: { mail: 'none' }, until: 'Share.share' });
    check('no mail app: composeMail is not called; the share sheet opens', named(r.calls, 'MailComposer', 'composeMail').length === 0 && named(r.calls, 'Share', 'share').length === 1);
    check('no mail app: the page says why', r.visible && /No mail app is set up on this phone, so the share sheet opened instead/.test(r.msg), r.msg);

    r = await fromReminder('?send=1&part=table&theme=light', { offline: true, until: 'MailComposer.composeMail' });
    check('email, offline: the mail app still opens, with the offline note', named(r.calls, 'MailComposer', 'composeMail').length === 1
      && /You're offline/.test(r.msg) && /mail app will send it when you're back online/.test(r.msg), r.msg);

    // -- The PDF cannot be made: say so, share nothing --
    r = await fromReminder('?send=1&part=pie&theme=dark', { behave: { pdf: 'error' } });
    check('PDF fails: the PDF plugin was asked', r.pdf.length === 1, JSON.stringify(r.pdf));
    check('PDF fails: a clear message that nothing was sent', r.visible && /Couldn't make the PDF, so nothing was sent\. Try again from Overview\./.test(r.msg)
      && /stand-in PDF plugin failed/.test(r.msg), r.msg);
    check('PDF fails: zero file writes, share, WhatsApp or mail calls', sharing(r.calls).length === 0, JSON.stringify(sharing(r.calls)));
    check('PDF fails: ?send is still out of the address', r.address === '' && await page.evaluate(() => location.search) === '');
    check('PDF fails: the PDF section shows the reminder\'s part (Pie chart), for trying again', r.part === 'pie' && r.partLabel === 'Pie chart', JSON.stringify({ part: r.part, label: r.partLabel }));

    // A plain Overview load after that, without ?send: Whole overview again, nothing built.
    await keepEver();
    await page.goto(`${BASE}/overview.html`, { waitUntil: 'load' });
    await page.waitForSelector('#ovSendRow[data-state="native"]', { state: 'attached', timeout: 20000 });
    await page.waitForTimeout(400);
    shown = await pdfSection();
    const plainPdf = await page.evaluate(() => window.__native.pdf);
    check('a plain Overview load after a reminder\'s send shows Whole overview and builds nothing', shown.part === 'full' && shown.partLabel === 'Whole overview' && plainPdf.length === 0, JSON.stringify({ ...shown, pdf: plainPdf }));

    // -- On the 320 px phone: the message is on the screen and the page does not scroll sideways --
    r = await fromReminder('?send=1&part=full&theme=light', { until: 'MailComposer.composeMail' });
    await page.$eval('#ovMsg', (el) => el.scrollIntoView({ block: 'center' }));
    const box = await page.$eval('#ovMsg', (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), vw: document.documentElement.clientWidth, vh: innerHeight }; });
    check('320 px: the message is shown and lies inside the screen', r.visible && box.right > box.left && box.left >= 0 && box.right <= box.vw && box.top >= 0 && box.bottom <= box.vh, JSON.stringify(box));
    const scroll = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    check('320 px: no sideways scrolling', scroll.sw <= scroll.cw, JSON.stringify(scroll));

    // -- Never sends --
    await keepEver();
    check('no plugin method that sends was ever called', everAll.length > 0 && !everAll.some((m) => /send/i.test(m)), `${everAll.length} calls: ${[...new Set(everAll)].join(', ')}`);
    check('no plugin object was ever awaited (no "<Plugin>.then" call)', !everAll.some((m) => /\.then$/.test(m)));
    check('app: no page errors', errors.length === 0, errors.join(' | '));
    check('no request went anywhere outside the app', outside.length === 0, outside.join(' | '));
  } catch (e) {
    check('suite ran to the end', false, e.message);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nall remind-send checks passed');
  process.exit(failures ? 1 : 0);
})();
