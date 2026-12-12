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
// `shade`: the ids showing in the notification shade; `store`: the plugin's stored records
// (id -> { n, cancelled, alarm }). The fake does with them what @capacitor/local-notifications 8.3.1
// does on Android (android/src/main/kotlin/com/capacitorjs/plugins/localnotifications/; the last
// test, 'the installed plugin still does what the fake above assumes', reads those lines):
// - schedule() first removes the shown notification of EVERY id it schedules
//   (LocalNotificationManager.kt 135-143: dismissVisibleNotification, 435-437, is
//   NotificationManagerCompat.cancel(id)). A notification with a `schedule` is stored
//   (NotificationStorage.kt 14-23) and shows when its alarm goes off (fire() here); one without
//   (the backup reminder) shows at once. Its alarm (`alarm`) is the one schedule() sets: with
//   allowWhileIdle, as every daily report reminder has it, an RTC_WAKEUP alarm allowed while the
//   phone is idle ('wakeup'; setExactAndAllowWhileIdle or setAndAllowWhileIdle,
//   LocalNotificationManager.kt 361-372).
// - fire(): the alarm went off. The plugin builds every notification with setOnlyAlertOnce(true)
//   (LocalNotificationManager.kt 199) and the alarm posts it under its id (TimedNotificationPublisher.kt
//   41), so Android alerts (sound, vibration, heads-up) only when that id is not showing already:
//   fire() answers whether this post alerts. Then the plugin sets the next day's alarm itself
//   (TimedNotificationPublisher.kt 62-73: setExact or set with AlarmManager.RTC, which does not wake
//   the phone and is not allowed while idle): 'follow-up'.
// - cancel() stops what is to come (its alarm too): a shown one stays in the shade, its record kept
//   and marked cancelled; any other record is forgotten (LocalNotificationManager.kt 380-398). An
//   empty list is refused (LocalNotification.kt 210-213).
// - removeDeliveredNotifications() takes shown ones out of the shade, and forgets a record only
//   when nothing is left to come (LocalNotificationsPlugin.kt 363-392, 439-444).
// - getDeliveredNotifications() answers the ids in the shade (LocalNotificationsPlugin.kt 231-240);
//   getAll({ state: 'SCHEDULED' }) the records still to come, so not a cancelled daily one
//   (LocalNotificationsPlugin.kt 305-335, LocalNotificationManager.kt 451-454), in the shape
//   LocalNotification.kt 224-255 builds (no actionTypeId).
// - getPending() answers every stored record in that shape, a cancelled one too
//   (LocalNotificationsPlugin.kt 210-214: getSavedNotifications(), NotificationStorage.kt 30-44,
//   filters nothing).
// `display` and `exact` can be changed on the fake afterwards (the user changes a setting).
function fakePlugin({ display = 'granted', exact = 'denied', retained = null } = {}) {
  const calls = [];
  const listeners = [];
  const shade = new Set();
  const store = new Map();
  const plugin = {
    calls,
    listeners,
    shade,
    store,
    display,
    exact,
    fire: (id) => {
      assert.ok(store.has(id) && !store.get(id).cancelled, `${id} is scheduled`);
      const alerts = !shade.has(id);
      shade.add(id);
      store.get(id).alarm = 'follow-up';
      return alerts;
    },
    shown: () => [...shade].sort((a, b) => a - b),
    registerActionTypes: async (o) => { calls.push(['registerActionTypes', o]); },
    schedule: async (o) => {
      calls.push(['schedule', o]);
      for (const n of o.notifications) {
        shade.delete(n.id);
        if (n.schedule) store.set(n.id, { n, cancelled: false, alarm: n.schedule.allowWhileIdle ? 'wakeup' : 'rtc' });
        else { store.delete(n.id); shade.add(n.id); }
      }
      return { notifications: o.notifications.map((n) => ({ id: n.id })) };
    },
    cancel: async (o) => {
      calls.push(['cancel', o]);
      if (!o.notifications.length) throw new Error('Must provide notifications array as notifications option');
      for (const { id } of o.notifications) {
        if (shade.has(id) && store.has(id)) Object.assign(store.get(id), { cancelled: true, alarm: null }); else store.delete(id);
      }
    },
    checkPermissions: async () => { calls.push(['checkPermissions']); return { display: plugin.display }; },
    requestPermissions: async () => { calls.push(['requestPermissions']); return { display: plugin.display }; },
    checkExactNotificationSetting: async () => { calls.push(['checkExactNotificationSetting']); return { exact_alarm: plugin.exact }; },
    changeExactNotificationSetting: async () => { calls.push(['changeExactNotificationSetting']); return { exact_alarm: plugin.exact }; },
    removeDeliveredNotifications: async (o) => {
      calls.push(['removeDeliveredNotifications', o]);
      for (const { id } of o.notifications) {
        shade.delete(id);
        if (store.has(id) && store.get(id).cancelled) store.delete(id);
      }
    },
    getDeliveredNotifications: async () => {
      calls.push(['getDeliveredNotifications']);
      return { notifications: [...shade].map((id) => ({ id, tag: null, title: 'Plannr' })) };
    },
    getAll: async (o) => {
      calls.push(['getAll', o]);
      const list = [...store.values()].filter((s) => !(o && o.state === 'SCHEDULED' && s.cancelled));
      return { notifications: list.map(({ n }) => pendingShape(n)) };
    },
    getPending: async () => {
      calls.push(['getPending']);
      return { notifications: [...store.values()].map(({ n }) => pendingShape(n)) };
    },
    addListener: (event, cb) => {
      listeners.push({ event, cb });
      if (retained) { const ev = retained; retained = null; cb(ev); }
      return Promise.resolve({ remove: async () => {} });
    },
  };
  return plugin;
}
// One stored record as getAll() and getPending() answer it (LocalNotification.kt 224-255).
function pendingShape(n) {
  return {
    id: n.id, title: n.title, body: n.body,
    schedule: { on: n.schedule.on, repeats: false, count: 1 },
    extra: n.extra, isExactNotification: n.isExactNotification !== false, isExactMandatory: false,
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
  assert.strictEqual(await m.onReminderPdfChanged([{ time: '09:00', part: 'pie', theme: 'dark' }]), undefined);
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
  const pdf = fakePlugin();
  await (await load(pdf)).onReminderPdfChanged([{ time: '07:00', part: 'ledger', theme: 'light' }]);
  assert.deepStrictEqual(order(pdf), ['registerActionTypes', 'schedule'], 'a PDF or Theme change registers it first too');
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
// The owner's decision of 2026-12-06: each daily report reminder keeps its id (101-105) for as long
// as it exists, read from the plugin's stored records (getPending), so a stale id is only that of a
// reminder that was deleted or changed (time, part or theme). Positions are only the fallback.

const removed = (plugin) => named(plugin, 'removeDeliveredNotifications').map(([, o]) => o);
const ids = (...list) => ({ notifications: list.map((id) => ({ id })) });
const rem = (time, part, theme) => ({ time, part, theme });
const A = rem('08:00', 'pie', 'dark');
const B = rem('12:00', 'table', 'light');
const C = rem('18:00', 'ledger', 'dark');

// Rewritten on 2026-12-06 (the owner's decision: ids are kept, not positions): it now also reads the
// stored records once per removal, to find the reminder's id.
test('decision 3: a reminder edited on Home (PDF or Theme): only its own id is removed from the shade', async () => {
  const plugin = fakePlugin({ display: 'denied' });
  const m = await load(plugin);
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [A, { ...B, theme: 'dark' }, C]), [102], 'B\'s Theme');
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [{ ...A, part: 'full' }, B, C]), [101], 'A\'s PDF');
  assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [A, B, { ...C, part: 'pie', theme: 'light' }]), [103], 'both of C\'s');
  assert.deepStrictEqual(removed(plugin), [ids(102), ids(101), ids(103)], 'exactly the stale id each time, as { id } (all Android reads)');
  // Nothing else is asked or touched: the stored records are read (for the ids), no permission
  // (checked or requested), nothing cancelled or scheduled.
  assert.deepStrictEqual(plugin.calls.map(([c]) => c), Array(3).fill(['getPending', 'removeDeliveredNotifications']).flat());
});

