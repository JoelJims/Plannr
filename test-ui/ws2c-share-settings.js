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
// next change from being saved (public/home.html, the notifSaving queue). And the owner's decision 3
// (2026-11-29): a change, a removal or an added time removes exactly the reminders' notifications
// already in the shade that no longer fit (removeDeliveredNotifications), keeps the others, and a
// failed removal changes nothing else; opening Home again schedules every reminder again. And the
// owner's decision of 2026-12-06: each reminder keeps its notification id, so a removal takes only
// that reminder's notification, an added time takes none, and the ids stay the same across Home loads.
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
    // page must say the reminders could not be updated (the owner's wording, decision 4 of 2026-11-29),
    // and the NEXT change must still be saved and reported: Home runs the changes one after another,
    // and one failure must not leave that queue stuck until a reload. Home still talks to server.js;
    // only /notifications.js is served with its two imports replaced by stand-ins on window.__ln (as
    // test/notifications.test.js does): a native platform, and a LocalNotifications that records its
    // calls and, when told, rejects the next schedule() of the daily report reminders (ids 101-105).
    // It also keeps the notification shade and the stored reminders the way the plugin does on
    // Android (@capacitor/local-notifications 8.3.1, as test/notifications.test.js's fakePlugin
    // explains): schedule() first removes the shown notification of every id it schedules
    // (LocalNotificationManager.kt 135-143), cancel() leaves a shown one in the shade (380-398), and
    // removeDeliveredNotifications() removes it. Both outlive a page load, as on the phone
    // (sessionStorage here). fireAll() shows every daily reminder still to come (its alarm went off).
    // getPending() answers every stored record, a cancelled one too (LocalNotificationsPlugin.kt
    // 210-214): notifications.js reads each reminder's id there. upcoming() lists the daily reminders
    // still to come as "id time part theme".
    {
      const RESCHEDULE_FAILED = "Couldn't update your reminders. Please close Plannr completely and open it again.";
      const ctx = await browser.newContext();
      await ctx.addInitScript(() => {
        const kept = JSON.parse(sessionStorage.getItem('__lnState') || '{"shade":[],"store":[]}');
        const shade = new Set(kept.shade);
        const store = new Map(kept.store);
        const persist = () => sessionStorage.setItem('__lnState', JSON.stringify({ shade: [...shade], store: [...store] }));
        const calls = [];
        const ln = {
          calls,
          failSchedules: 0,
          // Decision 3: every removeDeliveredNotifications call's ids, in order; failRemoves rejects the next ones.
          removed: [],
          failRemoves: 0,
          fireAll() { for (const [id, s] of store) if (id >= 101 && id <= 105 && !s.cancelled) shade.add(id); persist(); },
          shown() { return [...shade].sort((a, b) => a - b); },
          upcoming() {
            const hhmm = (on) => `${String(on.hour).padStart(2, '0')}:${String(on.minute).padStart(2, '0')}`;
            return [...store].filter(([id, s]) => id >= 101 && id <= 105 && !s.cancelled).sort(([a], [b]) => a - b)
              .map(([id, s]) => `${id} ${hhmm(s.n.schedule.on)} ${s.n.extra.part} ${s.n.extra.theme}`);
          },
          async removeDeliveredNotifications(o) {
            const ids = o.notifications.map((n) => n.id);
            if (ln.failRemoves > 0) { ln.failRemoves--; calls.push('removeDelivered:rejected'); throw new Error('stand-in removeDeliveredNotifications() failed'); }
            ln.removed.push(ids);
            calls.push('removeDelivered ' + JSON.stringify(ids));
            for (const id of ids) { shade.delete(id); if (store.has(id) && store.get(id).cancelled) store.delete(id); }
            persist();
          },
          async registerActionTypes() { calls.push('registerActionTypes'); },
          async cancel(o) {
            const ids = o.notifications.map((n) => n.id);
            if (!ids.length) { calls.push('cancel:rejected'); throw new Error('Must provide notifications array as notifications option'); }
            calls.push('cancel ' + JSON.stringify(ids));
            for (const id of ids) { if (shade.has(id) && store.has(id)) store.get(id).cancelled = true; else store.delete(id); }
            persist();
          },
          async checkPermissions() { calls.push('checkPermissions'); return { display: 'granted' }; },
          async requestPermissions() { calls.push('requestPermissions'); return { display: 'granted' }; },
          async checkExactNotificationSetting() { return { exact_alarm: 'granted' }; },
          async changeExactNotificationSetting() { return { exact_alarm: 'granted' }; },
          async schedule(o) {
            const daily = o.notifications.filter((n) => n.id >= 101 && n.id <= 105);
            if (daily.length && ln.failSchedules > 0) { ln.failSchedules--; calls.push('schedule:rejected'); throw new Error('stand-in schedule() failed'); }
            calls.push(daily.length ? 'schedule:daily ' + JSON.stringify(daily.map((n) => n.extra)) : 'schedule:other');
            for (const n of o.notifications) {
              shade.delete(n.id);
              if (n.schedule) store.set(n.id, { n, cancelled: false }); else { store.delete(n.id); shade.add(n.id); }
            }
            persist();
            return { notifications: o.notifications.map((n) => ({ id: n.id })) };
          },
          async getDeliveredNotifications() { calls.push('getDeliveredNotifications'); return { notifications: [...shade].map((id) => ({ id })) }; },
          async getAll(o) {
            calls.push('getAll');
            const list = [...store.values()].filter((s) => !(o && o.state === 'SCHEDULED' && s.cancelled));
            return { notifications: list.map(({ n }) => ({ id: n.id, title: n.title, body: n.body, schedule: { on: n.schedule.on }, extra: n.extra, isExactNotification: n.isExactNotification !== false })) };
          },
          async getPending() {
            calls.push('getPending');
            return { notifications: [...store.values()].map(({ n }) => ({ id: n.id, title: n.title, body: n.body, schedule: { on: n.schedule.on }, extra: n.extra, isExactNotification: n.isExactNotification !== false })) };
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

      const removedNow = () => p.evaluate(() => window.__ln.LocalNotifications.removed.slice());
      const resetRemoved = () => p.evaluate(() => { window.__ln.LocalNotifications.removed.length = 0; });
      // The daily report reminders in the shade, and putting every one still to come there.
      const dailyShown = async () => JSON.stringify((await p.evaluate(() => window.__ln.LocalNotifications.shown())).filter((id) => id >= 101 && id <= 105));
      const fireAll = () => p.evaluate(() => window.__ln.LocalNotifications.fireAll());
      // Waits until the stand-in has had no new call for 300 ms (Home has finished scheduling).
      const settle = async () => {
        let n = -1;
        for (let i = 0; i < 40; i++) {
          const now = await p.evaluate(() => window.__ln.LocalNotifications.calls.length);
          if (now === n) return;
          n = now;
          await p.waitForTimeout(300);
        }
      };

      await p.evaluate(() => { window.__ln.LocalNotifications.failSchedules = 1; });
      await resetRemoved();
      await fireAll();
      await clear();
      await row('07:30').locator('select.notif-theme').selectOption('light');
      await p.waitForFunction((t) => document.getElementById('notifMsg').textContent.trim() === t, RESCHEDULE_FAILED, { timeout: 5000 }).catch(() => {});
      check('in the app: when scheduling again fails, the choice is still saved and the page says the reminders were not set',
        await reminderOf('07:30') === JSON.stringify({ time: '07:30', part: 'ledger', theme: 'light' })
        && await msgText() === RESCHEDULE_FAILED && await p.$eval('#notifMsg', (el) => el.classList.contains('error') && !el.hidden),
        `"${await msgText()}" / ${JSON.stringify(await reminders())}`);
      check('…(the stand-in did reject that schedule)', (await lnCalls()).includes('schedule:rejected'), (await lnCalls()).join(', '));
      // Decision 3: the 7:30 reminder (slot 101) changed, so its notification already in the shade is
      // removed, also when scheduling again fails afterwards; the 6:00 PM one (102) is unchanged and kept.
      await p.waitForFunction(() => window.__ln.LocalNotifications.removed.length > 0, null, { timeout: 5000 }).catch(() => {});
      check('in the app (decision 3): a reminder\'s Theme changed: its shown notification (101) is removed, the other one (102) stays in the shade',
        JSON.stringify(await removedNow()) === '[[101]]' && await dailyShown() === '[102]', `${JSON.stringify(await removedNow())} / shade ${await dailyShown()}`);

      await resetRemoved();
      await clear();
      await row('07:30').locator('select.notif-part').selectOption('pie');
      await p.waitForFunction(() => document.getElementById('notifMsg').textContent.trim() === 'Saved.', null, { timeout: 5000 }).catch(() => {});
      await settle();
      check('in the app: the next change is still saved and says "Saved."',
        await reminderOf('07:30') === JSON.stringify({ time: '07:30', part: 'pie', theme: 'light' }) && await msgText() === 'Saved.',
        `"${await msgText()}" / ${JSON.stringify(await reminders())}`);
      const lastDaily = (await lnCalls()).filter((c) => c.startsWith('schedule:daily')).pop() || '';
      check('…and the reminders are scheduled again with it', lastDaily.includes('{"openTarget":"overview","part":"pie","theme":"light"}'), lastDaily);
      check('…and its shown notification (101) is removed', JSON.stringify(await removedNow()) === '[[101]]', JSON.stringify(await removedNow()));
      check('…and the unchanged 6:00 PM one (102) is still in the shade (it is not scheduled again: that would remove it)',
        await dailyShown() === '[102]' && !lastDaily.includes('"part":"full","theme":"dark"'), `shade ${await dailyShown()} / ${lastDaily}`);

      // ---- Decision 3 (the owner, 2026-11-29): which shown reminders a change removes from the shade ----
      // One action, with every daily reminder still to come showing first, then its result once Home
      // has scheduled the reminders again (a removal comes before that): the ids removed, the message
      // and which daily reminders are still in the shade (scheduling one again would remove it, as on
      // Android).
      const act = async (fn) => {
        await fireAll();
        await p.evaluate(() => { const ln = window.__ln.LocalNotifications; ln.removed.length = 0; ln.mark = ln.calls.length; });
        await clear();
        await fn();
        await p.waitForFunction(() => document.getElementById('notifMsg').textContent.trim() !== '', null, { timeout: 5000 }).catch(() => {});
        await p.waitForFunction(() => { const ln = window.__ln.LocalNotifications; return ln.calls.slice(ln.mark).some((c) => c.startsWith('cancel ')); }, null, { timeout: 5000 }).catch(() => {});
        await settle();
        return { removed: JSON.stringify(await removedNow()), msg: await msgText(), shown: await dailyShown(), calls: await p.evaluate(() => { const ln = window.__ln.LocalNotifications; return ln.calls.slice(ln.mark); }) };
      };
      const listNow = async () => JSON.stringify((await reminders()).map((x) => x.time));

      let r = await act(() => row('18:00').locator('select.notif-theme').selectOption('light'));
      check('in the app (decision 3): the 6:00 PM reminder\'s Theme changed: only 102 is removed; 101 (unchanged) stays in the shade',
        r.removed === '[[102]]' && r.shown === '[101]' && r.msg === 'Saved.' && await reminderOf('18:00') === JSON.stringify({ time: '18:00', part: 'full', theme: 'light' }), `${r.removed} / shade ${r.shown} / "${r.msg}"`);
      check('…and nothing asked for permission', !r.calls.includes('requestPermissions'), r.calls.join(', '));

      await p.evaluate(() => { window.__ln.LocalNotifications.failRemoves = 1; });
      r = await act(() => row('18:00').locator('select.notif-part').selectOption('table'));
      check('in the app (decision 3): a removal that fails is harmless: the change is saved, says "Saved." and is scheduled',
        r.calls.includes('removeDelivered:rejected') && r.msg === 'Saved.' && r.calls.some((c) => c.startsWith('schedule:daily'))
        && await reminderOf('18:00') === JSON.stringify({ time: '18:00', part: 'table', theme: 'light' }), `${r.calls.join(', ')} / "${r.msg}"`);
      check('…102\'s old notification still goes (scheduling it again removes it); 101 stays', r.shown === '[101]', `shade ${r.shown}`);

      // Rewritten on 2026-12-06 (the owner's decision: deleting a reminder clears only THAT reminder's
      // notification). Before, the 6:00 PM reminder moved to 101, so 102 was removed too.
      const upcoming = () => p.evaluate(() => JSON.stringify(window.__ln.LocalNotifications.upcoming()));
      r = await act(() => p.click('#notifList .notif-del[data-time="07:30"]'));
      check('in the app (decision of 2026-12-06): the first reminder deleted: only its notification (101) is removed; the 6:00 PM one keeps 102 and stays in the shade',
        r.removed === '[[101]]' && r.shown === '[102]' && r.msg === 'Removed.' && await listNow() === '["18:00"]'
        && await upcoming() === '["102 18:00 table light"]', `${r.removed} / shade ${r.shown} / "${r.msg}" / ${await listNow()} / ${await upcoming()}`);
      check('…and nothing asked for permission', !r.calls.includes('requestPermissions'), r.calls.join(', '));

      // Rewritten on 2026-12-06: before, the 6:00 PM reminder moved to 102, so 101 was removed.
      r = await act(async () => { await p.fill('#notifTimeInput', '07:30'); await p.click('#notifAddBtn'); });
      check('in the app (decision of 2026-12-06): an earlier time added: nothing is removed; it takes the free id 101 and the 6:00 PM one stays on 102, in the shade',
        r.removed === '[]' && !r.calls.some((c) => c.startsWith('removeDelivered')) && r.shown === '[102]' && await listNow() === '["07:30","18:00"]'
        && await upcoming() === '["101 07:30 full light","102 18:00 table light"]', `${r.removed} / shade ${r.shown} / "${r.msg}" / ${await listNow()} / ${await upcoming()}`);

      r = await act(() => p.click('#notifList .notif-del[data-time="18:00"]'));
      check('in the app (decision 3): the last reminder deleted: only 102 is removed; 101 (unchanged) stays in the shade',
        r.removed === '[[102]]' && r.shown === '[101]' && r.msg === 'Removed.' && await listNow() === '["07:30"]', `${r.removed} / shade ${r.shown} / "${r.msg}" / ${await listNow()}`);

      r = await act(async () => { await p.fill('#notifTimeInput', '18:00'); await p.click('#notifAddBtn'); });
      check('in the app (decision 3): a later time added at the end: nothing is removed; 101 stays in the shade',
        r.removed === '[]' && r.shown === '[101]' && !r.calls.some((c) => c.startsWith('removeDelivered')) && await listNow() === '["07:30","18:00"]', `${r.removed} / shade ${r.shown} / ${r.calls.join(', ')} / ${await listNow()}`);

      // Opening Home again (a reload, or coming from another page) with both reminders showing: Home
      // cancels every id and schedules every reminder again (notifications.js onAppStart), without
      // reading the shade (getDeliveredNotifications) or what is still to come (getAll). It reads the
      // stored records (getPending) first, only for each reminder's id (the decision of 2026-12-06).
      // As on Android, scheduling one again takes its notification out of the shade, so each next
      // reminder is a new post that alerts, on the alarm schedule() sets. The stand-in starts afresh
      // with the page (its calls), the shade and records carry over (sessionStorage).
      await fireAll();
      const shownBefore = await dailyShown();
      await p.reload({ waitUntil: 'networkidle' });
      const ran = await p.waitForFunction(() => window.__ln.LocalNotifications.calls.some((c) => c.startsWith('schedule:daily')), null, { timeout: 5000 })
        .then(() => true, () => false);
      await settle();
      const reload = await lnCalls();
      const want = 'schedule:daily ' + JSON.stringify((await reminders()).map((x) => ({ openTarget: 'overview', part: x.part, theme: x.theme })));
      // The check's wording and its getPending part rewritten on 2026-12-06 (a Home load now reads the
      // stored records for the ids); every earlier part of it is unchanged.
      check('in the app: opening Home again cancels every id and schedules both reminders again on their ids, without reading the shade or what is still to come',
        ran && shownBefore === '[101,102]' && reload.includes('cancel [101,102,103,104,105]')
        && JSON.stringify(reload.filter((c) => c.startsWith('schedule:daily'))) === JSON.stringify([want])
        && reload.indexOf('cancel [101,102,103,104,105]') < reload.indexOf(want)
        && !reload.includes('getDeliveredNotifications') && !reload.includes('getAll')
        && reload.includes('getPending') && reload.indexOf('getPending') < reload.indexOf('cancel [101,102,103,104,105]')
        && await upcoming() === '["101 07:30 full light","102 18:00 full light"]',
        `shade before ${shownBefore} / ${reload.join(', ')} / want ${want} / ${await upcoming()}`);
      check('…so both reminders\' notifications leave the shade (each next one alerts)', await dailyShown() === '[]', `shade ${await dailyShown()}`);

      // The decision of 2026-12-06: the ids stay the same across Home loads. The 7:30 one (101) is
      // deleted: the 6:00 PM one keeps 102. Opening Home again schedules it on 102 again, so a later
      // change still finds it. Then 7:30 is added back (it takes the free id 101), for the 320 px part.
      r = await act(() => p.click('#notifList .notif-del[data-time="07:30"]'));
      check('in the app (decision of 2026-12-06): the first one deleted again: only 101 is removed; 102 stays in the shade',
        r.removed === '[[101]]' && r.shown === '[102]' && await upcoming() === '["102 18:00 full light"]', `${r.removed} / shade ${r.shown} / ${await upcoming()}`);
      await p.reload({ waitUntil: 'networkidle' });
      await p.waitForFunction(() => window.__ln.LocalNotifications.calls.some((c) => c.startsWith('schedule:daily')), null, { timeout: 5000 }).catch(() => {});
      await settle();
      check('in the app (decision of 2026-12-06): opening Home again keeps the 6:00 PM reminder on 102 (scheduled again, out of the shade)',
        await upcoming() === '["102 18:00 full light"]' && await dailyShown() === '[]', `${await upcoming()} / shade ${await dailyShown()} / ${(await lnCalls()).join(', ')}`);
      r = await act(() => row('18:00').locator('select.notif-theme').selectOption('dark'));
      check('…and a later change still finds it there: its Theme changed, 102 is removed and scheduled again on 102',
        r.removed === '[[102]]' && r.msg === 'Saved.' && await upcoming() === '["102 18:00 full dark"]', `${r.removed} / "${r.msg}" / ${await upcoming()}`);
      r = await act(async () => { await p.fill('#notifTimeInput', '07:30'); await p.click('#notifAddBtn'); });
      check('…and 7:30 added back takes the free id 101; nothing is removed',
        r.removed === '[]' && await listNow() === '["07:30","18:00"]' && await upcoming() === '["101 07:30 full light","102 18:00 full dark"]', `${r.removed} / ${await listNow()} / ${await upcoming()}`);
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
