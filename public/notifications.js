// Phase 6b — local notification scheduling for the daily-report reminder (replaces the Phase 1.3
// deleted email scheduler: no automated sending, just a tap-to-open-Overview reminder).
// Each daily report reminder also has a "Send PDF" button (docs/share-and-reminder-pdf-plan.md,
// sections 2 and 4). It only opens Plannr on Overview, which builds that reminder's PDF and opens
// WhatsApp, the mail app or the share sheet with it; the user taps Send there. Nothing is sent here.
//
// @capacitor/core self-installs a JS-only `window.Capacitor` fallback when no native bridge is
// present (confirmed by reading its source — createCapacitor() runs unconditionally at import time),
// so importing this module is always safe: Capacitor.isNativePlatform() is simply false under
// server.js/local-server.js, and every exported function below is a deliberate no-op there. Nothing
// here ever touches money, local-api.js's handlers, or backup-crypto.js.
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

// The daily report reminders' ids (max 5 configured times). Each reminder keeps its id for as long as
// it exists (the owner's decision of 2026-12-06, idsFor below). Every reschedule cancels all five
// ids (whether or not one is used) and schedules the reminders again, so reminders never pile up as
// duplicates; except, after a change on Home, a reminder that is showing in the notification shade
// and still scheduled exactly as wanted, which is left alone so its notification stays (decision 3,
// keptShowing below). Each Home load schedules every reminder again.
const SLOT_IDS = [101, 102, 103, 104, 105];

// Phase 15 — the backup-overdue reminder. A single fixed id, well clear of SLOT_IDS above.
const BACKUP_REMINDER_ID = 201;

function toScheduleOn(hhmm) {
  const [hour, minute] = hhmm.split(':').map(Number);
  return { hour, minute }; // hour+minute with no day/month = repeats daily (Capacitor's cron-like `on`)
}

// The PDF a reminder is for: { time, part, theme } from GET /api/notification-times, or a plain
// "HH:MM" (the older shape), which is the Full, Light PDF. part and theme as /api/overview/pdf takes them.
const PDF_PARTS = ['full', 'pie', 'table', 'ledger'];
const PDF_THEMES = ['light', 'dark'];
function toReminder(r) {
  if (typeof r === 'string') return { time: r, part: 'full', theme: 'light' };
  return {
    time: r.time,
    part: PDF_PARTS.includes(r.part) ? r.part : 'full',
    theme: PDF_THEMES.includes(r.theme) ? r.theme : 'light',
  };
}
const sameReminder = (a, b) => a.time === b.time && a.part === b.part && a.theme === b.theme;

// The owner's decision of 2026-12-06: deleting a reminder clears only THAT reminder's notification.
// So each daily report reminder keeps its notification id (101-105) for as long as it exists: when
// the list changes, a reminder that is still there keeps the id it has now, a new reminder takes the
// lowest free id, and a deleted reminder frees its id. (Ids by position moved every later reminder
// to another id when an earlier one was deleted or added, so their shown notifications went too.)
// Where the ids come from: the plugin's own stored records. @capacitor/local-notifications 8.3.1
// keeps one record per scheduled notification (its id, schedule.on and extra, where each daily
// reminder carries its part and theme) until it is cancelled and no longer showing
// (LocalNotificationManager.kt 380-400, NotificationDismissReceiver.kt 13-23). getPending() answers
// every stored record, a cancelled one that is still showing too (LocalNotificationsPlugin.kt
// 210-214, NotificationStorage.kt 30-44), so every daily notification in the shade has its record
// there. So no database or backup format change is needed, and the ids survive a phone restart with
// the records. Answers [{ id, time, part, theme }] for ids 101-105, or null when the records cannot
// be read (a native side without getPending, or a rejection).
async function storedDaily() {
  try {
    const list = (await LocalNotifications.getPending()).notifications || [];
    return list.filter((n) => n && SLOT_IDS.includes(n.id)).sort((a, b) => a.id - b.id).map((n) => {
      const on = (n.schedule && n.schedule.on) || {};
      const extra = n.extra || {};
      const time = `${String(on.hour).padStart(2, '0')}:${String(on.minute).padStart(2, '0')}`;
      return { id: n.id, ...toReminder({ time, part: extra.part, theme: extra.theme }) };
    });
  } catch { return null; }
}

