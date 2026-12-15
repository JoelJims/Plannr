// The backup reminder already in the notification shade goes once a backup is made
// (npm run test:backup-shade). The owner's decision 3 (2026-11-29).
//
// In a real browser against server.js on a temp database (test/helpers.js). As in
// test-ui/ws2c-share-settings.js, /notifications.js is served with its two imports replaced by
// stand-ins on window.__ln: a native platform, and a LocalNotifications that records its calls. The
// rest of the page is a plain browser, so a file is saved by the browser download (saveFiles in
// public/data-backup.html), the same function the phone's share-sheet path ends in.
// Checks, on the Data Backup page: the JSON backup, the encrypted backup and the Ledger List
// import's automatic safety backup each remove the backup reminder (id 201) from the shade, once the
// file is saved; the CSV exports (not backups) remove nothing; a failed removal does not fail the
// backup. On Home: while a backup is overdue the reminder is shown (not removed); once it is no
// longer overdue, Home removes it. In a plain browser nothing breaks. Nothing is sent anywhere.
// And the owner's decision of 2026-12-06: any successful backup (JSON or encrypted) resets the backup
// reminder. After a JSON backup and after an encrypted one, the next Home load does not post the
// backup reminder (201) again and its banner is gone; after a save that failed, or a CSV export, it
// still does. A JSON backup leaves the last encrypted backup time alone (the storage move needs it).
const H = require('../test/helpers');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

let failures = 0;
const check = (name, ok, detail) => { console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failures++; };
const PASS = 'backup-shade-passphrase';