// Rewritten on 2026-12-06 (the owner's decision: deleting a reminder clears only THAT reminder's
// notification). Before, every later slot was removed too, because the later reminders moved up.
test('decision 3: a reminder deleted on Home: only its own id is removed; the others keep theirs', async () => {
  const cases = [
    { name: 'the middle one', before: [A, B, C], after: [A, C], stale: [102] },
    { name: 'the last one', before: [A, B, C], after: [A, B], stale: [103] },
    { name: 'the first one', before: [A, B, C], after: [B, C], stale: [101] },
    { name: 'the only one', before: [A], after: [], stale: [101] },
  ];
  for (const c of cases) {
    const { plugin, m } = await homeWith(c.before);
    c.before.forEach((_, i) => plugin.fire(101 + i));
    const mark = plugin.calls.length;
    assert.deepStrictEqual(await m.removeStaleReminders(c.before, c.after), c.stale, c.name);
    assert.deepStrictEqual(removed(plugin), [ids(...c.stale)], `${c.name}: one call with exactly the stale id`);
    assert.deepStrictEqual(plugin.calls.slice(mark).map(([x]) => x), ['getPending', 'removeDeliveredNotifications'], `${c.name}: nothing asked, cancelled or scheduled`);
  }
});

// Rewritten on 2026-12-06: before, an earlier time moved the later reminders down a slot, so their
// shown notifications were removed. Now no added time removes anything.
test('decision 3: a reminder added on Home removes nothing, an earlier time too', async () => {
  const { plugin, m } = await homeWith([A, C]);
  plugin.fire(101);
  plugin.fire(102);
  const mark = plugin.calls.length;
  // B added between A and C: A keeps 101 and C keeps 102.
  assert.deepStrictEqual(await m.removeStaleReminders([A, C], [A, B, C]), []);
  assert.deepStrictEqual(plugin.calls.slice(mark).map(([x]) => x), ['getPending'], 'the ids are read; nothing is removed');
  const end = fakePlugin();
  assert.deepStrictEqual(await (await load(end)).removeStaleReminders([A, B], [A, B, C]), []);
  assert.deepStrictEqual(end.calls, [], 'a time added at the end: no call at all');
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
  // phone) record the backup, then remove the shown reminder. Rewritten on 2026-12-06 (the owner's
  // decision: any successful backup, JSON or encrypted, resets the backup reminder): a JSON backup is
  // recorded too now, as kind 'json'; an encrypted one as kind 'encrypted'.
  const both = save.match(/if \(isBackup \|\| isJsonBackup\) await markBackupExported\(isBackup \? 'encrypted' : 'json'\);\s*if \(isBackup \|\| isJsonBackup\) await clearBackupReminder\(\);/g) || [];
  assert.strictEqual(both.length, 2);
  assert.match(save, /const isJsonBackup = names\.some\(/);
  assert.match(page, /const markBackupExported = \(kind\) => fetch\('\/api\/backup\/mark-exported', \{\s*method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}, body: JSON\.stringify\(\{ kind \}\),\s*\}\)\.catch\(\(\) => \{\}\);/);
  assert.match(page, /const clearBackupReminder = \(\) => import\('\/notifications\.js'\)\.then\(\(n\) => n\.clearBackupReminder\(\)\)\.catch\(\(\) => \{\}\);/);
  // The only thing that records a backup is POST /api/backup/mark-exported, called from saveFiles
  // alone (the JSON backup, the encrypted export, the Ledger List import's safety backup, and the
  // storage move's backup, which storage-move-ui.js saves with this page's saveFile).
  const files = ['public', 'core'].flatMap((d) => fs.readdirSync(path.join(__dirname, '..', d), { recursive: true })
    .map((f) => `${d}/${String(f).split(path.sep).join('/')}`))
    .filter((f) => /\.(js|html)$/.test(f) && !/^public\/(core|vendor|node_modules)\//.test(f));
  const callers = files.filter((f) => /fetch\(\s*['"`]\/api\/backup\/mark-exported/.test(read(f)));
  assert.deepStrictEqual(callers, ['public/data-backup.html']);
  assert.strictEqual((page.match(/markBackupExported\(/g) || []).length, 2, 'called at the two places above only');
  assert.match(read('public/storage-move-ui.js'), /await saveFile\(/);
});

// ---- Decision 3 on Android: scheduling a reminder again removes its shown notification ----
// The plugin's schedule() first removes the shown notification of every id it schedules
// (LocalNotificationManager.kt line 140). Found on the emulator on 2026-12-04: a Theme change, and a
// fresh load of Home, took an unchanged reminder's notification out of the shade.
// - After a change on Home (a time added or removed: onTimesChanged; a PDF or Theme changed:
//   onReminderPdfChanged), a reminder that is showing, and is still scheduled exactly as wanted, is
//   neither cancelled nor scheduled again, so its notification stays (decision 3).
// - Each time Home loads (onAppStart), every reminder is cancelled and scheduled again, a showing one
//   too, so it leaves the shade and gets the wakeup alarm schedule() sets: the next post of it after
//   a Home load alerts and wakes the phone, and any alarm Android dropped is set again. Left in the
//   shade, a later day's post of it would come without sound, vibration or heads-up
//   (setOnlyAlertOnce), and each fire sets the plugin's follow-up alarm, which does not wake the
//   phone. So with no Home load between two fires, the second is on the follow-up alarm, and silent
//   if the first still shows: with no change at all (as before this branch), and after a change
//   that kept it.
// The fake above does what Android does with the shade, the alerts and the alarms (fakePlugin).

const stored = (plugin, id) => plugin.store.get(id);
const alarmOf = (plugin, id) => stored(plugin, id) && stored(plugin, id).alarm;
const SLOTS = [101, 102, 103, 104, 105];
const since = (plugin, mark, name) => plugin.calls.slice(mark).filter(([c]) => c === name).flatMap(([, o]) => o.notifications.map((n) => n.id));
const hhmm = (on) => `${String(on.hour).padStart(2, '0')}:${String(on.minute).padStart(2, '0')}`;
// The daily report reminders still to come: "id time part theme".
const slots = (plugin) => [...plugin.store.entries()].filter(([id, s]) => id >= 101 && id <= 105 && !s.cancelled)
  .sort(([a], [b]) => a - b).map(([id, s]) => `${id} ${hhmm(s.n.schedule.on)} ${s.n.extra.part} ${s.n.extra.theme}`);
const slotsOf = (list) => list.map((r, i) => `${101 + i} ${r.time} ${r.part} ${r.theme}`);
// The same for `list` on the ids `on` (one per reminder, in list order), sorted by id.
const slotsAt = (list, on) => list.map((r, i) => [on[i], r]).sort(([a], [b]) => a - b).map(([id, r]) => `${id} ${r.time} ${r.part} ${r.theme}`);
// Home opened with `list`: the reminders are scheduled (nothing showing yet).
async function homeWith(list, opts) {
  const plugin = fakePlugin(opts);
  const m = await load(plugin);
  await m.onAppStart(list);
  assert.deepStrictEqual(slots(plugin), slotsOf(list));
  return { plugin, m };
}

test('decision 3 on Android: a PDF or Theme change keeps the other reminders\' notifications in the shade', async () => {
  const { plugin, m } = await homeWith([A, B, C]);
  for (const id of [101, 102, 103]) plugin.fire(id);
  await m.checkBackupReminder(8);
  assert.deepStrictEqual(plugin.shown(), [101, 102, 103, 201]);
  const after = [A, { ...B, theme: 'dark' }, C];
  const mark = plugin.calls.length;
  // What Home does after the save (public/home.html, the 'change' handler).
  await m.removeStaleReminders([A, B, C], after);
  await m.onReminderPdfChanged(after);
  assert.deepStrictEqual(plugin.shown(), [101, 103, 201], 'only the changed reminder (102) left the shade');
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [102], 'only 102 is scheduled again');
  assert.ok(!since(plugin, mark, 'cancel').some((id) => id === 101 || id === 103), 'the unchanged ones keep their alarms');
  // Kept, 101 and 103 run on the follow-up alarm their last fire set, until Home loads again.
  assert.deepStrictEqual([101, 102, 103].map((id) => alarmOf(plugin, id)), ['follow-up', 'wakeup', 'follow-up']);
  assert.deepStrictEqual(slots(plugin), slotsOf(after));
  never(plugin, 'requestPermissions', 'changeExactNotificationSetting');
});

// Only a SHOWING reminder is ever left alone: one that is not showing is cancelled and scheduled
// again after a change, as before, so its alarm is set afresh (the stored record says nothing about
// whether Android still holds the alarm).
test('decision 3 on Android: after a change, a reminder that is not showing is scheduled again, as before', async () => {
  const { plugin, m } = await homeWith([A, B, C]);
  plugin.fire(101);
  const after = [A, B, { ...C, theme: 'light' }];
  const mark = plugin.calls.length;
  await m.removeStaleReminders([A, B, C], after);
  await m.onReminderPdfChanged(after);
  assert.deepStrictEqual(since(plugin, mark, 'cancel'), [102, 103, 104, 105]);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [102, 103], '102 is not showing: scheduled again although its record still matches');
  assert.deepStrictEqual(plugin.shown(), [101]);
  assert.deepStrictEqual([101, 102, 103].map((id) => alarmOf(plugin, id)), ['follow-up', 'wakeup', 'wakeup']);
  assert.deepStrictEqual(slots(plugin), slotsOf(after));
});

test('decision 3 on Android: each time Home loads, every reminder is scheduled again, a showing one too: it leaves the shade, gets the wakeup alarm, and its next reminder alerts', async () => {
  const { plugin, m } = await homeWith([A, B, C]);
  assert.strictEqual(plugin.fire(103), true, 'a reminder that is not showing yet alerts');
  await m.checkBackupReminder(1);
  // Left in the shade, 103's next post would not alert (setOnlyAlertOnce), on the follow-up alarm.
  assert.strictEqual(alarmOf(plugin, 103), 'follow-up');
  const mark = plugin.calls.length;
  assert.deepStrictEqual(await m.onAppStart([A, B, C]), { scheduled: true, exact: false });
  assert.deepStrictEqual(since(plugin, mark, 'cancel'), SLOTS, 'every slot is cancelled');
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [101, 102, 103], 'and every reminder is scheduled again, 103 too');
  assert.deepStrictEqual(plugin.shown(), [201], '103 left the shade; the backup reminder is not touched');
  assert.deepStrictEqual([101, 102, 103].map((id) => alarmOf(plugin, id)), ['wakeup', 'wakeup', 'wakeup'], 'each on the alarm schedule() sets');
  assert.strictEqual(plugin.fire(103), true, 'so 103\'s next reminder alerts');
  assert.deepStrictEqual(slots(plugin), slotsOf([A, B, C]));
  // It reads neither the shade nor the stored reminders.
  never(plugin, 'getDeliveredNotifications', 'getAll');
});

test('decision 3 on Android: all five showing: loading Home cancels every slot and schedules all five again (exact when that is allowed)', async () => {
  const five = [A, B, C, rem('20:00', 'full', 'light'), rem('22:00', 'pie', 'light')];
  const { plugin, m } = await homeWith(five, { exact: 'granted' });
  for (const id of SLOTS) plugin.fire(id);
  const mark = plugin.calls.length;
  assert.deepStrictEqual(await m.onAppStart(five), { scheduled: true, exact: true });
  assert.deepStrictEqual(since(plugin, mark, 'cancel'), SLOTS);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), SLOTS);
  assert.deepStrictEqual(plugin.shown(), []);
  for (const id of SLOTS) assert.deepStrictEqual([stored(plugin, id).n.isExactNotification, alarmOf(plugin, id)], [true, 'wakeup'], `${id}`);
  assert.deepStrictEqual(SLOTS.map((id) => plugin.fire(id)), [true, true, true, true, true], 'each next reminder alerts');
  assert.deepStrictEqual(slots(plugin), slotsOf(five));
});

// Close to the phone checklist's 10.13 steps (a) and (d): a change keeps the other shown reminder;
// until Home loads again that one runs on its follow-up alarm and a post of it would not alert;
// loading Home schedules it again too. Its steps (b) and (c) are the test below on deleting the
// first, middle or last reminder, or adding a time.
test('decision 3 on Android: a change keeps the other shown reminder until Home loads again, which schedules it again too', async () => {
  const { plugin, m } = await homeWith([A, B]);
  plugin.fire(101);
  plugin.fire(102);
  await m.checkBackupReminder(5);
  const after = [A, { ...B, theme: 'dark' }]; // B is Light
  await m.removeStaleReminders([A, B], after);
  await m.onReminderPdfChanged(after);
  assert.deepStrictEqual(plugin.shown(), [101, 201], 'the later reminder\'s Theme changed: only it left the shade');
  assert.strictEqual(alarmOf(plugin, 101), 'follow-up');
  assert.strictEqual(plugin.fire(101), false, 'a post of a reminder that is still showing does not alert');
  const mark = plugin.calls.length;
  await m.onAppStart(after);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [101, 102], 'Home loaded: both are scheduled again');
  assert.deepStrictEqual(plugin.shown(), [201], 'so 101 left the shade too');
  assert.strictEqual(alarmOf(plugin, 101), 'wakeup');
  assert.strictEqual(plugin.fire(101), true, 'and its next reminder alerts');
  assert.deepStrictEqual(slots(plugin), slotsOf(after));
});