// Each reminder's id, in list order. A reminder takes the id of the stored record with the same time,
// part and theme; else (its PDF or Theme was changed) the one with the same time (Home keeps one
// reminder per time); else (a new reminder) the lowest id no other reminder has. With no records
// (null: they cannot be read), the ids are positions in the list sorted by time, as before this change.
function idsFor(list, records) {
  const reminders = list.map(toReminder);
  if (!records) return reminders.map((_, i) => SLOT_IDS[i]);
  const ids = reminders.map(() => undefined);
  const taken = new Set();
  const take = (match) => reminders.forEach((r, i) => {
    if (ids[i] !== undefined) return;
    const rec = records.find((x) => !taken.has(x.id) && match(x, r));
    if (rec) { ids[i] = rec.id; taken.add(rec.id); }
  });
  take(sameReminder);
  take((x, r) => x.time === r.time);
  reminders.forEach((r, i) => {
    if (ids[i] !== undefined) return;
    ids[i] = SLOT_IDS.find((id) => !taken.has(id));
    taken.add(ids[i]);
  });
  return ids;
}

// The daily report reminders' one button. @capacitor/local-notifications 8.3.1, Android source
// (node_modules/@capacitor/local-notifications/android/src/main/kotlin/.../localnotifications/):
// - The buttons are built into the notification when it is SCHEDULED, from the action types stored
//   at that moment (LocalNotificationManager.kt 250-252, createActionIntents); the built Notification
//   is what the alarm later shows (TimedNotificationPublisher.kt 24-41). So the type is registered
//   before every schedule() below; a reminder scheduled without it has no button until rescheduled.
// - registerActionTypes writes the type to SharedPreferences (LocalNotificationsPlugin.kt 217-222,
//   NotificationStorage.kt 104-117), and each scheduled notification's JSON, actionTypeId included,
//   is stored too (NotificationStorage.kt 14-23, LocalNotification.kt 155-160). After a phone
//   restart the boot receiver rebuilds every stored notification from that JSON with the stored
//   types (LocalNotificationRestoreReceiver.kt 16-22 and 59-61), so the button survives a restart.
//   Registering again on every app start (onAppStart) keeps the stored type current anyway.
// - On Android each button opens the app (PendingIntent.getActivity, LocalNotificationManager.kt
//   255) with the action id; a tap on the notification body has the id 'tap' (line 511).
const DAILY_REPORT_ACTION_TYPE = 'daily-report';
const SEND_PDF_ACTION = 'send-pdf';
const ACTION_TYPES = [{ id: DAILY_REPORT_ACTION_TYPE, actions: [{ id: SEND_PDF_ACTION, title: 'Send PDF' }] }];
async function registerActionTypes() {
  // Without it the reminders still come and open Overview, only without the button.
  try { await LocalNotifications.registerActionTypes({ types: ACTION_TYPES }); } catch { /* not available */ }
}