(async () => {
  const base = (await H.startApp()).base;
  H.db.prepare("DELETE FROM settings WHERE key IN ('last_encrypted_export_at', 'last_backup_at', 'backup_reminder_days')").run();
  // Forgets the last backup of any kind (the encrypted one is never stamped before the encrypted part).
  const forgetBackups = () => H.db.prepare("DELETE FROM settings WHERE key = 'last_backup_at'").run();
  const browser = await chromium.launch();
  try {
    // ---- The app: notifications.js with the recording stand-ins ----
    const ctx = await browser.newContext({ acceptDownloads: true });
    // The stand-in also keeps the notification shade the way the plugin does on Android
    // (@capacitor/local-notifications 8.3.1, as test/notifications.test.js's fakePlugin explains):
    // schedule() first removes the shown notification of every id it schedules and shows one with no
    // `schedule` at once (the backup reminder; LocalNotificationManager.kt 135-143), cancel() leaves a
    // shown one in the shade (380-398), removeDeliveredNotifications() removes it. The shade outlives
    // a page load, as on the phone (sessionStorage here). showBackup() puts the backup reminder (201)
    // in the shade, as Home shows it while a backup is overdue.
    await ctx.addInitScript(() => {
      const shade = new Set(JSON.parse(sessionStorage.getItem('__lnShade') || '[]'));
      const persist = () => sessionStorage.setItem('__lnShade', JSON.stringify([...shade]));
      const calls = [];
      const ln = {
        calls,
        failRemoves: 0,
        shown() { return [...shade].sort((a, b) => a - b); },
        showBackup() { shade.add(201); persist(); },
        async registerActionTypes() { calls.push('registerActionTypes'); },
        async cancel(o) {
          if (!o.notifications.length) { calls.push('cancel:rejected'); throw new Error('Must provide notifications array as notifications option'); }
          calls.push('cancel ' + JSON.stringify(o.notifications.map((n) => n.id)));
        },
        async checkPermissions() { calls.push('checkPermissions'); return { display: 'granted' }; },
        async requestPermissions() { calls.push('requestPermissions'); return { display: 'granted' }; },
        async checkExactNotificationSetting() { return { exact_alarm: 'granted' }; },
        async changeExactNotificationSetting() { return { exact_alarm: 'granted' }; },
        async schedule(o) {
          calls.push('schedule ' + JSON.stringify(o.notifications.map((n) => n.id)));
          for (const n of o.notifications) { shade.delete(n.id); if (!n.schedule) shade.add(n.id); }
          persist();
          return { notifications: o.notifications.map((n) => ({ id: n.id })) };
        },
        async removeDeliveredNotifications(o) {
          const ids = o.notifications.map((n) => n.id);
          if (ln.failRemoves > 0) { ln.failRemoves--; calls.push('removeDelivered:rejected'); throw new Error('stand-in removeDeliveredNotifications() failed'); }
          calls.push('removeDelivered ' + JSON.stringify(ids));
          for (const id of ids) shade.delete(id);
          persist();
        },
        async getDeliveredNotifications() { calls.push('getDeliveredNotifications'); return { notifications: [...shade].map((id) => ({ id })) }; },
        async getAll() { calls.push('getAll'); return { notifications: [] }; },
        addListener() { return Promise.resolve({ remove: async () => {} }); },
      };
      window.__ln = { Capacitor: { isNativePlatform: () => true }, LocalNotifications: ln };
    });
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'notifications.js'), 'utf8')
      .replace(/^import \{ Capacitor \} from '@capacitor\/core';\r?$/m, 'const { Capacitor } = window.__ln;')
      .replace(/^import \{ LocalNotifications \} from '@capacitor\/local-notifications';\r?$/m, 'const { LocalNotifications } = window.__ln;');
    check('notifications.js is served with both imports replaced by the stand-ins', !/^import /m.test(src));
    await ctx.route((url) => url.pathname === '/notifications.js', (route) => route.fulfill({ contentType: 'text/javascript', body: src }));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept()); // the Ledger List import's "Replace the ledger category list?"

    const calls = () => page.evaluate(() => window.__ln.LocalNotifications.calls.slice());
    const reset = () => page.evaluate(() => { window.__ln.LocalNotifications.calls.length = 0; });
    const removals = async () => (await calls()).filter((c) => c.startsWith('removeDelivered'));
    // A message box that has finished: shown with a type (success, error or info).
    const done = (id) => page.waitForFunction((x) => /\bshow\b/.test(document.getElementById(x).className) && !/\binfo\b/.test(document.getElementById(x).className), id, { timeout: 30000 }).catch(() => {});
    const cls = (id) => page.$eval('#' + id, (el) => el.className);
    const status = async () => (await H.get('/api/backup/reminder')).json;
    const backupShown = () => page.evaluate(() => window.__ln.LocalNotifications.shown().includes(201));
    const showBackup = () => page.evaluate(() => window.__ln.LocalNotifications.showBackup());
    // The banner's RENDERED state (as test-ui/static-hosting.js checks it), not only its attribute.
    const bannerVisible = () => page.$eval('#backupBanner', (el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0).catch(() => false);
    // A fresh load of Home: what it did with the backup reminder (it always cancels 201 first, then
    // posts it again while overdue, or removes the shown one), and whether its banner shows.
    const homeLoad = async () => {
      await page.goto(`${base}/home.html`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__ln.LocalNotifications.calls.some((x) => x === 'schedule [201]' || x.startsWith('removeDelivered')), null, { timeout: 10000 }).catch(() => {});
      const got = await calls();
      return { posted: got.includes('schedule [201]'), calls: got.join(', '), banner: await bannerVisible(), status: JSON.stringify(await status()) };
    };
    // Makes the next browser download fail (download() in data-backup.html throws), once.
    const failNextDownload = () => page.evaluate(() => {
      const real = URL.createObjectURL;
      URL.createObjectURL = function () { URL.createObjectURL = real; throw new Error('stand-in: the save failed'); };
    });

    // ---- Home while a backup is overdue: the reminder is shown, nothing removed ----
    await page.goto(`${base}/home.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__ln.LocalNotifications.calls.some((c) => c.startsWith('schedule [201]')), null, { timeout: 10000 }).catch(() => {});
    let c = await calls();
    check('Home, never backed up (overdue): the backup reminder is shown, and not removed', c.includes('schedule [201]') && !c.some((x) => x.startsWith('removeDelivered')) && await backupShown(), c.join(', '));
    check('…and the banner shows', await bannerVisible());

    await page.goto(`${base}/data-backup.html`, { waitUntil: 'networkidle' });
    check('…and it is still in the shade on Data Backup', await backupShown());

    // ---- A JSON backup whose save fails does not count (the decision of 2026-12-06) ----
    await reset();
    await failNextDownload();
    await page.click('#downloadJsonBtn');
    await done('jsonMsg');
    let st = await status();
    check('a JSON backup whose save fails says so, records nothing and removes nothing',
      /\berror\b/.test(await cls('jsonMsg')) && st.overdue === true && st.lastBackupAt === null && (await removals()).length === 0 && await backupShown(),
      `${await cls('jsonMsg')} / ${JSON.stringify(st)} / ${(await calls()).join(', ')}`);
    let home = await homeLoad();
    check('…so the next Home load posts the backup reminder (201) again, and the banner shows', home.posted && home.banner, `${home.calls} / banner ${home.banner} / ${home.status}`);
    await page.goto(`${base}/data-backup.html`, { waitUntil: 'networkidle' });

    // ---- The JSON backup ----
    await reset();
    let [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }).catch(() => null), page.click('#downloadJsonBtn')]);
    await done('jsonMsg');
    check('the JSON backup is saved', !!dl && /^plannr-backup-.*\.json$/.test(dl.suggestedFilename()) && /\bsuccess\b/.test(await cls('jsonMsg')), dl ? dl.suggestedFilename() : 'no download');
    check('…and the backup reminder (201) is removed from the shade', JSON.stringify(await removals()) === '["removeDelivered [201]"]' && !await backupShown(), (await calls()).join(', '));
    check('…without asking for permission', !(await calls()).some((x) => /Permissions/.test(x)), (await calls()).join(', '));
    st = await status();
    check('…and it is recorded (the decision of 2026-12-06): no longer overdue, and the last encrypted backup time is unchanged (none)',
      st.overdue === false && st.daysSince === 0 && !!st.lastBackupAt && st.lastExportAt === null, JSON.stringify(st));
    await showBackup(); // as if Home had still shown it: the next Home load must take it away
    home = await homeLoad();
    check('Home after a JSON backup: the backup reminder (201) is not posted again, the shown one is removed, and the banner is gone',
      !home.posted && home.calls.includes('removeDelivered [201]') && !await backupShown() && !home.banner, `${home.calls} / banner ${home.banner} / ${home.status}`);
    await page.goto(`${base}/data-backup.html`, { waitUntil: 'networkidle' });

    // ---- The CSV exports are not backups: nothing is removed, nothing recorded ----
    forgetBackups(); // overdue again, so a CSV export that counted would show
    await showBackup();
    await reset();
    await page.click('#downloadCsvBtn');
    await done('csvMsg');
    check('the CSV export (for Excel) removes nothing', /\bsuccess\b/.test(await cls('csvMsg')) && (await removals()).length === 0 && await backupShown(), `${await cls('csvMsg')} / ${(await calls()).join(', ')}`);
    await reset();
    [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }).catch(() => null), page.click('#downloadLedgerCsvBtn')]);
    await done('ledgerCsvMsg');
    check('the Ledger List CSV export removes nothing', !!dl && (await removals()).length === 0 && await backupShown(), (await calls()).join(', '));
    st = await status();
    check('…and neither CSV export counts as a backup (still overdue)', st.overdue === true && st.lastBackupAt === null, JSON.stringify(st));

    // ---- A removal that fails does not fail the backup ----
    await page.evaluate(() => { window.__ln.LocalNotifications.failRemoves = 1; });
    await reset();
    [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }).catch(() => null), page.click('#downloadJsonBtn')]);
    await done('jsonMsg');
    check('a removal that fails: the JSON backup is still saved and says so', !!dl && (await calls()).includes('removeDelivered:rejected') && /\bsuccess\b/.test(await cls('jsonMsg')),
      `${await cls('jsonMsg')} / ${(await calls()).join(', ')}`);

    // ---- The encrypted backup (it records the backup) ----
    // The JSON backup just above counts now (the decision of 2026-12-06), so its record is forgotten
    // first: overdue again, as before any backup.
    forgetBackups();
    check('before the encrypted backup, a backup is overdue', (await status()).overdue === true, JSON.stringify(await status()));
    check('…and the backup reminder is still in the shade (the removal above failed)', await backupShown());
    await page.fill('#encExportPass', PASS);
    await page.fill('#encExportPass2', PASS);
    await reset();
    await failNextDownload();
    await page.click('#encExportBtn');
    await done('encExportMsg');
    st = await status();
    check('an encrypted backup whose save fails says so and records nothing', /\berror\b/.test(await cls('encExportMsg')) && st.overdue === true && st.lastExportAt === null && st.lastBackupAt === null && (await removals()).length === 0,
      `${await cls('encExportMsg')} / ${JSON.stringify(st)}`);
    await reset();
    [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }).catch(() => null), page.click('#encExportBtn')]);
    await done('encExportMsg');
    check('the encrypted backup is saved and recorded (no longer overdue)', !!dl && /\.db\.enc$/.test(dl.suggestedFilename()) && /\bsuccess\b/.test(await cls('encExportMsg')) && (await status()).overdue === false,
      `${dl ? dl.suggestedFilename() : 'no download'} / ${JSON.stringify(await status())}`);
    check('…and the backup reminder (201) is removed from the shade', JSON.stringify(await removals()) === '["removeDelivered [201]"]' && !await backupShown(), (await calls()).join(', '));
    st = await status();
    check('…and it stamps the last encrypted backup time too (the storage move needs it)', !!st.lastExportAt && st.lastBackupAt === st.lastExportAt && st.daysSince === 0, JSON.stringify(st));
    await showBackup();
    home = await homeLoad();
    check('Home after an encrypted backup: the backup reminder (201) is not posted again, the shown one is removed, and the banner is gone',
      !home.posted && home.calls.includes('removeDelivered [201]') && !await backupShown() && !home.banner, `${home.calls} / banner ${home.banner} / ${home.status}`);
    await page.goto(`${base}/data-backup.html`, { waitUntil: 'networkidle' });

    // ---- The Ledger List import's automatic safety backup (encrypted, recorded) ----
    // Stopped at "Confirm you have the safety backup" (Cancel): the safety backup is saved by then,
    // and nothing is imported.
    await showBackup();
    await reset();
    await page.setInputFiles('#ledgerCsvFile', { name: 'ledger-list.csv', mimeType: 'text/csv', buffer: Buffer.from('code,name\n') });
    await page.fill('#ledgerCsvBackupPass', PASS);
    await page.fill('#ledgerCsvBackupPass2', PASS);
    [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }).catch(() => null), page.click('#importLedgerCsvBtn')]);
    await page.waitForSelector('.pl-confirm-backdrop:not([hidden]) [data-plc="cancel"]', { timeout: 30000 }).catch(() => {});
    c = await calls();
    check('the Ledger List import\'s safety backup is saved, and the backup reminder (201) is removed', !!dl && /\.db\.enc$/.test(dl.suggestedFilename()) && JSON.stringify(c.filter((x) => x.startsWith('removeDelivered'))) === '["removeDelivered [201]"]' && !await backupShown(),
      `${dl ? dl.suggestedFilename() : 'no download'} / ${c.join(', ')}`);
    await page.click('.pl-confirm-backdrop:not([hidden]) [data-plc="cancel"]').catch(() => {});
    await page.waitForFunction(() => /Import cancelled/.test(document.getElementById('ledgerCsvMsg').textContent), null, { timeout: 10000 }).catch(() => {});
    check('…(the import itself was cancelled at the confirmation)', /Import cancelled/.test(await page.textContent('#ledgerCsvMsg')), await page.textContent('#ledgerCsvMsg'));

    // ---- Home once a backup is no longer overdue: the shown reminder is removed ----
    await showBackup();
    await reset();
    await page.goto(`${base}/home.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__ln.LocalNotifications.calls.some((x) => x.startsWith('removeDelivered')), null, { timeout: 10000 }).catch(() => {});
    c = await calls();
    check('Home, backed up (not overdue): the backup reminder is cancelled and removed from the shade, not shown again',
      c.includes('cancel [201]') && c.includes('removeDelivered [201]') && !c.includes('schedule [201]') && c.indexOf('cancel [201]') < c.indexOf('removeDelivered [201]') && !await backupShown(), c.join(', '));
    check('…without asking for permission', !c.includes('requestPermissions'), c.join(', '));
    check('…and the banner is gone', !await bannerVisible());
    check('the app: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();

    // ---- A plain browser: the same backups work, with no plugin at all ----
    {
      const plain = await browser.newContext({ acceptDownloads: true });
      const p = await plain.newPage();
      const errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      await p.goto(`${base}/data-backup.html`, { waitUntil: 'networkidle' });
      const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }).catch(() => null), p.click('#downloadJsonBtn')]);
      await p.waitForFunction(() => /\bsuccess\b/.test(document.getElementById('jsonMsg').className), null, { timeout: 30000 }).catch(() => {});
      check('plain browser: the JSON backup is saved and says so', !!d && /\bsuccess\b/.test(await p.$eval('#jsonMsg', (el) => el.className)));
      check('plain browser: no page errors', errs.length === 0, errs.join(' | '));
      await plain.close();
    }
  } catch (e) {
    check('suite ran to the end', false, e.message);
  } finally {
    await browser.close();
    await H.stopApp();
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nall backup-shade checks passed');
  process.exit(failures ? 1 : 0);
})();