// The known limit the CHANGELOG and the plan state: a Home load makes the NEXT reminder alert and
// wake the phone, not every day's. With no change and no Home load between two fires, the second
// fire is on the follow-up alarm the first set, and silent while the first still shows (the same
// before this branch: with no change, only a Home load sets the wakeup alarm again). Swiping the
// first away (or tapping it: autoCancel) makes the second alert, still on the follow-up alarm.
test('decision 3 on Android: with no Home load between two fires, the second is on the follow-up alarm, and silent while the first still shows (no change needed)', async () => {
  const { plugin, m } = await homeWith([A, B]);
  assert.deepStrictEqual([101, 102].map((id) => alarmOf(plugin, id)), ['wakeup', 'wakeup'], 'the Home load set the wakeup alarm');
  assert.strictEqual(plugin.fire(101), true, 'day 1 alerts, on the wakeup alarm the Home load set');
  assert.strictEqual(alarmOf(plugin, 101), 'follow-up', 'day 2 is on the follow-up alarm day 1 set');
  assert.strictEqual(plugin.fire(101), false, 'day 2, while day 1 still shows: silent');
  assert.strictEqual(plugin.fire(102), true, 'day 1 of 102 alerts');
  plugin.shade.delete(102); // swiped away (a tap does the same: autoCancel)
  assert.strictEqual(alarmOf(plugin, 102), 'follow-up');
  assert.strictEqual(plugin.fire(102), true, 'swiped away, its day 2 alerts, still on the follow-up alarm');
  const mark = plugin.calls.length;
  await m.onAppStart([A, B]);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [101, 102], 'only a Home load schedules them again');
  assert.deepStrictEqual([101, 102].map((id) => alarmOf(plugin, id)), ['wakeup', 'wakeup']);
  assert.deepStrictEqual([plugin.fire(101), plugin.fire(102)], [true, true], 'so the next one after it alerts');
});

