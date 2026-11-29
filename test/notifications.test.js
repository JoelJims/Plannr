// Phase 2, Step 9 follow-up — public/notifications.js never sends the user to Android's "Alarms &
// reminders" settings screen. @capacitor/local-notifications 8.3+ opens that screen from schedule()
// whenever a notification leaves isExactNotification at its default (true) and exact alarms are not
// allowed (the default on Android 14+); on the emulator it opened on every app start.
// Also the daily report reminders' "Send PDF" button (docs/share-and-reminder-pdf-plan.md, sections 2
// and 4): the action type, which reminders carry it, and where a tap goes, including a cold start
// where the plugin hands over the tap it kept as soon as the listener is added.
// And the owner's decision 3 (2026-11-29): a notification already in the shade that no longer fits
// is removed (removeDeliveredNotifications), exactly the stale ones and nothing else.
// The module is loaded with fake Capacitor objects in place of its two imports. The fake
// LocalNotifications records every call in order.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'public', 'notifications.js'), 'utf8');

// `retained`: an action event the plugin kept from the tap that started the app. The real plugin
// hands it to the first listener added for that event, from inside addListener (Capacitor's
// Plugin.addEventListener -> sendRetainedArgumentsForEvent), before addListener returns.
function fakePlugin({ display = 'granted', exact = 'denied', retained = null } = {}) {
  const calls = [];
  const listeners = [];
  return {
    calls,
    listeners,
    registerActionTypes: async (o) => { calls.push(['registerActionTypes', o]); },
    schedule: async (o) => { calls.push(['schedule', o]); return { notifications: [] }; },
    cancel: async (o) => { calls.push(['cancel', o]); },
    checkPermissions: async () => { calls.push(['checkPermissions']); return { display }; },
    requestPermissions: async () => { calls.push(['requestPermissions']); return { display }; },
    checkExactNotificationSetting: async () => { calls.push(['checkExactNotificationSetting']); return { exact_alarm: exact }; },
    changeExactNotificationSetting: async () => { calls.push(['changeExactNotificationSetting']); return { exact_alarm: exact }; },
    removeDeliveredNotifications: async (o) => { calls.push(['removeDeliveredNotifications', o]); },
    addListener: (event, cb) => {
      listeners.push({ event, cb });
      if (retained) { const ev = retained; retained = null; cb(ev); }
      return Promise.resolve({ remove: async () => {} });
    },
  };
}

let loads = 0;
async function load(plugin, native = true) {
  const key = `__plannrNotificationsTest${++loads}`;
  globalThis[key] = { Capacitor: { isNativePlatform: () => native }, LocalNotifications: plugin };
  const src = SRC
    .replace(/^import \{ Capacitor \} from '@capacitor\/core';\r?$/m, `const { Capacitor } = globalThis.${key};`)
    .replace(/^import \{ LocalNotifications \} from '@capacitor\/local-notifications';\r?$/m, `const { LocalNotifications } = globalThis.${key};`);
  assert.ok(!/^import /m.test(src), 'both imports were replaced');
  return import('data:text/javascript,' + encodeURIComponent(src));
}

const scheduled = (plugin) => plugin.calls.filter(([c]) => c === 'schedule').flatMap(([, o]) => o.notifications);
const never = (plugin, ...names) => { for (const n of names) assert.ok(!plugin.calls.some(([c]) => c === n), `${n} must not be called`); };