// Exact alarms only when Android already allows them. Every schedule() call sets isExactNotification
// explicitly because its default (true) makes @capacitor/local-notifications 8.3+ open Android's
// "Alarms & reminders" settings screen whenever exact alarms are not allowed, which is the default
// on Android 14+. Found on the emulator (Phase 2, Step 9): the screen opened on every app start.
// Plannr opens it only when the user taps "Allow on-time reminders" on Home (openExactAlarmSetting
// below). Without the permission a reminder is an inexact alarm: Android may deliver it late (on the
// emulator a reminder due in 2 minutes had not arrived 2 minutes after its time).
async function exactAlarmsAllowed() {
  try { return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted'; }
  catch { return false; }
}

// Only ever called from a button the user taps (Home → "Allow on-time reminders"); the caller then
// reschedules with onTimesChanged() so the reminders pick up the new permission.
export async function openExactAlarmSetting() {
  if (!Capacitor.isNativePlatform()) return false;
  try { await LocalNotifications.changeExactNotificationSetting(); } catch { /* the screen may not exist on this phone */ }
  return exactAlarmsAllowed();
}

// Cancels the given ids (none: no call, as the plugin refuses an empty list, LocalNotification.kt
// 210-213). cancel() stops what is still to come; a shown notification stays in the shade.
async function cancelSlots(ids) {
  if (ids.length) await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
}

// The owner's decision 3 (2026-11-29): a reminder that did not change keeps its notification in the
// shade. But @capacitor/local-notifications 8.3.1's schedule() first removes the shown notification
// of EVERY id it schedules (android/src/main/kotlin/.../localnotifications/LocalNotificationManager.kt
// 135-143; dismissVisibleNotification, 435-437, is NotificationManagerCompat.cancel(id)), and
// cancel() stops that reminder's alarm. Found on the emulator on 2026-12-04: a Theme change, and
// opening Home, took an unchanged reminder's notification out of the shade. So after a change on
// Home (onTimesChanged, onReminderPdfChanged) the reminders that are showing AND still scheduled
// exactly as wanted are left alone (neither cancelled nor scheduled again); this answers their ids.
// A Home load (onAppStart) does not use it: it schedules every reminder again (onAppStart says why).
// So a reminder kept here runs on the plugin's follow-up alarm (the one its last fire set:
// AlarmManager.RTC, no wakeup, not while idle; TimedNotificationPublisher.kt 62-73) only until the
// next Home load, which sets the alarm schedule() sets; so is every reminder that fired since it
// was last scheduled, kept by a change or with no change at all.
// - Showing: getDeliveredNotifications(), the ids in the shade (LocalNotificationsPlugin.kt 231-240).
// - Still scheduled: getAll({ state: 'SCHEDULED' }) (LocalNotificationsPlugin.kt 305-335). A daily
//   reminder that cancel() kept because it was showing is marked cancelled and is not in it
//   (LocalNotificationManager.kt 451-454); getPending() would still list it. Each entry has id,
//   title, body, schedule.on, extra and isExactNotification (LocalNotification.kt 224-255), not
//   actionTypeId: the Send PDF button came in the same change as part and theme in extra, so a
//   reminder scheduled before it differs in extra and is scheduled again (and gets the button). A
//   later change to what a reminder shows that getAll() cannot see (its buttons, say) reaches a
//   showing reminder at the next Home load (the first one after the update), not at a change.
// - Exactly as wanted: the same time, title, body, extra and isExactNotification. A different
//   isExactNotification means "Alarms & reminders" was allowed or taken away since it was last
//   scheduled (Android drops the exact alarms when it is taken away), so after a change that
//   reminder is scheduled again even while showing, as the plugin cannot set an alarm without
//   removing the notification. Taken away and allowed again with no Home load in between, it
//   matches again although Android dropped its exact alarm: a reminder kept then may have no alarm
//   until the next Home load schedules it again (a fresh start of Plannr loads Home).
// After a change, a reminder that is not showing is scheduled again as before. If the shade or the
// records cannot be read, none is kept (the fallback): every reminder is scheduled again, as before,
// and the shown ones leave the shade.
function sameDaily(record, n) {
  if (!record) return false;
  const on = (record.schedule && record.schedule.on) || {};
  const extra = record.extra || {};
  return record.title === n.title && record.body === n.body
    && on.hour === n.schedule.on.hour && on.minute === n.schedule.on.minute
    && extra.openTarget === n.extra.openTarget && extra.part === n.extra.part && extra.theme === n.extra.theme
    && record.isExactNotification === n.isExactNotification;
}
async function keptShowing(wanted) {
  try {
    const shown = new Set(((await LocalNotifications.getDeliveredNotifications()).notifications || []).map((n) => n.id));
    if (!wanted.some((n) => shown.has(n.id))) return new Set();
    const records = new Map(((await LocalNotifications.getAll({ state: 'SCHEDULED' })).notifications || []).map((n) => [n.id, n]));
    return new Set(wanted.filter((n) => shown.has(n.id) && sameDaily(records.get(n.id), n)).map((n) => n.id));
  } catch { return new Set(); }
}

// `reminders`: { time, part, theme } objects or plain "HH:MM" strings (toReminder). Each daily report
// reminder gets the Send PDF button (actionTypeId) and carries its PDF in `extra`, which comes back
// with the tap (the plugin puts the notification's JSON into the button's intent,
// LocalNotificationManager.kt 296-298). Each reminder is scheduled on the id it already has (idsFor,
// from the stored records read before anything is cancelled). Every id is cancelled and the reminders
// are scheduled again; with `keepShowing` (after a change on Home), except the ones keptShowing
// leaves alone.
async function scheduleAll(reminders, { keepShowing = false } = {}) {
  const exact = await exactAlarmsAllowed();
  const ids = idsFor(reminders, await storedDaily());
  const wanted = reminders.map(toReminder).map((r, i) => ({
    id: ids[i],
    title: 'Plannr',
    body: "Time for today's report.",
    schedule: { on: toScheduleOn(r.time), allowWhileIdle: true },
    isExactNotification: exact,
    actionTypeId: DAILY_REPORT_ACTION_TYPE,
    extra: { openTarget: 'overview', part: r.part, theme: r.theme },
  }));
  const kept = keepShowing ? await keptShowing(wanted) : new Set();
  await cancelSlots(SLOT_IDS.filter((id) => !kept.has(id)));
  const again = wanted.filter((n) => !kept.has(n.id));
  if (again.length) await LocalNotifications.schedule({ notifications: again });
  return exact;
}

// Where a tap goes. A tap on a notification opens whatever page it's about — Overview for the
// daily-report reminders, Data Backup for the backup-overdue one (Phase 15) — via the
// `extra.openTarget` every schedule() call sets. "Send PDF" on a daily report reminder opens Overview
// with ?send=1 and that reminder's part and theme; Overview then builds the PDF and opens the app it
// goes to (overview.html). Overview without ?send builds nothing, as before.
function pageForAction(action) {
  const extra = (action && action.notification && action.notification.extra) || {};
  if (extra.openTarget === 'data-backup') return '/data-backup.html';
  if (action && action.actionId === SEND_PDF_ACTION) {
    const r = toReminder({ part: extra.part, theme: extra.theme });
    return `/overview.html?send=1&part=${r.part}&theme=${r.theme}`;
  }
  return '/overview.html';
}

// Registered once, unconditionally, as this module loads — a no-op add on a plugin whose native side
// doesn't exist outside a real Capacitor WebView. local-bootstrap.js imports this module first on
// every page, Home included (index.html, where the app starts, adds no listener and goes to Home).
// When a tap starts the app (it was closed), the plugin keeps the tap until a listener is added:
// Capacitor's BridgeActivity hands the start intent to the plugin (BridgeActivity.java 51 ->
// Bridge.java 1312-1315 -> LocalNotificationsPlugin.kt 53-62, which notifies with
// retainUntilConsumed = true, line 60); with no listener yet the event is kept (Plugin.java 665-680)
// and given to the first listener added (Plugin.java 631-641 and 716-727). Page loads clear the
// listeners (Bridge.java 576-580, BridgeWebViewClient.java 64) but not a kept event, so it reaches
// this listener on Home. (@capacitor/android 8.6.2, capacitor/src/main/java/com/getcapacitor/.)
// BridgeActivity hands over the start intent on EVERY onCreate (lines 22-42), also when Android only
// recreates the activity (Plannr killed while you are in WhatsApp, a font-size change, "Don't keep
// activities") or reopens it from Recents; getIntent() is then still the old tap, and the same Send PDF
// would run again. MainActivity.java puts a plain launcher intent in its place first: one tap, one run.
if (Capacitor.isNativePlatform()) {
  LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    location.href = pageForAction(action);
  });
}