// The first Home load after an update schedules every reminder again: one scheduled by a build
// before the Send PDF button (no part or theme in extra, no button) gets the button, also while
// it is showing.
test('decision 3 on Android: after an update, loading Home gives a showing reminder from an older build the Send PDF button', async () => {
  const old = fakePlugin();
  const o = await load(old);
  old.store.set(101, { n: { id: 101, title: 'Plannr', body: "Time for today's report.", schedule: { on: { hour: 6, minute: 0 } }, isExactNotification: false, extra: { openTarget: 'overview' } }, cancelled: false, alarm: 'wakeup' });
  old.fire(101);
  await o.onAppStart(['06:00']);
  assert.deepStrictEqual(since(old, 0, 'schedule'), [101]);
  assert.strictEqual(stored(old, 101).n.actionTypeId, 'daily-report');
  assert.deepStrictEqual(stored(old, 101).n.extra, { openTarget: 'overview', part: 'full', theme: 'light' });
});

// A change that leaves every reminder as it is (Home's "Allow on-time reminders" when the setting
// stayed off) while all five are showing: nothing is cancelled or scheduled, and no empty cancel()
// is sent (the plugin refuses one, LocalNotification.kt 210-213).
test('decision 3 on Android: after a change, all five showing and unchanged: nothing is cancelled or scheduled', async () => {
  const five = [A, B, C, rem('20:00', 'full', 'light'), rem('22:00', 'pie', 'light')];
  const { plugin, m } = await homeWith(five);
  for (const id of SLOTS) plugin.fire(id);
  const mark = plugin.calls.length;
  assert.deepStrictEqual(await m.onTimesChanged(five), { scheduled: true, exact: false });
  assert.deepStrictEqual(since(plugin, mark, 'cancel'), []);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), []);
  assert.deepStrictEqual(plugin.shown(), SLOTS);
  assert.deepStrictEqual(slots(plugin), slotsOf(five));
});

// Rewritten on 2026-12-06 (the owner's decision: deleting a reminder clears only THAT reminder's
// notification). Before, the reminders after a deleted or added time moved to other slots, so their
// shown notifications left the shade too. Now every other reminder keeps its id and its notification;
// a new reminder takes the lowest free id. The backup reminder (201) is never touched.
test('decision 3 on Android: deleting the first, middle or last reminder, or adding a time, keeps every other reminder\'s shown notification and id', async () => {
  const D = rem('06:00', 'full', 'dark');
  const cases = [
    { name: 'the first one deleted', before: [A, B, C], after: [B, C], removed: [ids(101)], shown: [102, 103], again: [], ids: [102, 103] },
    { name: 'the middle one deleted', before: [A, B, C], after: [A, C], removed: [ids(102)], shown: [101, 103], again: [], ids: [101, 103] },
    { name: 'the last one deleted', before: [A, B, C], after: [A, B], removed: [ids(103)], shown: [101, 102], again: [], ids: [101, 102] },
    { name: 'the only one deleted', before: [A], after: [], removed: [ids(101)], shown: [], again: [], ids: [] },
    { name: 'an earlier time added', before: [A, C], after: [A, B, C], removed: [], shown: [101, 102], again: [103], ids: [101, 103, 102] },
    { name: 'the earliest time added', before: [A, B, C], after: [D, A, B, C], removed: [], shown: [101, 102, 103], again: [104], ids: [104, 101, 102, 103] },
    { name: 'a later time added', before: [A, B], after: [A, B, C], removed: [], shown: [101, 102], again: [103], ids: [101, 102, 103] },
  ];
  for (const c of cases) {
    const { plugin, m } = await homeWith(c.before);
    c.before.forEach((_, i) => plugin.fire(101 + i));
    await m.checkBackupReminder(4);
    const mark = plugin.calls.length;
    // What Home does after the save (public/home.html, the add and remove handlers).
    await m.removeStaleReminders(c.before, c.after);
    assert.deepStrictEqual(await m.onTimesChanged(c.after), c.after.length ? { scheduled: true, exact: false } : { scheduled: false, reason: 'no-times' }, c.name);
    assert.deepStrictEqual(removed(plugin), c.removed, `${c.name}: removed from the shade`);
    assert.deepStrictEqual(plugin.shown(), [...c.shown, 201], `${c.name}: still in the shade`);
    assert.deepStrictEqual(since(plugin, mark, 'schedule'), c.again, `${c.name}: scheduled again`);
    assert.deepStrictEqual(slots(plugin), slotsAt(c.after, c.ids), `${c.name}: what is still to come, each on its id`);
    never(plugin, 'requestPermissions');
  }
});

// A reminder kept on its id still carries its own PDF, so its Send PDF button (and a tap) opens the
// right one: here B's, on 102, after A (101) was deleted.
test('the decision of 2026-12-06: after a delete, a kept reminder\'s Send PDF still opens its own PDF', async () => {
  await withLocation(async (loc) => {
    const { plugin, m } = await homeWith([A, B, C]);
    for (const id of [101, 102, 103]) plugin.fire(id);
    await m.removeStaleReminders([A, B, C], [B, C]);
    await m.onTimesChanged([B, C]);
    assert.deepStrictEqual(plugin.shown(), [102, 103]);
    const listener = listenerOf(plugin);
    listener({ actionId: 'send-pdf', notification: { id: 102, ...stored(plugin, 102).n } });
    assert.strictEqual(loc.href, `/overview.html?send=1&part=${B.part}&theme=${B.theme}`);
    listener({ actionId: 'send-pdf', notification: { id: 103, ...stored(plugin, 103).n } });
    assert.strictEqual(loc.href, `/overview.html?send=1&part=${C.part}&theme=${C.theme}`);
  });
});