test('app start, exact alarms not allowed: reminders are inexact and nothing prompts', async () => {
  const plugin = fakePlugin({ exact: 'denied' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.onAppStart(['09:00', '18:30']), { scheduled: true, exact: false }); // Home shows its button
  const n = scheduled(plugin);
  assert.strictEqual(n.length, 2);
  for (const x of n) assert.strictEqual(x.isExactNotification, false);
  never(plugin, 'changeExactNotificationSetting', 'requestPermissions');
});

test('app start with no times, or notifications off: nothing scheduled, nothing asked', async () => {
  const none = fakePlugin();
  assert.deepStrictEqual(await (await load(none)).onAppStart([]), { scheduled: false, reason: 'no-times' });
  const off = fakePlugin({ display: 'denied' });
  assert.deepStrictEqual(await (await load(off)).onAppStart(['09:00']), { scheduled: false, reason: 'permission-denied' });
  for (const p of [none, off]) { assert.deepStrictEqual(scheduled(p), []); never(p, 'requestPermissions', 'changeExactNotificationSetting'); }
});

test('app start, exact alarms already allowed: reminders use them', async () => {
  const plugin = fakePlugin({ exact: 'granted' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.onAppStart(['07:15']), { scheduled: true, exact: true });
  assert.deepStrictEqual(scheduled(plugin).map((x) => x.isExactNotification), [true]);
  never(plugin, 'changeExactNotificationSetting', 'requestPermissions');
});

test('the backup-overdue reminder sets isExactNotification false and never prompts', async () => {
  const plugin = fakePlugin({ exact: 'denied' });
  const m = await load(plugin);
  await m.checkBackupReminder('never');
  await m.checkBackupReminder(12);
  const n = scheduled(plugin);
  assert.strictEqual(n.length, 2);
  for (const x of n) assert.strictEqual(x.isExactNotification, false);
  assert.match(n[1].body, /12 days ago/);
  never(plugin, 'changeExactNotificationSetting', 'requestPermissions');
});

test('setting a reminder time may ask for notification permission, never opens the exact-alarm screen', async () => {
  const plugin = fakePlugin({ display: 'granted', exact: 'denied' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.onTimesChanged(['20:00']), { scheduled: true, exact: false });
  assert.deepStrictEqual(scheduled(plugin).map((x) => x.isExactNotification), [false]);
  never(plugin, 'changeExactNotificationSetting');
  const granted = fakePlugin({ display: 'granted', exact: 'granted' });
  assert.deepStrictEqual(await (await load(granted)).onTimesChanged(['20:00']), { scheduled: true, exact: true });
});

test('the exact-alarm screen opens only through openExactAlarmSetting (the Home button)', async () => {
  const plugin = fakePlugin({ exact: 'denied' });
  const m = await load(plugin);
  assert.strictEqual(await m.openExactAlarmSetting(), false);
  assert.deepStrictEqual(plugin.calls.map(([c]) => c), ['changeExactNotificationSetting', 'checkExactNotificationSetting']);
  const off = fakePlugin();
  assert.strictEqual(await (await load(off, false)).openExactAlarmSetting(), false);
  assert.deepStrictEqual(off.calls, []);
});

test('if the exact-alarm check fails, reminders fall back to inexact', async () => {
  const plugin = fakePlugin();
  plugin.checkExactNotificationSetting = async () => { throw new Error('not implemented'); };
  const m = await load(plugin);
  await m.onAppStart(['10:00']);
  assert.deepStrictEqual(scheduled(plugin).map((x) => x.isExactNotification), [false]);
});

test('outside the Android app nothing is scheduled', async () => {
  const plugin = fakePlugin();
  const m = await load(plugin, false);
  await m.onAppStart(['09:00']);
  await m.checkBackupReminder('never');
  assert.deepStrictEqual(await m.onTimesChanged(['09:00']), { scheduled: false, reason: 'not-native' });
  assert.deepStrictEqual(plugin.calls, []);
});

test('every schedule() call in notifications.js is covered above (two of them); one place opens the setting', () => {
  assert.strictEqual((SRC.match(/LocalNotifications\.schedule\(/g) || []).length, 2, 'a new schedule() call needs isExactNotification and a test here');
  assert.strictEqual((SRC.match(/LocalNotifications\.changeExactNotificationSetting\(/g) || []).length, 1, 'only openExactAlarmSetting may open it');
});

test('Home offers the setting with a button and opens it only on a tap', () => {
  const home = fs.readFileSync(path.join(__dirname, '..', 'public', 'home.html'), 'utf8');
  assert.match(home, /<button type="button" id="notifExactBtn"[^>]*hidden>Allow on-time reminders<\/button>/);
  const calls = home.match(/notif\.openExactAlarmSetting\(/g) || [];
  assert.strictEqual(calls.length, 1);
  assert.match(home, /notifExactBtn\.addEventListener\('click', async \(\) => \{\s*await notif\.openExactAlarmSetting\(\);/);
  // At start, times saved earlier also get the note and the button (but nothing opens by itself).
  assert.match(home, /return notif\.onAppStart\(notifReminders\);[^\n]*\n\s*\}\)\.then\(\(result\) => offerExact\(result, /);
});

// ---- The daily report reminders' "Send PDF" button ----------------------------------------------

const ACTION_TYPES = { types: [{ id: 'daily-report', actions: [{ id: 'send-pdf', title: 'Send PDF' }] }] };
const named = (plugin, name) => plugin.calls.filter(([c]) => c === name);
const order = (plugin) => plugin.calls.map(([c]) => c).filter((c) => c === 'registerActionTypes' || c === 'schedule');

test('the "daily report" action type has ONE action: id send-pdf, title "Send PDF"', async () => {
  const plugin = fakePlugin();
  await (await load(plugin)).onAppStart(['09:00']);
  const reg = named(plugin, 'registerActionTypes');
  assert.strictEqual(reg.length, 1);
  assert.deepStrictEqual(reg[0][1], ACTION_TYPES);
});

test('the action type is registered again on every start, before anything is scheduled', async () => {
  const plugin = fakePlugin();
  const m = await load(plugin);
  await m.onAppStart(['09:00', '18:00']);
  await m.onAppStart(['09:00', '18:00']);
  assert.deepStrictEqual(order(plugin), ['registerActionTypes', 'schedule', 'registerActionTypes', 'schedule'], 'each start registers first, then schedules');
  // Also on a start that schedules nothing (no times, or notifications off), and before a schedule after a change.
  const none = fakePlugin();
  await (await load(none)).onAppStart([]);
  const off = fakePlugin({ display: 'denied' });
  await (await load(off)).onAppStart(['09:00']);
  for (const p of [none, off]) assert.deepStrictEqual(named(p, 'registerActionTypes').map(([, o]) => o), [ACTION_TYPES]);
  const changed = fakePlugin();
  await (await load(changed)).onTimesChanged([{ time: '07:00', part: 'pie', theme: 'dark' }]);
  assert.deepStrictEqual(order(changed), ['registerActionTypes', 'schedule']);
});

test('if registering the action type fails, the reminders are still scheduled (without the button)', async () => {
  const plugin = fakePlugin();
  plugin.registerActionTypes = async () => { throw new Error('not implemented'); };
  assert.deepStrictEqual(await (await load(plugin)).onAppStart(['09:00']), { scheduled: true, exact: false });
  assert.strictEqual(scheduled(plugin).length, 1);
});

test('ids 101-105 carry the action type and extra { openTarget, part, theme }; the backup reminder (201) has no action', async () => {
  const plugin = fakePlugin();
  const m = await load(plugin);
  await m.onAppStart([
    '06:00', // an old plain time: Full, Light
    { time: '08:00', part: 'pie', theme: 'dark' },
    { time: '12:00', part: 'table', theme: 'light' },
    { time: '18:00', part: 'ledger', theme: 'dark' },
    { time: '21:00', part: 'full', theme: 'dark' },
  ]);
  await m.checkBackupReminder(9);
  const n = scheduled(plugin);
  const daily = n.filter((x) => x.id !== 201);
  assert.deepStrictEqual(daily.map((x) => x.id), [101, 102, 103, 104, 105]);
  for (const x of daily) assert.strictEqual(x.actionTypeId, 'daily-report', `id ${x.id}`);
  assert.deepStrictEqual(daily.map((x) => x.extra), [
    { openTarget: 'overview', part: 'full', theme: 'light' },
    { openTarget: 'overview', part: 'pie', theme: 'dark' },
    { openTarget: 'overview', part: 'table', theme: 'light' },
    { openTarget: 'overview', part: 'ledger', theme: 'dark' },
    { openTarget: 'overview', part: 'full', theme: 'dark' },
  ]);
  assert.deepStrictEqual(daily.map((x) => x.schedule.on), [{ hour: 6, minute: 0 }, { hour: 8, minute: 0 }, { hour: 12, minute: 0 }, { hour: 18, minute: 0 }, { hour: 21, minute: 0 }]);
  const backup = n.filter((x) => x.id === 201);
  assert.strictEqual(backup.length, 1);
  assert.ok(!('actionTypeId' in backup[0]), 'the backup-overdue reminder gets no button');
  assert.deepStrictEqual(backup[0].extra, { openTarget: 'data-backup' });
});

// Where the page goes when the listener is called. `location` is the page's; here a stand-in.
async function withLocation(fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'location');
  const before = globalThis.location;
  globalThis.location = { href: '/home.html' };
  try { return await fn(globalThis.location); } finally { if (had) globalThis.location = before; else delete globalThis.location; }
}
const listenerOf = (plugin) => {
  const l = plugin.listeners.filter((x) => x.event === 'localNotificationActionPerformed');
  assert.strictEqual(l.length, 1, 'one listener for the action event');
  return l[0].cb;
};
const daily = (extra) => ({ id: 102, title: 'Plannr', actionTypeId: 'daily-report', extra });

test('"Send PDF" opens Overview with ?send=1 and the reminder\'s part and theme', async () => {
  await withLocation(async (loc) => {
    const plugin = fakePlugin();
    await load(plugin);
    const listener = listenerOf(plugin);
    listener({ actionId: 'send-pdf', notification: daily({ openTarget: 'overview', part: 'pie', theme: 'dark' }) });
    assert.strictEqual(loc.href, '/overview.html?send=1&part=pie&theme=dark');
    listener({ actionId: 'send-pdf', notification: daily({ openTarget: 'overview', part: 'ledger', theme: 'light' }) });
    assert.strictEqual(loc.href, '/overview.html?send=1&part=ledger&theme=light');
    // A reminder scheduled before this change (no part or theme), or an odd value: the Full, Light PDF.
    listener({ actionId: 'send-pdf', notification: daily({ openTarget: 'overview' }) });
    assert.strictEqual(loc.href, '/overview.html?send=1&part=full&theme=light');
    listener({ actionId: 'send-pdf', notification: daily({ openTarget: 'overview', part: '../x', theme: 'neon' }) });
    assert.strictEqual(loc.href, '/overview.html?send=1&part=full&theme=light');
  });
});

test('a tap on the reminder itself opens Overview without sending; the backup reminder opens Data Backup', async () => {
  await withLocation(async (loc) => {
    const plugin = fakePlugin();
    await load(plugin);
    const listener = listenerOf(plugin);
    listener({ actionId: 'tap', notification: daily({ openTarget: 'overview', part: 'pie', theme: 'dark' }) });
    assert.strictEqual(loc.href, '/overview.html');
    listener({ actionId: 'tap', notification: { id: 201, extra: { openTarget: 'data-backup' } } });
    assert.strictEqual(loc.href, '/data-backup.html');
    listener({ actionId: 'send-pdf', notification: { id: 201, extra: { openTarget: 'data-backup' } } });
    assert.strictEqual(loc.href, '/data-backup.html', 'only a daily report reminder ever sends');
    listener({ actionId: 'tap' });
    assert.strictEqual(loc.href, '/overview.html', 'no notification data: Overview, as before');
  });
});

test('cold start: the tap the plugin kept is handed over as soon as the listener is added, and still opens Overview with ?send', async () => {
  await withLocation(async (loc) => {
    const plugin = fakePlugin({ retained: { actionId: 'send-pdf', notification: daily({ openTarget: 'overview', part: 'table', theme: 'dark' }) } });
    await load(plugin); // importing the module adds the listener; the fake calls it from inside addListener
    assert.deepStrictEqual(plugin.listeners.map((l) => l.event), ['localNotificationActionPerformed']);
    assert.strictEqual(loc.href, '/overview.html?send=1&part=table&theme=dark');
  });
  await withLocation(async (loc) => {
    const plugin = fakePlugin({ retained: { actionId: 'tap', notification: daily({ openTarget: 'overview', part: 'table', theme: 'dark' }) } });
    await load(plugin);
    assert.strictEqual(loc.href, '/overview.html', 'a kept tap on the body opens Overview without sending');
  });
});

test('the listener is added once, when the module loads, and only in the app', async () => {
  const app = fakePlugin();
  await load(app);
  assert.deepStrictEqual(app.listeners.map((l) => l.event), ['localNotificationActionPerformed']);
  const browser = fakePlugin();
  await load(browser, false);
  assert.deepStrictEqual(browser.calls, []);
  assert.deepStrictEqual(browser.listeners, []);
});

// The app starts on index.html (Capacitor's default start page; capacitor.config.json sets no other).
// It must not take the kept tap (it adds no listener) and hands over to Home at once, whose first
// module import is notifications.js, which adds the listener as it loads: before the database opens.
test('the start page hands over to Home, whose first import adds the listener', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const config = JSON.parse(read('capacitor.config.json'));
  assert.ok(!config.server || (!config.server.url && !config.server.appStartPath), 'the WebView starts on index.html');
  const index = read('public/index.html');
  assert.ok(!/<script[^>]*type="module"/.test(index) && !/notifications|addListener/.test(index), 'index.html adds no listener');
  assert.match(index, /location\.replace\('home\.html'\)/);
  const home = read('public/home.html');
  assert.match(home.slice(0, home.indexOf('</head>')), /<script type="module" src="\/local-bootstrap\.js"><\/script>/);
  const boot = read('public/local-bootstrap.js').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  const firstImport = /(?:await )?import\((['"])([^'"]+)\1\)/.exec(boot);
  assert.strictEqual(firstImport && firstImport[2], './notifications.js', 'local-bootstrap.js imports notifications.js first');
  // In notifications.js the listener is added at the top level (not inside a function that might never run).
  const top = SRC.split('\n').filter((l) => /LocalNotifications\.addListener\(/.test(l));
  assert.strictEqual(top.length, 1);
  assert.match(top[0], /^ {2}LocalNotifications\.addListener\('localNotificationActionPerformed'/);
});

// The tap that started the app stays in MainActivity's launch intent (getIntent()), and Capacitor hands
// that intent to the plugins on EVERY onCreate, also when the activity is only being recreated
// (BridgeActivity.java 22-42 -> load(), line 51: onNewIntent(getIntent()); onNewIntent, lines 198-205,
// never calls setIntent). Android recreates it when Plannr was killed while you were in WhatsApp or the
// mail app, on a change missing from configChanges (the system font size, say), or with "Don't keep
// activities"; it reopens the same intent from Recents. The plugin would turn it into the same action
// event again (LocalNotificationsPlugin.kt 53-62, no repeat check), and Overview would build and hand
// over the PDF again with no new tap. So MainActivity puts a plain launcher intent in its place first:
// without a LocalNotificationId the plugin ignores it (LocalNotificationManager.kt 48-51). A new tap
// still arrives through onNewIntent.
test('a recreated MainActivity, or one reopened from Recents, does not run the tap that started it again', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const java = read('android/app/src/main/java/com/plannr/app/MainActivity.java')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ');
  assert.match(java, /import android\.content\.Intent;/);
  const onCreate = java.slice(java.indexOf('public void onCreate(Bundle savedInstanceState)'));
  const superAt = onCreate.indexOf('super.onCreate(savedInstanceState);');
  assert.ok(superAt > 0, 'MainActivity.onCreate calls super.onCreate(savedInstanceState)');
  const before = onCreate.slice(0, superAt);
  const guard = /if \((.+?)\) \{ setIntent\(new Intent\(this, MainActivity\.class\)\s?\.setAction\(Intent\.ACTION_MAIN\)\s?\.addCategory\(Intent\.CATEGORY_LAUNCHER\)\); \}/.exec(before);
  assert.ok(guard, 'before super.onCreate (which hands getIntent() to the plugins), a plain launcher intent replaces the start intent');
  const cond = guard[1];
  assert.match(cond, /savedInstanceState != null/, 'on a recreation (there is saved state)');
  assert.match(cond, /\|\|/);
  assert.match(cond, /getFlags\(\) & Intent\.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY\) != 0/, 'and on a relaunch from Recents');
  assert.doesNotMatch(java, /putExtra\(/, 'the replacement intent carries no notification id');

  // What the guard relies on, in the installed sources.
  const CAP = 'node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/';
  const bridgeActivity = read(CAP + 'BridgeActivity.java');
  assert.match(bridgeActivity, /protected void load\(\) \{[\s\S]*?this\.onNewIntent\(getIntent\(\)\);/, 'load() hands getIntent() to the plugins');
  const LN = 'node_modules/@capacitor/local-notifications/android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/';
  const manager = read(LN + 'LocalNotificationManager.kt');
  assert.match(manager, /const val NOTIFICATION_INTENT_KEY = "LocalNotificationId"/);
  assert.match(manager, /val notificationId = data\.getIntExtra\(NOTIFICATION_INTENT_KEY, Int\.MIN_VALUE\)\s*if \(notificationId == Int\.MIN_VALUE\) \{[^}]*return null/, 'an intent with no notification id gives no action event');
});

test('a reminder whose PDF changed on Home is rescheduled with the new PDF, without asking for permission', async () => {
  const plugin = fakePlugin({ display: 'denied' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.onReminderPdfChanged([{ time: '09:00', part: 'ledger', theme: 'dark' }]), { scheduled: false, reason: 'permission-denied' });
  never(plugin, 'requestPermissions', 'changeExactNotificationSetting');
  const ok = fakePlugin();
  await (await load(ok)).onReminderPdfChanged([{ time: '09:00', part: 'ledger', theme: 'dark' }]);
  assert.deepStrictEqual(scheduled(ok).map((x) => x.extra), [{ openTarget: 'overview', part: 'ledger', theme: 'dark' }]);
  // Home hands the reminders (each with its PDF) to every scheduling call, and reschedules after a PDF change.
  const home = fs.readFileSync(path.join(__dirname, '..', 'public', 'home.html'), 'utf8');
  assert.strictEqual((home.match(/notif\.onTimesChanged\(notifReminders\)/g) || []).length, 3);
  assert.strictEqual((home.match(/notif\.onReminderPdfChanged\(notifReminders\)/g) || []).length, 1);
  assert.ok(!/notif\.\w+\(reminderTimes\(\)\)/.test(home), 'no scheduling call gets the bare times');
});

// ---- The owner's decision 3 (2026-11-29): a notification already in the shade that no longer fits goes ----
// cancel() alone keeps a shown notification (@capacitor/local-notifications 8.3.1,
// LocalNotificationManager.kt 380-400). removeDeliveredNotifications removes it; on Android each entry
// needs only its id (LocalNotificationsPlugin.kt 375-381: no tag -> NotificationManager.cancel(id)).
// The daily report reminders' ids are slots by position (101-105, the list sorted by time), so a
// stale slot is one whose reminder changed (time, part or theme) or that the list no longer reaches.

const removed = (plugin) => named(plugin, 'removeDeliveredNotifications').map(([, o]) => o);
const ids = (...list) => ({ notifications: list.map((id) => ({ id })) });
const rem = (time, part, theme) => ({ time, part, theme });
const A = rem('08:00', 'pie', 'dark');
const B = rem('12:00', 'table', 'light');
const C = rem('18:00', 'ledger', 'dark');

test('decision 3: a reminder edited on Home (PDF or Theme): only its own slot is removed from the shade', async () => {
  const plugin = fakePlugin({ display: 'denied' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [A, { ...B, theme: 'dark' }, C]), [102], 'B\'s Theme');
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [{ ...A, part: 'full' }, B, C]), [101], 'A\'s PDF');
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [A, B, { ...C, part: 'pie', theme: 'light' }]), [103], 'both of C\'s');
  assert.deepStrictEqual(removed(plugin), [ids(102), ids(101), ids(103)], 'exactly the stale id each time, as { id } (all Android reads)');
  // Nothing else is asked or touched: no permission (checked or requested), nothing cancelled or scheduled.
  assert.deepStrictEqual(plugin.calls.map(([c]) => c), Array(3).fill('removeDeliveredNotifications'));
});

test('decision 3: a reminder deleted on Home: its slot and every slot after it (they moved up) are removed, earlier slots are kept', async () => {
  const cases = [
    { name: 'the middle one', before: [A, B, C], after: [A, C], stale: [102, 103] },
    { name: 'the last one', before: [A, B, C], after: [A, B], stale: [103] },
    { name: 'the first one', before: [A, B, C], after: [B, C], stale: [101, 102, 103] },
    { name: 'the only one', before: [A], after: [], stale: [101] },
  ];
  for (const c of cases) {
    const plugin = fakePlugin();
    const m = await load(plugin);
    assert.deepStrictEqual(await m.removeStaleReminders(c.before, c.after), c.stale, c.name);
    assert.deepStrictEqual(removed(plugin), [ids(...c.stale)], `${c.name}: one call with exactly the stale ids`);
    never(plugin, 'checkPermissions', 'requestPermissions', 'cancel', 'schedule');
  }
});

test('decision 3: a reminder added on Home: an earlier time moves the later reminders down (their slots are stale); one at the end removes nothing', async () => {
  const plugin = fakePlugin();
  const m = await load(plugin);
  // B added between A and C: slot 102 held C and now holds B; slot 103 had nothing shown from this list.
  assert.deepStrictEqual(await m.removeStaleReminders([A, C], [A, B, C]), [102]);
  assert.deepStrictEqual(removed(plugin), [ids(102)]);
  const end = fakePlugin();
  assert.deepStrictEqual(await (await load(end)).removeStaleReminders([A, B], [A, B, C]), []);
  assert.deepStrictEqual(end.calls, [], 'nothing to remove: no call at all');
});

test('decision 3: unchanged reminders and a plain browser remove nothing', async () => {
  const plugin = fakePlugin();
  const m = await load(plugin);
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [A, B, C]), []);
  // An old plain "HH:MM" is the Whole overview, Light reminder: the same reminder.
  assert.deepStrictEqual(await m.removeStaleReminders(['06:00', B], [rem('06:00', 'full', 'light'), B]), []);
  assert.deepStrictEqual(plugin.calls, []);
  const browser = fakePlugin();
  const b = await load(browser, false);
  assert.deepStrictEqual(await b.removeStaleReminders([A, B], [A]), []);
  assert.deepStrictEqual(await b.clearBackupReminder(), []);
  await b.checkBackupReminder(null);
  assert.deepStrictEqual(browser.calls, [], 'a plain browser: no plugin call at all');
});

test('decision 3: the backup reminder (201) is removed after a backup and when it is no longer overdue; never asks for permission', async () => {
  const plugin = fakePlugin({ display: 'denied' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.clearBackupReminder(), [201], 'after a backup (Data Backup calls this)');
  assert.deepStrictEqual(plugin.calls, [['removeDeliveredNotifications', ids(201)]]);
  plugin.calls.length = 0;
  await m.checkBackupReminder(null); // Home: not overdue (or the reminder is off)
  assert.deepStrictEqual(plugin.calls, [['cancel', { notifications: [{ id: 201 }] }], ['removeDeliveredNotifications', ids(201)]],
    'cancel() stops what is to come; the shown one is removed too');
  // Still overdue: the new one is shown in its place (same id), so nothing is removed.
  const overdue = fakePlugin();
  await (await load(overdue)).checkBackupReminder(3);
  assert.deepStrictEqual(removed(overdue), []);
  assert.deepStrictEqual(scheduled(overdue).map((x) => x.id), [201]);
});

test('decision 3: a failed removal is caught and changes nothing else (also on a native side without the method)', async () => {
  const plugin = fakePlugin();
  plugin.removeDeliveredNotifications = async () => { throw new Error('not implemented'); };
  const m = await load(plugin);
  assert.deepStrictEqual(await m.removeStaleReminders([A, B], [A]), [], 'nothing was removed, and it says so');
  assert.deepStrictEqual(await m.clearBackupReminder(), []);
  await m.checkBackupReminder(null); // resolves
  const old = fakePlugin();
  delete old.removeDeliveredNotifications;
  const o = await load(old);
  assert.deepStrictEqual(await o.removeStaleReminders([A, B], [B]), []);
  assert.deepStrictEqual(await o.clearBackupReminder(), []);
  // Odd input (no list) is no reason to fail a save either.
  assert.deepStrictEqual(await o.removeStaleReminders(undefined, null), []);
});

test('decision 3: Home removes the stale shown reminders after every saved change (add, PDF or Theme, remove), before scheduling again', () => {
  const home = fs.readFileSync(path.join(__dirname, '..', 'public', 'home.html'), 'utf8');
  const handler = (start, end) => {
    const a = home.indexOf(start);
    const b = home.indexOf(end, a);
    assert.ok(a > 0 && b > a, `found ${start} … ${end}`);
    return home.slice(a, b + end.length);
  };
  const paths = {
    add: handler("notifAddBtn.addEventListener('click'", 'await notif.onTimesChanged(notifReminders);'),
    change: handler("notifList.addEventListener('change'", 'await notif.onReminderPdfChanged(notifReminders);'),
    remove: handler("notifList.addEventListener('click'", 'await notif.onTimesChanged(notifReminders);'),
  };
  for (const [name, body] of Object.entries(paths)) {
    const kept = body.indexOf('const before = notifReminders;');
    const saved = body.indexOf('notifReminders = saved;');
    const removal = body.indexOf('await notif.removeStaleReminders(before, notifReminders);');
    assert.ok(kept >= 0 && saved > kept && removal > saved, `${name}: the list before the save is kept, and the stale ones are removed only after the save succeeded`);
    assert.ok(removal < body.lastIndexOf('await notif.'), `${name}: before the reminders are scheduled again`);
  }
  assert.strictEqual((home.match(/notif\.removeStaleReminders\(/g) || []).length, 3);
});

test('decision 3: Data Backup removes the shown backup reminder after every backup it saves; every backup that is recorded goes through there', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const page = read('public/data-backup.html');
  const save = page.slice(page.indexOf('async function saveFiles('), page.indexOf('const today = () =>'));
  assert.ok(save.length > 0, 'saveFiles found');
  // Both places that treat the file as handed over (the browser download, and the share sheet on the
  // phone) record an encrypted backup, then remove the shown reminder for it and for a JSON backup.
  const both = save.match(/if \(isBackup\) await markBackupExported\(\);\s*if \(isBackup \|\| isJsonBackup\) await clearBackupReminder\(\);/g) || [];
  assert.strictEqual(both.length, 2);
  assert.match(save, /const isJsonBackup = names\.some\(/);
  assert.match(page, /const clearBackupReminder = \(\) => import\('\/notifications\.js'\)\.then\(\(n\) => n\.clearBackupReminder\(\)\)\.catch\(\(\) => \{\}\);/);
  // The only thing that records a backup is POST /api/backup/mark-exported, called from saveFiles
  // alone (the encrypted export, the Ledger List import's safety backup, and the storage move's
  // backup, which storage-move-ui.js saves with this page's saveFile).
  const files = ['public', 'core'].flatMap((d) => fs.readdirSync(path.join(__dirname, '..', d), { recursive: true })
    .map((f) => `${d}/${String(f).split(path.sep).join('/')}`))
    .filter((f) => /\.(js|html)$/.test(f) && !/^public\/(core|vendor|node_modules)\//.test(f));
  const callers = files.filter((f) => /fetch\(\s*['"`]\/api\/backup\/mark-exported/.test(read(f)));
  assert.deepStrictEqual(callers, ['public/data-backup.html']);
  assert.strictEqual((page.match(/markBackupExported\(\)/g) || []).length, 2, 'called at the two places above only');
  assert.match(read('public/storage-move-ui.js'), /await saveFile\(/);
});