// Called on app start with whatever times are already saved. Never prompts for permission — only
// re-applies it if already granted from an earlier "set a time" action. Silent no-op otherwise (and
// entirely outside a native WebView), so this is always safe to call unconditionally on every load.
// Returns the same shape as onTimesChanged() (undefined outside the app), so Home can show its
// "Allow on-time reminders" button for times saved before exact alarms were handled this way.
// `times`: the reminders, { time, part, theme } or plain "HH:MM" (toReminder). The Send PDF action
// type is registered on every start, before anything is scheduled. Every id is cancelled and every
// reminder scheduled again on the id it has (idsFor: a Home load reads the stored records for the
// ids, never the shade), a reminder showing in the shade too, which takes it out of the shade
// (the plugin's schedule() does, as the comment above keptShowing says). That is what makes the next
// reminder after a Home load alert and wake the phone: the plugin builds each reminder with
// setOnlyAlertOnce(true) (LocalNotificationManager.kt 199) and each day's alarm posts it again under
// the same id (TimedNotificationPublisher.kt 41), so while it stays in the shade a later day's
// reminder comes with no sound, vibration or heads-up; and the alarm the plugin sets after each fire
// (TimedNotificationPublisher.kt 62-73, AlarmManager.RTC) does not wake the phone and is not allowed
// while it is idle, where schedule() sets an RTC_WAKEUP alarm allowed while idle
// (LocalNotificationManager.kt 361-372). Scheduling everything again also sets again any alarm
// Android dropped. A Home load gives every reminder the wakeup alarm again; a change gives it only to
// the reminders it schedules again. So with no Home load between two fires, the second runs on the
// follow-up alarm, and is silent if the first still shows: with no change at all (as before this
// branch) and after a change that kept it (the CHANGELOG's known limit).
export async function onAppStart(times) {
  return reapply(times, { keepShowing: false });
}