// Ids that are no longer in time order (after a delete): an edit still removes only that reminder's
// notification, and the edited reminder keeps its id (found by its time).
test('the decision of 2026-12-06: after a delete, editing a reminder removes only its own notification and keeps its id', async () => {
  const { plugin, m } = await homeWith([A, B, C]);
  for (const id of [101, 102, 103]) plugin.fire(id);
  await m.removeStaleReminders([A, B, C], [B, C]);
  await m.onTimesChanged([B, C]); // B on 102, C on 103
  const C2 = { ...C, theme: 'light' };
  let mark = plugin.calls.length;
  await m.removeStaleReminders([B, C], [B, C2]);
  await m.onReminderPdfChanged([B, C2]);
  assert.deepStrictEqual(removed(plugin).slice(-1), [ids(103)], 'only C\'s notification (103) is removed');
  assert.deepStrictEqual(plugin.shown(), [102], 'B\'s stays');
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [103], 'C is scheduled again on its own id');
  assert.deepStrictEqual(slots(plugin), slotsAt([B, C2], [102, 103]));
  // The PDF of the other one, while C2 shows again.
  plugin.fire(103);
  const B2 = { ...B, part: 'pie' };
  mark = plugin.calls.length;
  await m.removeStaleReminders([B, C2], [B2, C2]);
  await m.onReminderPdfChanged([B2, C2]);
  assert.deepStrictEqual(removed(plugin).slice(-1), [ids(102)], 'only B\'s notification (102) is removed');
  assert.deepStrictEqual(plugin.shown(), [103], 'C2\'s stays');
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [102]);
  assert.deepStrictEqual(slots(plugin), slotsAt([B2, C2], [102, 103]));
});

// The owner kept the Home load as it is (2026-12-06): every reminder is scheduled again and the
// shown ones leave the shade. It reads the stored records for the ids (not the shade), so each
// reminder stays on its id across Home loads and a later change still finds the right one.
test('the decision of 2026-12-06: a Home load after a delete keeps every reminder on its id, so a later delete still removes only its own', async () => {
  const { plugin, m } = await homeWith([A, B, C]);
  for (const id of [101, 102, 103]) plugin.fire(id);
  await m.removeStaleReminders([A, B, C], [B, C]);
  await m.onTimesChanged([B, C]);
  let mark = plugin.calls.length;
  assert.deepStrictEqual(await m.onAppStart([B, C]), { scheduled: true, exact: false });
  assert.deepStrictEqual(since(plugin, mark, 'cancel'), SLOTS, 'every id is cancelled');
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [102, 103], 'and B and C are scheduled again on their own ids');
  assert.deepStrictEqual(plugin.shown(), [], 'the shown ones left the shade, as the owner kept it');
  assert.ok(!plugin.calls.slice(mark).some(([x]) => x === 'getDeliveredNotifications' || x === 'getAll'), 'a Home load does not read the shade');
  assert.deepStrictEqual(slots(plugin), slotsAt([B, C], [102, 103]));
  // A second Home load: the same ids again.
  mark = plugin.calls.length;
  await m.onAppStart([B, C]);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [102, 103]);
  // Then B is deleted while both show: only 102 goes.
  plugin.fire(102);
  plugin.fire(103);
  await m.removeStaleReminders([B, C], [C]);
  await m.onTimesChanged([C]);
  assert.deepStrictEqual(removed(plugin).slice(-1), [ids(102)]);
  assert.deepStrictEqual(plugin.shown(), [103]);
  mark = plugin.calls.length;
  await m.onAppStart([C]);
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [103], 'C keeps 103 at the next Home load');
  // A new reminder takes the lowest free id.
  await m.removeStaleReminders([C], [A, C]);
  await m.onTimesChanged([A, C]);
  assert.deepStrictEqual(slots(plugin), slotsAt([A, C], [101, 103]));
});

// The fallback: when the stored records cannot be read (getPending fails or is missing), the ids are
// positions in the list, exactly as before this change, so the reminders after a delete or an earlier
// added time move to other ids. Rewritten on 2026-12-07 (review of #23): a change then removes every
// daily report reminder's notification (101-105), not the slots by position (the next test says why).
// Before, the first removal answered [101, 102, 103] and the second [101, 102].
test('the decision of 2026-12-06: when the stored records cannot be read, the ids are positions, as before, and a change removes every daily notification (the fallback)', async () => {
  for (const broken of ['throws', 'missing']) {
    const plugin = fakePlugin();
    if (broken === 'throws') plugin.getPending = async () => { throw new Error('not readable'); };
    else delete plugin.getPending;
    const m = await load(plugin);
    await m.onAppStart([A, B, C]);
    assert.deepStrictEqual(slots(plugin), slotsOf([A, B, C]), broken);
    for (const id of [101, 102, 103]) plugin.fire(id);
    assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [B, C]), [101, 102, 103, 104, 105], `${broken}: a delete removes every daily one`);
    await m.onTimesChanged([B, C]);
    assert.deepStrictEqual(slots(plugin), slotsOf([B, C]), `${broken}: B and C moved up`);
    assert.deepStrictEqual(plugin.shown(), [], broken);
    for (const id of [101, 102]) plugin.fire(id);
    assert.deepStrictEqual(await m.removeStaleReminders([B, C], [A, B, C]), [101, 102, 103, 104, 105], `${broken}: an earlier time added removes every daily one`);
    await m.onTimesChanged([A, B, C]);
    assert.deepStrictEqual(slots(plugin), slotsOf([A, B, C]), broken);
    assert.deepStrictEqual(plugin.shown(), [], broken);
  }
});

