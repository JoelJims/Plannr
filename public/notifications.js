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

// One fixed id per slot (max 5 configured times). Cancelling all five every reschedule — whether or
// not that slot is currently used — is simpler than diffing against whatever's actually pending, and
// just as correct: it's how "cancel and reschedule rather than accumulating duplicates" is satisfied.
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

// `reminders`: { time, part, theme } objects or plain "HH:MM" strings (toReminder). Each daily report
// reminder gets the Send PDF button (actionTypeId) and carries its PDF in `extra`, which comes back
// with the tap (the plugin puts the notification's JSON into the button's intent,
// LocalNotificationManager.kt 296-298).
async function scheduleAll(reminders) {
  const exact = await exactAlarmsAllowed();
  await LocalNotifications.schedule({
    notifications: reminders.map(toReminder).map((r, i) => ({
      id: SLOT_IDS[i],
      title: 'Plannr',
      body: "Time for today's report.",
      schedule: { on: toScheduleOn(r.time), allowWhileIdle: true },
      isExactNotification: exact,
      actionTypeId: DAILY_REPORT_ACTION_TYPE,
      extra: { openTarget: 'overview', part: r.part, theme: r.theme },
    })),
  });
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
// type is registered on every start, before anything is scheduled.
export async function onAppStart(times) {
  if (!Capacitor.isNativePlatform()) return;
  await registerActionTypes();
  await LocalNotifications.cancel({ notifications: SLOT_IDS.map((id) => ({ id })) });
  if (!times.length) return { scheduled: false, reason: 'no-times' };
  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted') return { scheduled: false, reason: 'permission-denied' }; // app launch is not the moment to prompt
  const exact = await scheduleAll(times);
  return { scheduled: true, exact };
}

// A reminder's PDF changed on Home: reschedule so its notification carries the new part and theme
// (the plugin keeps what was scheduled). Like a start, this never prompts for permission.
export async function onReminderPdfChanged(reminders) {
  return onAppStart(reminders);
}

// Called from the settings UI whenever the times list changes (an add or a remove). This IS the
// "user first sets a time" moment — permission is requested here if not yet decided. Returns whether
// notifications actually got (re)scheduled, so the UI can show a plain-language degrade message
// rather than silently pretending it worked.
export async function onTimesChanged(times) {
  if (!Capacitor.isNativePlatform()) return { scheduled: false, reason: 'not-native' };
  await LocalNotifications.cancel({ notifications: SLOT_IDS.map((id) => ({ id })) });
  if (!times.length) return { scheduled: false, reason: 'no-times' };
  let perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
  if (perm.display !== 'granted') return { scheduled: false, reason: 'permission-denied' };
  await registerActionTypes(); // before schedule(): the button is built into the notification then
  const exact = await scheduleAll(times);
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
// notification has its slot's id (SLOT_IDS, by position in the list) and carries the PDF of the
// reminder that was in that slot (extra). So a slot is stale when its reminder changed (time, part or
// theme), or when the list no longer reaches it. Removing a time moves every later reminder up a
// slot, and adding an earlier time moves them down, so those slots are stale too. A slot whose
// reminder is the same keeps its notification: a still-correct reminder's notification is never removed.
function staleReminderIds(before, after) {
  const same = (a, b) => a.time === b.time && a.part === b.part && a.theme === b.theme;
  return SLOT_IDS.filter((id, i) => i < before.length
    && !(i < after.length && same(toReminder(before[i]), toReminder(after[i]))));
}

// Home calls this after a saved change to the reminders (an added time, a PDF or Theme change, a
// removed time), before it schedules them again. Never throws, never asks for permission; a no-op
// outside the app.
export async function removeStaleReminders(before, after) {
  if (!Capacitor.isNativePlatform()) return [];
  let ids;
  try { ids = staleReminderIds(before || [], after || []); } catch { return []; }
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
