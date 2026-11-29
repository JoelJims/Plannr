// Share settings on Home (npm run test:share-settings), in a real browser against server.js on a
// temp database (test/helpers.js). docs/share-and-reminder-pdf-plan.md, section 3: where PDFs go
// (WhatsApp / Email / Ask each time), the email recipient(s) and the subject. Checks: the defaults show,
// a save is read back after a reload, a bad address is refused with the server's message and changes
// nothing, a failed save request shows a message, and the page throws no errors. Nothing is sent anywhere: this only stores settings.
// Also the PDF each daily report reminder sends (section 3, "Per reminder: which PDF"): the reminders
// section offers which part and Light or Dark, default Full and Light, saved with the time; each
// listed reminder can change its own; the choice is keyboard usable, labelled, has the same field
// border as the other fields, and fits a 320 px phone (inside the screen, reachable, no sideways scroll).
// And in the app, a reschedule that fails after a PDF change is said on screen and does not stop the
// next change from being saved (public/home.html, the notifSaving queue).
const H = require('../test/helpers');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

let failures = 0;
const check = (name, ok, detail) => { console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failures++; };

(async () => {
  const base = (await H.startApp()).base;
  H.db.prepare("DELETE FROM settings WHERE key IN ('share_target', 'share_email_to', 'share_email_subject', 'daily_report_times')").run();
  const browser = await chromium.launch();
  const errors = [];
  try {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/home.html`, { waitUntil: 'networkidle' });

    const section = page.locator('#shareSettings');
    check('Home has a "Sending PDFs" section', await section.count() === 1);
    if (await section.count() !== 1) throw new Error('no #shareSettings section');
    const target = page.locator('#shareTargetSelect');
    const to = page.locator('#shareEmailTo');
    const subject = page.locator('#shareEmailSubject');
    const save = page.locator('#shareSaveBtn');
    const msg = page.locator('#shareMsg');
    await page.waitForFunction(() => document.getElementById('shareSettings').dataset.loaded === '1');
    check('defaults: "Ask each time", no recipient, the default subject',
      await target.inputValue() === 'ask' && await to.inputValue() === '' && await subject.inputValue() === 'Plannr report – {date}',
      `${await target.inputValue()} / "${await to.inputValue()}" / "${await subject.inputValue()}"`);
    check('each field has a label', await page.locator('label[for="shareTargetSelect"]').count() === 1
      && await page.locator('label[for="shareEmailTo"]').count() === 1 && await page.locator('label[for="shareEmailSubject"]').count() === 1);

    await target.selectOption('email');
    await to.fill('a@example.com, b@example.org');
    await subject.fill('Site report');
    await save.click();
    await page.waitForFunction(() => !document.getElementById('shareMsg').hidden);
    check('Save says "Saved."', (await msg.textContent()).trim() === 'Saved.', await msg.textContent());
    const api = (await H.get('/api/share-settings')).json;
    check('…and the server holds it', JSON.stringify(api) === JSON.stringify({ target: 'email', emailTo: ['a@example.com', 'b@example.org'], emailSubject: 'Site report' }), JSON.stringify(api));

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.getElementById('shareSettings').dataset.loaded === '1');
    check('after a reload the saved values show', await target.inputValue() === 'email'
      && await to.inputValue() === 'a@example.com, b@example.org' && await subject.inputValue() === 'Site report',
      `${await target.inputValue()} / "${await to.inputValue()}" / "${await subject.inputValue()}"`);

    await to.fill('a@example.com, not-an-address');
    await save.click();
    await page.waitForFunction(() => document.getElementById('shareMsg').classList.contains('error'));
    check('a bad address is refused with a clear message', /email addresses/.test(await msg.textContent()), await msg.textContent());
    const after = (await H.get('/api/share-settings')).json;
    check('…and nothing changed on the server', JSON.stringify(after.emailTo) === JSON.stringify(['a@example.com', 'b@example.org']), JSON.stringify(after));
    // A failed request (no answer at all) is caught and said on screen, not left as a silent rejection.
    await page.route('**/api/share-settings', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
    await to.fill('a@example.com');
    await save.click();
    await page.waitForFunction(() => /Could not save/.test(document.getElementById('shareMsg').textContent), null, { timeout: 3000 }).catch(() => {});
    check('a failed save request shows a message', /Could not save/.test(await msg.textContent()) && await msg.evaluate((el) => el.classList.contains('error')), await msg.textContent());
    await page.unroute('**/api/share-settings');

    // ---- The PDF each daily report reminder sends ----
    const reminders = async () => (await H.get('/api/notification-times')).json.reminders;
    const reminderOf = async (time) => JSON.stringify((await reminders()).find((x) => x.time === time));
    const notifMsg = page.locator('#notifMsg');
    // Empties the reminders message, then waits for it to say `re` (the answer to the next action).
    const clearMsg = () => page.evaluate(() => { const m = document.getElementById('notifMsg'); m.textContent = ''; m.className = 'notif-msg'; });
    const waitMsg = (re) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('notifMsg').textContent), re.source, { timeout: 5000 }).catch(() => {});
    const item = (time) => page.locator(`#notifList li:has(select[data-time="${time}"])`);
    check('the reminders section offers which PDF and Light or Dark for a new reminder',
      await page.locator('#notifPartInput').count() === 1 && await page.locator('#notifThemeInput').count() === 1);
    if (await page.locator('#notifPartInput').count() !== 1) throw new Error('no per-reminder PDF choice on Home');
    check('…with plain labels', await page.locator('label[for="notifPartInput"]').count() === 1 && await page.locator('label[for="notifThemeInput"]').count() === 1,
      `${await page.locator('label[for="notifPartInput"]').textContent().catch(() => '-')} / ${await page.locator('label[for="notifThemeInput"]').textContent().catch(() => '-')}`);
    check('…the four Overview parts and Light / Dark', JSON.stringify(await page.$$eval('#notifPartInput option', (o) => o.map((x) => x.value))) === '["full","pie","table","ledger"]'
      && JSON.stringify(await page.$$eval('#notifThemeInput option', (o) => o.map((x) => x.value))) === '["light","dark"]');
    check('…default Full and Light', await page.inputValue('#notifPartInput') === 'full' && await page.inputValue('#notifThemeInput') === 'light');

    await page.fill('#notifTimeInput', '07:30');
    await page.selectOption('#notifPartInput', 'pie');
    await page.selectOption('#notifThemeInput', 'dark');
    await clearMsg();
    await page.click('#notifAddBtn');
    await waitMsg(/Saved/);
    await page.fill('#notifTimeInput', '18:00');
    await page.click('#notifAddBtn');
    await page.waitForFunction(() => document.querySelectorAll('#notifList select[data-time]').length === 4, null, { timeout: 5000 }).catch(() => {});
    check('a reminder is saved with the PDF chosen for it; the next one gets the defaults',
      JSON.stringify(await reminders()) === JSON.stringify([{ time: '07:30', part: 'pie', theme: 'dark' }, { time: '18:00', part: 'full', theme: 'light' }]), JSON.stringify(await reminders()));
    check('after adding, the choice goes back to Full and Light', await page.inputValue('#notifPartInput') === 'full' && await page.inputValue('#notifThemeInput') === 'light');
    check('each listed reminder shows its own PDF choice',
      await item('07:30').locator('select.notif-part').inputValue() === 'pie' && await item('07:30').locator('select.notif-theme').inputValue() === 'dark'
      && await item('18:00').locator('select.notif-part').inputValue() === 'full' && await item('18:00').locator('select.notif-theme').inputValue() === 'light');
    const names = await page.$$eval('#notifList select[data-time]', (els) => els.map((el) => el.getAttribute('aria-label') || ''));
    check('each listed choice is named for its reminder (screen readers)', names.length === 4
      && names.every((n) => /PDF|Theme/.test(n)) && names.filter((n) => /7:30 AM/.test(n)).length === 2 && names.filter((n) => /6:00 PM/.test(n)).length === 2, JSON.stringify(names));
    // Each listed select also has a visible label, whose text is part of the name above (WCAG 2.5.3).
    check('…and a visible label', await page.$$eval('#notifList select[data-time]', (els) => els.length === 4 && els.every((el) => {
      const l = document.querySelector(`label[for="${el.id}"]`);
      return !!l && l.offsetWidth > 0 && (el.getAttribute('aria-label') || '').includes(l.textContent.trim());
    })));

    // Keyboard only: Tab from the 6:00 PM reminder's PDF choice to its theme, then arrow down to Dark.
    await item('18:00').locator('select.notif-part').focus();
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => { const a = document.activeElement; return a && a.classList.contains('notif-theme') ? a.dataset.time : null; });
    check('keyboard: Tab moves from a reminder\'s PDF choice to its theme', focused === '18:00', String(focused));
    await clearMsg();
    await page.keyboard.press('ArrowDown');
    await waitMsg(/Saved/);
    check('keyboard: arrow down picks Dark, and it is saved with that reminder',
      await reminderOf('18:00') === JSON.stringify({ time: '18:00', part: 'full', theme: 'dark' }), JSON.stringify(await reminders()));
    await clearMsg();
    await item('07:30').locator('select.notif-part').selectOption('ledger');
    await waitMsg(/Saved/);
    check('changing a listed reminder\'s PDF saves it, its time and theme unchanged',
      await reminderOf('07:30') === JSON.stringify({ time: '07:30', part: 'ledger', theme: 'dark' }), JSON.stringify(await reminders()));

    await page.route('**/api/notification-times', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
    await clearMsg();
    await item('07:30').locator('select.notif-theme').selectOption('light');
    await page.waitForFunction(() => document.getElementById('notifMsg').classList.contains('error'), null, { timeout: 5000 }).catch(() => {});
    check('a failed save says so and the choice goes back to what is saved', /Could not save/.test(await notifMsg.textContent())
      && await item('07:30').locator('select.notif-theme').inputValue() === 'dark' && await reminderOf('07:30') === JSON.stringify({ time: '07:30', part: 'ledger', theme: 'dark' }),
      `${await notifMsg.textContent()} / ${await item('07:30').locator('select.notif-theme').inputValue()}`);
    await page.unroute('**/api/notification-times');

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelectorAll('#notifList select[data-time]').length === 4, null, { timeout: 5000 }).catch(() => {});
    check('after a reload each reminder still shows its PDF', await item('07:30').locator('select.notif-part').inputValue() === 'ledger'
      && await item('07:30').locator('select.notif-theme').inputValue() === 'dark' && await item('18:00').locator('select.notif-theme').inputValue() === 'dark');

    // The field border: the same as the other fields on Home (the time field, the "Send PDFs to" select).
    const border = (sel) => page.$eval(sel, (el) => { const c = getComputedStyle(el); return `${c.borderTopWidth} ${c.borderTopStyle} ${c.borderTopColor} / ${c.borderRightWidth} ${c.borderBottomWidth} ${c.borderLeftWidth} ${c.borderBottomColor}`; });
    const want = await border('#shareTargetSelect');
    const got = [await border('#notifPartInput'), await border('#notifThemeInput'), await border('#notifList select.notif-part'), await border('#notifList select.notif-theme')];
    check('the PDF choices have the same field border as the other fields', got.every((b) => b === want) && want === await border('#notifTimeInput'), `${want} vs ${got.join(' ; ')}`);

    check('no page errors', errors.length === 0, errors.join(' | '));

    // ---- In the app: scheduling the reminders again fails once (review, 2026-11-28) ----
    // A PDF or Theme change is saved, then the reminders are scheduled again with it
    // (notifications.js onReminderPdfChanged). If that rejects (here LocalNotifications.schedule), the
    // page must say the choice is saved but the reminders are not set, and the NEXT change must still
    // be saved and reported: Home runs the changes one after another, and one failure must not leave
    // that queue stuck until a reload. Home still talks to server.js; only /notifications.js is served
    // with its two imports replaced by stand-ins on window.__ln (as test/notifications.test.js does):
    // a native platform, and a LocalNotifications that records its calls and, when told, rejects the
    // next schedule() of the daily report reminders (ids 101-105).
    {
      const RESCHEDULE_FAILED = 'Saved, but the reminders could not be set again, so they may not come. Change it again, or close Plannr (swipe it away) and open it again.';
      const ctx = await browser.newContext();
      await ctx.addInitScript(() => {
        const calls = [];
        const ln = {
          calls,
          failSchedules: 0,
          async registerActionTypes() { calls.push('registerActionTypes'); },
          async cancel() { calls.push('cancel'); },
          async checkPermissions() { calls.push('checkPermissions'); return { display: 'granted' }; },
          async requestPermissions() { calls.push('requestPermissions'); return { display: 'granted' }; },
          async checkExactNotificationSetting() { return { exact_alarm: 'granted' }; },
          async changeExactNotificationSetting() { return { exact_alarm: 'granted' }; },
          async schedule(o) {
            const daily = o.notifications.filter((n) => n.id >= 101 && n.id <= 105);
            if (daily.length && ln.failSchedules > 0) { ln.failSchedules--; calls.push('schedule:rejected'); throw new Error('stand-in schedule() failed'); }
            calls.push(daily.length ? 'schedule:daily ' + JSON.stringify(daily.map((n) => n.extra)) : 'schedule:other');
            return { notifications: [] };
          },
          addListener() { return Promise.resolve({ remove: async () => {} }); },
        };
        window.__ln = { Capacitor: { isNativePlatform: () => true }, LocalNotifications: ln };
      });
      const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'notifications.js'), 'utf8')
        .replace(/^import \{ Capacitor \} from '@capacitor\/core';\r?$/m, 'const { Capacitor } = window.__ln;')
        .replace(/^import \{ LocalNotifications \} from '@capacitor\/local-notifications';\r?$/m, 'const { LocalNotifications } = window.__ln;');
      check('in the app: notifications.js is served with both imports replaced by the stand-ins', !/^import /m.test(src));
      await ctx.route((url) => url.pathname === '/notifications.js', (route) => route.fulfill({ contentType: 'text/javascript', body: src }));
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      await p.goto(`${base}/home.html`, { waitUntil: 'networkidle' });
      await p.waitForFunction(() => document.querySelectorAll('#notifList select[data-time]').length === 4, null, { timeout: 5000 }).catch(() => {});
      const lnCalls = () => p.evaluate(() => window.__ln.LocalNotifications.calls.slice());
      // Home schedules the saved reminders when it opens; the failure is armed only after that.
      await p.waitForFunction(() => window.__ln.LocalNotifications.calls.some((c) => c.startsWith('schedule:daily')), null, { timeout: 5000 }).catch(() => {});
      check('in the app: Home schedules the saved reminders when it opens', (await lnCalls()).some((c) => c.startsWith('schedule:daily')), (await lnCalls()).join(', '));
      const clear = () => p.evaluate(() => { const m = document.getElementById('notifMsg'); m.textContent = ''; m.className = 'notif-msg'; });
      const msgText = async () => ((await p.textContent('#notifMsg')) || '').trim();
      const row = (time) => p.locator(`#notifList li:has(select[data-time="${time}"])`);

      await p.evaluate(() => { window.__ln.LocalNotifications.failSchedules = 1; });
      await clear();
      await row('07:30').locator('select.notif-theme').selectOption('light');
      await p.waitForFunction((t) => document.getElementById('notifMsg').textContent.trim() === t, RESCHEDULE_FAILED, { timeout: 5000 }).catch(() => {});
      check('in the app: when scheduling again fails, the choice is still saved and the page says the reminders were not set',
        await reminderOf('07:30') === JSON.stringify({ time: '07:30', part: 'ledger', theme: 'light' })
        && await msgText() === RESCHEDULE_FAILED && await p.$eval('#notifMsg', (el) => el.classList.contains('error') && !el.hidden),
        `"${await msgText()}" / ${JSON.stringify(await reminders())}`);
      check('…(the stand-in did reject that schedule)', (await lnCalls()).includes('schedule:rejected'), (await lnCalls()).join(', '));

      await clear();
      await row('07:30').locator('select.notif-part').selectOption('pie');
      await p.waitForFunction(() => document.getElementById('notifMsg').textContent.trim() === 'Saved.', null, { timeout: 5000 }).catch(() => {});
      check('in the app: the next change is still saved and says "Saved."',
        await reminderOf('07:30') === JSON.stringify({ time: '07:30', part: 'pie', theme: 'light' }) && await msgText() === 'Saved.',
        `"${await msgText()}" / ${JSON.stringify(await reminders())}`);
      const lastDaily = (await lnCalls()).filter((c) => c.startsWith('schedule:daily')).pop() || '';
      check('…and the reminders are scheduled again with it', lastDaily.includes('{"openTarget":"overview","part":"pie","theme":"light"}'), lastDaily);
      check('in the app: no page errors (no unhandled rejection)', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }

    // ---- A 320 px phone: the reminders section fits ----
    {
      const ctx = await browser.newContext({ viewport: { width: 320, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      await p.goto(`${base}/home.html`, { waitUntil: 'networkidle' });
      await p.waitForFunction(() => document.querySelectorAll('#notifList select[data-time]').length === 4, null, { timeout: 5000 }).catch(() => {});
      const sels = ['#notifTimeInput', '#notifPartInput', '#notifThemeInput', '#notifAddBtn',
        '#notifList li:nth-child(1) select.notif-part', '#notifList li:nth-child(1) select.notif-theme', '#notifList li:nth-child(1) .notif-del',
        '#notifList li:nth-child(2) select.notif-part', '#notifList li:nth-child(2) select.notif-theme', '#notifList li:nth-child(2) .notif-del'];
      for (const sel of sels) {
        await p.$eval(sel, (el) => el.scrollIntoView({ block: 'center' })).catch(() => {});
        const b = await p.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), vw: document.documentElement.clientWidth }; }).catch(() => null);
        // Hit-test the centre and four inset corners: a finger can reach it and nothing covers it.
        const reach = await p.$eval(sel, (el) => {
          const r = el.getBoundingClientRect();
          const pts = [[(r.left + r.right) / 2, (r.top + r.bottom) / 2], [r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
          return pts.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return !!hit && (hit === el || el.contains(hit)); });
        }).catch(() => false);
        check(`320 px: ${sel} is inside the screen and can be pressed`, !!b && b.left >= 0 && b.right <= b.vw && b.w > 0 && b.h >= 24 && reach, JSON.stringify(b));
      }
      const scroll = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      check('320 px: no sideways scrolling', scroll.sw <= scroll.cw, JSON.stringify(scroll));
      check('320 px: no page errors', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  } catch (e) {
    check('suite ran to the end', false, e.message);
  } finally {
    await browser.close();
    await H.stopApp();
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nall share-settings checks passed');
  process.exit(failures ? 1 : 0);
})();