// Review of #23 (2026-12-07): once a delete has moved the ids out of time order, positions name the
// wrong notifications. Before this fix, with the records unreadable, the fallback removed the slot at
// the changed position: an unchanged reminder's notification went, and the changed or deleted one's
// stayed in the shade, where its Send PDF made the old PDF (or a deleted reminder's PDF). Now a change
// with no records removes every daily report reminder's notification, so none that no longer fits stays.
test('the fallback after a delete moved the ids out of time order: a changed or deleted reminder\'s notification never stays', async () => {
  const unreadable = async () => { throw new Error('not readable'); };
  // A, B and C show; A is deleted (records readable), so B keeps 102 and C keeps 103.
  {
    const { plugin, m } = await homeWith([A, B, C]);
    for (const id of [101, 102, 103]) plugin.fire(id);
    assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [B, C]), [101]);
    await m.onTimesChanged([B, C]);
    assert.deepStrictEqual([slots(plugin), plugin.shown()], [slotsAt([B, C], [102, 103]), [102, 103]]);
    // Then the records cannot be read, and C's Theme changes.
    plugin.getPending = unreadable;
    const C2 = { ...C, theme: 'light' };
    assert.deepStrictEqual(await m.removeStaleReminders([B, C], [B, C2]), [101, 102, 103, 104, 105]);
    await m.onReminderPdfChanged([B, C2]);
    assert.deepStrictEqual(plugin.shown(), [], 'C\'s old notification (103, dark) is not in the shade');
    assert.deepStrictEqual(slots(plugin), slotsOf([B, C2]), 'scheduled on positions, as the fallback does');
  }
  // A, B and C show; B is deleted (records readable), so A keeps 101 and C keeps 103.
  {
    const { plugin, m } = await homeWith([A, B, C]);
    for (const id of [101, 102, 103]) plugin.fire(id);
    assert.deepStrictEqual(await m.removeStaleReminders([A, B, C], [A, C]), [102]);
    await m.onTimesChanged([A, C]);
    assert.deepStrictEqual([slots(plugin), plugin.shown()], [slotsAt([A, C], [101, 103]), [101, 103]]);
    // Then the records cannot be read, and C is deleted too.
    plugin.getPending = unreadable;
    assert.deepStrictEqual(await m.removeStaleReminders([A, C], [A]), [101, 102, 103, 104, 105]);
    await m.onTimesChanged([A]);
    assert.deepStrictEqual(plugin.shown(), [], 'the deleted C\'s notification (103) is not in the shade');
    assert.deepStrictEqual(slots(plugin), slotsOf([A]));
  }
});

// Review of #23 (2026-12-07): how idsFor reads the stored records when two of them are at one time.
// Home keeps one reminder per time, so that needs the fallback: a Home load on positions (the records
// could not be read) leaves a reminder's older notification on a higher id, still showing, with its
// record kept and marked cancelled. A reminder then takes the record with its own time, part and
// theme before one with only its time, also when that one has the lower id (the first pass in
// idsFor), so schedule() replaces its notification still showing there and no copy of it stays. And
// only ids 101-105 are the daily report reminders' (storedDaily): a stored record with any other id
// is never taken, even one at a reminder's time with its PDF and Theme.
test('two stored records at one time: a reminder takes the one with its own PDF and Theme; only ids 101-105 are read', async () => {
  const record = (id, r) => ({
    id, title: 'Plannr', body: "Time for today's report.", isExactNotification: false, actionTypeId: 'daily-report',
    schedule: { on: { hour: Number(r.time.slice(0, 2)), minute: Number(r.time.slice(3)) }, allowWhileIdle: true },
    extra: { openTarget: 'overview', part: r.part, theme: r.theme },
  });
  // 102: C's time with the other Theme, still to come. 103: C as it is, cancelled and still showing.
  {
    const plugin = fakePlugin();
    const m = await load(plugin);
    plugin.store.set(102, { n: record(102, { ...C, theme: 'light' }), cancelled: false, alarm: 'wakeup' });
    plugin.store.set(103, { n: record(103, C), cancelled: true, alarm: null });
    plugin.shade.add(103);
    assert.deepStrictEqual(await m.onReminderPdfChanged([C]), { scheduled: true, exact: false });
    assert.deepStrictEqual(scheduled(plugin).map((n) => n.id), [103], 'C takes 103, the record with its own PDF and Theme');
    assert.deepStrictEqual(slots(plugin), slotsAt([C], [103]));
    assert.deepStrictEqual(plugin.shown(), [], 'schedule() replaced C\'s notification on 103: no copy stays');
    assert.ok(!plugin.store.has(102), '102 was cancelled, and it was not showing, so its record is gone');
  }
  // 201, a record with another id, at C's time with C's PDF and Theme: never taken.
  {
    const plugin = fakePlugin();
    const m = await load(plugin);
    plugin.store.set(201, { n: record(201, C), cancelled: false, alarm: 'wakeup' });
    assert.deepStrictEqual(await m.onAppStart([C]), { scheduled: true, exact: false });
    assert.deepStrictEqual(scheduled(plugin).map((n) => n.id), [101], 'C takes the lowest free daily id');
    assert.deepStrictEqual(slots(plugin), slotsOf([C]));
    assert.deepStrictEqual([plugin.store.get(201).n, plugin.store.get(201).cancelled], [record(201, C), false], '201 is left as it was');
  }
});

test('decision 3 on Android: after a change, a showing reminder whose record was cancelled, or whose exactness changed, is scheduled again', async () => {
  // Notifications were off when Home loaded, which cancelled the reminders: a shown one keeps its
  // record, marked cancelled, so getPending() would still list it, but getAll({ state: 'SCHEDULED' })
  // does not. Notifications are allowed again in Android's settings and, back on the same Home page
  // (no Home load in between), a later time is added: 101 is scheduled again too, or it would never
  // come again.
  const { plugin, m } = await homeWith([A]);
  plugin.fire(101);
  plugin.display = 'denied';
  assert.deepStrictEqual(await m.onAppStart([A]), { scheduled: false, reason: 'permission-denied' });
  assert.deepStrictEqual(slots(plugin), []);
  assert.deepStrictEqual(plugin.shown(), [101]);
  plugin.display = 'granted';
  let mark = plugin.calls.length;
  await m.removeStaleReminders([A], [A, B]);
  assert.deepStrictEqual(await m.onTimesChanged([A, B]), { scheduled: true, exact: false });
  assert.deepStrictEqual(since(plugin, mark, 'schedule'), [101, 102]);
  assert.deepStrictEqual(slots(plugin), slotsOf([A, B]));
  assert.deepStrictEqual(plugin.shown(), []);

  // "Alarms & reminders" was allowed (or taken away) since the reminder was scheduled. The alarm
  // itself has to change, and the plugin cannot change an alarm without removing its shown
  // notification (schedule() is the only way).
  const ex = await homeWith([A]);
  ex.plugin.fire(101);
  ex.plugin.exact = 'granted';
  mark = ex.plugin.calls.length;
  assert.deepStrictEqual(await ex.m.onTimesChanged([A]), { scheduled: true, exact: true }); // Home's "Allow on-time reminders"
  assert.deepStrictEqual(since(ex.plugin, mark, 'schedule'), [101]);
  assert.strictEqual(stored(ex.plugin, 101).n.isExactNotification, true);
  assert.deepStrictEqual(ex.plugin.shown(), []);
});