// A reminder's PDF changed on Home: reschedule so its notification carries the new part and theme
// (the plugin keeps what was scheduled). Like a start, this never prompts for permission. A change:
// a reminder showing in the shade that is unchanged keeps its notification (keptShowing).
export async function onReminderPdfChanged(reminders) {
  return reapply(reminders, { keepShowing: true });
}

// onAppStart and onReminderPdfChanged: never prompts for permission (app launch is not the moment
// to prompt). Undefined outside the app.
async function reapply(times, { keepShowing }) {
  if (!Capacitor.isNativePlatform()) return;
  await registerActionTypes();
  if (!times.length) { await cancelSlots(SLOT_IDS); return { scheduled: false, reason: 'no-times' }; }
  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted') { await cancelSlots(SLOT_IDS); return { scheduled: false, reason: 'permission-denied' }; }
  const exact = await scheduleAll(times, { keepShowing });
  return { scheduled: true, exact };
}

// Called from the settings UI whenever the times list changes (an add or a remove). This IS the
// "user first sets a time" moment — permission is requested here if not yet decided. Returns whether
// notifications actually got (re)scheduled, so the UI can show a plain-language degrade message
// rather than silently pretending it worked. A change: a reminder showing in the shade that is
// unchanged keeps its notification (keptShowing).
export async function onTimesChanged(times) {
  if (!Capacitor.isNativePlatform()) return { scheduled: false, reason: 'not-native' };
  if (!times.length) { await cancelSlots(SLOT_IDS); return { scheduled: false, reason: 'no-times' }; }
  let perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
  if (perm.display !== 'granted') { await cancelSlots(SLOT_IDS); return { scheduled: false, reason: 'permission-denied' }; }
  await registerActionTypes(); // before schedule(): the button is built into the notification then
  const exact = await scheduleAll(times, { keepShowing: true });
  return { scheduled: true, exact }; // exact: false -> Home offers "Allow on-time reminders"
}

// The owner's decision 3 (2026-11-29): a notification already in the notification shade that no
// longer fits is removed by itself. @capacitor/local-notifications 8.3.1, Android source
// (node_modules/@capacitor/local-notifications/android/src/main/kotlin/.../localnotifications/):
// - cancel() does not do it: it stops the alarm, and a notification already shown keeps its record,
//   marked cancelled, and stays in the shade (LocalNotificationManager.kt 380-400).
// - removeDeliveredNotifications({ notifications }) does (LocalNotificationsPlugin.kt 363-392): for
//   each entry Android reads only `id` and `tag` (lines 375-376; an entry without an id is skipped)
//   and calls NotificationManager.cancel(id), or cancel(tag, id) when there is a tag (377-381).
//   The plugin shows every notification with notify(id, ...) and no tag (LocalNotificationManager.kt
//   234, TimedNotificationPublisher.kt 41), so { id } is all Android needs. (The TypeScript type,
//   dist/esm/definitions.d.ts 130 and 1051-1078, also lists title and body; Android never reads them.)
// - It then forgets the stored record only when nothing is left to come (line 382,
//   removeFromStorageIfRemovable, 439-444, and LocalNotificationManager.isSafeToForget, 525-528), so
//   a daily reminder that is still scheduled keeps coming.
// It asks for no permission. A failure (a native side without the method, or a rejection) is caught
// here and changes nothing else: the reminder is still saved, the backup still made, and the page
// says so as before. Answers the ids it removed ([] when nothing was removed).
async function removeShown(ids) {
  if (!ids.length) return [];
  try {
    await LocalNotifications.removeDeliveredNotifications({ notifications: ids.map((id) => ({ id })) });
    return ids;
  } catch { return []; }
}