// After a change on Home, the removal before scheduling can fail on a phone (removeShown catches it
// and removes nothing). Then only scheduling the reminder again takes its outdated notification out
// of the shade, so a showing reminder may be left alone only while EVERY field keptShowing compares
// (sameDaily) still matches. Each case below changes one of them for id 101 alone.
// Rewritten on 2026-12-06 for the hour and the minute: ids are kept now, so deleting the first time no
// longer moves the second into 101. An id with an outdated time happens when a new time takes a free
// id whose deleted reminder is still showing and still scheduled: here its removal failed and so did
// scheduling again after the delete (the plugin rejected cancel()).
test('decision 3 on Android: when the removal fails, a reminder that differs only in its hour, minute, PDF or Theme is still scheduled again and leaves the shade', async () => {
  const plain = (time) => rem(time, 'full', 'light');
  const cases = [
    // The first time deleted, then a new time added, which takes the free id 101. With the same PDF
    // and Theme, the time is all that tells the new reminder from the deleted one still on 101.
    { name: 'only the hour differs', before: [plain('08:00'), plain('10:00')], deleted: plain('08:00'), after: [plain('09:00'), plain('10:00')], how: 'add' },
    { name: 'only the minute differs', before: [plain('08:00'), plain('09:00')], deleted: plain('08:00'), after: [plain('08:30'), plain('09:00')], how: 'add' },
    // The first reminder's PDF or Theme changed; 102 is unchanged, so it is left alone.
    { name: 'only the PDF differs', before: [A, B], after: [{ ...A, part: 'full' }, B], how: 'pdf' },
    { name: 'only the Theme differs', before: [A, B], after: [{ ...A, theme: 'light' }, B], how: 'pdf' },
  ];
  for (const c of cases) {
    const { plugin, m } = await homeWith(c.before);
    plugin.fire(101);
    plugin.fire(102);
    plugin.removeDeliveredNotifications = async (o) => { plugin.calls.push(['removeDeliveredNotifications', o]); throw new Error('removal failed'); };
    let before = c.before;
    if (c.how === 'add') {
      const kept = c.before.filter((r) => r !== c.deleted);
      assert.deepStrictEqual(await m.removeStaleReminders(c.before, kept), [], `${c.name}: the deleted one was not removed`);
      const cancel = plugin.cancel;
      plugin.cancel = async () => { throw new Error('cancel failed'); };
      await assert.rejects(m.onTimesChanged(kept), /cancel failed/, `${c.name}: scheduling again after the delete failed`);
      plugin.cancel = cancel;
      assert.deepStrictEqual(slots(plugin), slotsAt(c.before, [101, 102]), `${c.name}: the deleted one is still scheduled on 101`);
      before = kept;
    }
    const mark = plugin.calls.length;
    // What Home does after the save (public/home.html): the removal, which fails, then scheduling.
    assert.deepStrictEqual(await m.removeStaleReminders(before, c.after), [], `${c.name}: nothing was removed`);
    if (c.how === 'pdf') await m.onReminderPdfChanged(c.after); else await m.onTimesChanged(c.after);
    assert.deepStrictEqual(since(plugin, mark, 'schedule'), [101], `${c.name}: 101 is scheduled again`);
    assert.deepStrictEqual(since(plugin, mark, 'cancel'), [101, 103, 104, 105], `${c.name}: cancelled`);
    assert.deepStrictEqual(plugin.shown(), [102], `${c.name}: 101's outdated notification left the shade`);
    assert.deepStrictEqual(slots(plugin), slotsOf(c.after), `${c.name}: what is still to come`);
  }
});

// Every field sameDaily compares, one at a time: 101's stored record differs from what is wanted in
// that field ONLY (as a record scheduled by another build would, or one whose removal failed), and
// nothing is removed first. Then Home makes a change that leaves 101's reminder as it is, on each
// change path: a later time added (onTimesChanged), or the last reminder's Theme changed
// (onReminderPdfChanged). 101 must be scheduled again, as this build schedules it, and leave the
// shade; 102, showing and unchanged, stays.
test('decision 3 on Android: after a change, a showing reminder whose record differs only in its hour, minute, part, theme, tap target, title or body is scheduled again', async () => {
  const D = rem('21:00', 'full', 'light');
  const on = (n, o) => ({ ...n, schedule: { ...n.schedule, on: { ...n.schedule.on, ...o } } });
  const fields = [
    ['the hour', (n) => on(n, { hour: n.schedule.on.hour + 1 })],
    ['the minute', (n) => on(n, { minute: n.schedule.on.minute + 30 })],
    ['the part', (n) => ({ ...n, extra: { ...n.extra, part: 'full' } })], // A is Pie chart
    ['the theme', (n) => ({ ...n, extra: { ...n.extra, theme: 'light' } })], // A is Dark
    ['where a tap goes', (n) => ({ ...n, extra: { ...n.extra, openTarget: 'home' } })],
    ['the title', (n) => ({ ...n, title: 'Plannr reminder' })],
    ['the body', (n) => ({ ...n, body: 'Time for your report.' })],
  ];
  const paths = [
    { how: 'a later time added', after: [A, B, C, D], again: [101, 104], shown: [102, 103], run: (m, l) => m.onTimesChanged(l) },
    { how: 'the last reminder\'s Theme changed', after: [A, B, { ...C, theme: 'light' }], again: [101, 103], shown: [102], run: (m, l) => m.onReminderPdfChanged(l) },
  ];
  for (const [field, change] of fields) {
    for (const p of paths) {
      const name = `${field}, ${p.how}`;
      const { plugin, m } = await homeWith([A, B, C]);
      for (const id of [101, 102, 103]) plugin.fire(id);
      stored(plugin, 101).n = change(stored(plugin, 101).n);
      const mark = plugin.calls.length;
      assert.deepStrictEqual(await p.run(m, p.after), { scheduled: true, exact: false }, name);
      assert.deepStrictEqual(since(plugin, mark, 'schedule'), p.again, `${name}: 101 is scheduled again`);
      assert.deepStrictEqual(plugin.shown(), p.shown, `${name}: 101 left the shade, 102 stayed`);
      assert.deepStrictEqual(slots(plugin), slotsOf(p.after), `${name}: what is still to come`);
      const n = stored(plugin, 101).n;
      assert.deepStrictEqual([n.title, n.body, n.extra.openTarget, hhmm(n.schedule.on)], ['Plannr', "Time for today's report.", 'overview', A.time], `${name}: as this build schedules it`);
    }
  }
});

test('decision 3 on Android: after a change, if the shade or the stored reminders cannot be read, every reminder is scheduled again, as before', async () => {
  for (const broken of ['getDeliveredNotifications', 'getAll']) {
    for (const how of ['times', 'pdf']) {
      const name = `${broken}, ${how}`;
      const { plugin, m } = await homeWith([A, B]);
      plugin.fire(101);
      plugin.fire(102);
      plugin[broken] = async () => { throw new Error('not implemented'); };
      const after = how === 'pdf' ? [A, { ...B, theme: 'dark' }] : [A, B, C];
      const mark = plugin.calls.length;
      await m.removeStaleReminders([A, B], after);
      const result = how === 'pdf' ? await m.onReminderPdfChanged(after) : await m.onTimesChanged(after);
      assert.deepStrictEqual(result, { scheduled: true, exact: false }, name);
      assert.deepStrictEqual(since(plugin, mark, 'cancel'), SLOTS, name);
      assert.deepStrictEqual(since(plugin, mark, 'schedule'), after.map((_, i) => 101 + i), name);
      assert.deepStrictEqual(plugin.shown(), [], name);
      assert.deepStrictEqual(slots(plugin), slotsOf(after), name);
    }
  }
});

// ---- The installed plugin still does what fakePlugin assumes ----
// package.json allows any @capacitor/local-notifications ^8.3.1, and every test above trusts the
// fake. So this reads the installed plugin's Android source (comments taken out, white space made
// one space) and checks each line the fake copies. If one fails, the plugin changed: check what it
// does now, then change the fake, notifications.js and its comments to match, not this test alone.
test('the installed plugin still does what the fake above assumes', () => {
  const LN = path.join(__dirname, '..', 'node_modules', '@capacitor', 'local-notifications');
  const version = JSON.parse(fs.readFileSync(path.join(LN, 'package.json'), 'utf8')).version;
  const kt = (f) => fs.readFileSync(path.join(LN, 'android/src/main/kotlin/com/capacitorjs/plugins/localnotifications', f), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ');
  // The text of a function, from its signature to the next `fun ` (the next function).
  const fn = (src, sig) => {
    const at = src.indexOf(sig);
    assert.ok(at >= 0, `${version}: ${sig} exists`);
    const next = src.indexOf(' fun ', at + sig.length);
    return src.slice(at, next < 0 ? undefined : next);
  };
  const has = (text, s, what) => assert.ok(text.includes(s), `${version}: ${what} (${s})`);
  const manager = kt('LocalNotificationManager.kt');

  // 1. schedule() first removes the shown notification of EVERY id it schedules, before it builds
  //    the notification; removing it is NotificationManagerCompat.cancel(id).
  const schedule = fn(manager, 'fun schedule(call: PluginCall?, localNotifications: List<LocalNotification>)');
  const loop = schedule.indexOf('for (localNotification in localNotifications) {');
  const dismiss = schedule.indexOf('dismissVisibleNotification(id)');
  const build = schedule.indexOf('buildNotification(notificationManager, localNotification, call)');
  assert.ok(loop >= 0 && dismiss > loop && build > dismiss, `${version}: schedule() calls dismissVisibleNotification(id) for each id, before buildNotification`);
  has(fn(manager, 'private fun dismissVisibleNotification(notificationId: Int)'), 'NotificationManagerCompat.from(context).cancel(notificationId)', 'dismissVisibleNotification cancels the shown notification');

  // 2. A daily reminder (an `on` schedule is perpetual) is still to come, for getAll({ state:
  //    'SCHEDULED' }), exactly while it is not cancelled.
  has(fn(manager, 'fun isCurrentlyScheduled(n: LocalNotification)'), 'if (n.schedule?.isPerpetual() == true) return !n.cancelled', 'a perpetual reminder is SCHEDULED while not cancelled');
  has(kt('LocalNotificationSchedule.kt'), 'fun isPerpetual(): Boolean = every != null || on != null || isRepeating()', 'an `on` schedule is perpetual');
  has(fn(kt('LocalNotificationsPlugin.kt'), 'private fun matchesState('), '"SCHEDULED" -> manager.isCurrentlyScheduled(n)', 'getAll SCHEDULED uses isCurrentlyScheduled');

  // 3. cancel(): a shown one keeps its record, marked cancelled; any other record is forgotten.
  const cancel = fn(manager, 'fun cancel(call: PluginCall)');
  has(cancel, 'if (isDelivered) { storage.setCancelled(id.toString(), true) } else { storage.deleteNotification(id.toString()) }', 'cancel() marks a shown one cancelled, forgets the others');
  has(cancel, 'cancelTimerForNotification(id)', 'cancel() stops the alarm');

  // 4. What getAll() answers per record: schedule.on, extra and isExactNotification (and no actionTypeId).
  const list = fn(kt('LocalNotification.kt'), 'fun buildLocalNotificationPendingList(notifications: List<LocalNotification>)');
  for (const s of ['jsSchedule.put("on", schedule.onObj)', 'jsNotification.put("extra", notification.extra)',
    'jsNotification.put("isExactNotification", notification.isExactNotification)', 'jsNotification.put("title", notification.title)',
    'jsNotification.put("body", notification.body)']) has(list, s, 'getAll() answers it');
  assert.ok(!list.includes('actionTypeId'), `${version}: getAll() does not answer actionTypeId`);

  // 5. Why each Home load schedules every reminder again: every notification alerts only once while
  //    it shows, the alarm posts it again under the same id and then sets a follow-up alarm with
  //    AlarmManager.RTC (no wakeup, not while idle), where schedule() sets an RTC_WAKEUP alarm
  //    allowed while idle for a reminder with allowWhileIdle.
  has(fn(manager, 'private fun buildNotification('), 'mBuilder.setOnlyAlertOnce(true)', 'every notification alerts only once while it shows');
  const publisher = kt('TimedNotificationPublisher.kt');
  const receive = fn(publisher, 'override fun onReceive(context: Context, intent: Intent)');
  assert.ok(receive.indexOf('notificationManager.notify(id, notification)') >= 0
    && receive.indexOf('rescheduleNotificationIfNeeded(context, intent, id)') > receive.indexOf('notificationManager.notify(id, notification)'),
  `${version}: the alarm posts the notification under its id, then sets the next one`);
  const followUp = fn(publisher, 'private fun rescheduleNotificationIfNeeded(');
  has(followUp, 'alarmManager.setExact(AlarmManager.RTC, trigger, pendingIntent)', 'the follow-up alarm is RTC');
  has(followUp, 'alarmManager.set(AlarmManager.RTC, trigger, pendingIntent)', 'the follow-up alarm is RTC');
  assert.ok(!/RTC_WAKEUP|AllowWhileIdle/.test(followUp), `${version}: the follow-up alarm does not wake the phone and is not allowed while idle`);
  const exactIfPossible = fn(manager, 'private fun setExactIfPossible(');
  has(exactIfPossible, 'if (schedule.allowWhileIdle()) { alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent) }', 'schedule() sets an exact wakeup alarm allowed while idle');
  has(exactIfPossible, 'if (schedule.allowWhileIdle()) { alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pendingIntent) }', 'or an inexact one');

  // 6. The shade: getDeliveredNotifications answers the ids showing; removeDeliveredNotifications
  //    takes one out by id (no tag) and forgets its record only when nothing is left to come.
  const plugin = kt('LocalNotificationsPlugin.kt');
  const delivered = fn(plugin, 'fun getDeliveredNotifications(call: PluginCall)');
  has(delivered, 'for (notif in notificationManager.activeNotifications)', 'getDeliveredNotifications lists what is showing');
  has(fn(plugin, 'private fun buildDeliveredNotificationJSObject('), 'jsNotif.put("id", notif.id)', 'with its id');
  const remove = fn(plugin, 'fun removeDeliveredNotifications(call: PluginCall)');
  has(remove, 'if (tag == null) { notificationManager.cancel(id) }', 'removeDeliveredNotifications cancels by id');
  has(remove, 'removeFromStorageIfRemovable(id)', 'and forgets the record only if removable');
  has(fn(manager, 'fun isSafeToForget(n: LocalNotification?)'), 'return if (n.schedule?.isPerpetual() == true) n.cancelled else n.isTriggered()', 'a daily record is removable only once cancelled');

  // 7. Where each daily reminder's id comes from (the owner's decision of 2026-12-06): getPending()
  //    answers every stored record, a cancelled one (still showing) too, in the shape getAll() has.
  const pending = fn(plugin, 'fun getPending(call: PluginCall)');
  has(pending, 'val notifications = notificationStorage.getSavedNotifications()', 'getPending reads every stored record');
  has(pending, 'LocalNotification.buildLocalNotificationPendingList(notifications)', 'in the shape getAll() answers');
  const saved = fn(kt('NotificationStorage.kt'), 'fun getSavedNotifications(): List<LocalNotification>');
  assert.ok(!/cancelled|filter/.test(saved), `${version}: getSavedNotifications() leaves no record out`);
});