// Which daily report reminders' shown notifications no longer fit after Home changed the list from
// `before` to `after` (both as GET /api/notification-times answers them, sorted by time). A shown
// notification carries the PDF of its reminder (extra), and each reminder keeps its id (idsFor). So
// the stale ids are those of the reminders in `before` that are not in `after` as they were: a
// deleted reminder, or one whose time, part or theme changed. Adding a time makes none stale. Every
// other reminder keeps its notification: it is not removed here, and scheduling the reminders again
// afterwards leaves it alone too (keptShowing, which also says when it does not), until the next Home
// load schedules every reminder again. The ids of `before` come from the stored records (they still
// hold `before`: nothing is scheduled again yet). If the records cannot be read (the fallback), no
// reminder's id is known: once a delete or an added time has moved the ids out of time order,
// positions would name an unchanged reminder's notification and miss the changed one, whose Send PDF
// would then make the old PDF (review of #23, 2026-12-07). So every daily report reminder's
// notification is removed (101-105): none that no longer fits can stay.
async function staleReminderIds(before, after) {
  const b = before.map(toReminder);
  const a = after.map(toReminder);
  const byPosition = SLOT_IDS.filter((id, i) => i < b.length && !(i < a.length && sameReminder(b[i], a[i])));
  if (!byPosition.length) return []; // the same list, or only times added at the end: nothing to read
  const records = await storedDaily();
  if (!records) return [...SLOT_IDS];
  const ids = idsFor(b, records);
  return ids.filter((id, i) => !a.some((r) => sameReminder(r, b[i])));
}

// Home calls this after a saved change to the reminders (an added time, a PDF or Theme change, a
// removed time), before it schedules them again. Never throws, never asks for permission; a no-op
// outside the app.
export async function removeStaleReminders(before, after) {
  if (!Capacitor.isNativePlatform()) return [];
  let ids;
  try { ids = await staleReminderIds(before || [], after || []); } catch { return []; }
  return removeShown(ids);
}

// Data Backup calls this once a backup is made (the JSON backup, the encrypted backup, and the
// automatic safety backups that record a backup), so the backup reminder in the shade goes. Never
// throws, never asks for permission; a no-op outside the app.
export async function clearBackupReminder() {
  if (!Capacitor.isNativePlatform()) return [];
  return removeShown([BACKUP_REMINDER_ID]);
}

// Phase 15 — called on app start with the current overdue state (home.html computes it from
// /api/backup/reminder). `daysSince` is null when not overdue (reminder off, or last export within
// the configured window) — cancel, remove the one already shown (decision 3: cancel alone leaves it
// in the shade), and stop. Otherwise the literal string 'never' or a day count: the new one is shown
// in the old one's place (the same id).
// Same rule as onAppStart above: launch is never the moment to prompt for permission — only fires if
// already granted from an earlier "set a time" action; the in-app banner is the fallback otherwise.
export async function checkBackupReminder(daysSince) {
  if (!Capacitor.isNativePlatform()) return;
  await LocalNotifications.cancel({ notifications: [{ id: BACKUP_REMINDER_ID }] });
  if (daysSince == null) { await removeShown([BACKUP_REMINDER_ID]); return; }
  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted') return;
  const body = daysSince === 'never'
    ? 'You have never backed up. Export one to keep your ledger safe.'
    : `Your last backup was ${daysSince} day${daysSince === 1 ? '' : 's'} ago. Export one to keep your ledger safe.`;
  await LocalNotifications.schedule({
    // Shown now (no schedule), so no alarm is involved; false stops the plugin's settings-screen prompt.
    notifications: [{ id: BACKUP_REMINDER_ID, title: 'Plannr', body: 'Plannr — ' + body, isExactNotification: false, extra: { openTarget: 'data-backup' } }],
  });
}
