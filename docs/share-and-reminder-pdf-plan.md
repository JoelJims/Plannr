# Plan: send the PDF to WhatsApp or email, from Overview and from a reminder

Status: **built, and merged into `main` on 2026-11-29. Nothing is ever sent without your tap.**
Part 1, the Overview's Send buttons, was built on 2026-11-25 (branch `ws2-c-share`, pull request
#13, merged into `main` on 2026-11-29 as `842381d`). Part 2, the reminder data, the PDF per
reminder and the reminder's **Send PDF**, was built on 2026-11-28 (branch `ws4-d-remind-send`,
built on part 1; pull request #22, merged into `main` on 2026-11-29 as `0f935ad`). Not released.
Written 2026-11-15; plugin versions and the notification action support re-checked on 2026-11-22
against the installed packages (section 7).

Left:
- **Step 8, the emulator run** of the new checks (check 10 in `docs/PHONE-TEST-CHECKLIST.md`,
  written on 2026-11-28): run by the orchestrator after this build; not done yet.
- **The real phone**, by the owner (section 9 and check 10): WhatsApp and Gmail open with the PDF
  attached, and the reminder's Send PDF works with Plannr open, swiped away and after a restart.
  An APK built from a branch never goes on the phone that holds the real data. Both parts are in
  `main`, so there check 10 runs with the APK under test of the owner's phone round (a fresh build
  from `main` right after pull request #23 is merged; 10.13 needs #23), after its backups,
  certificate check and `adb -d install -r`: after C1, inside check 4's part for the phone that
  holds the real data. Anywhere else it runs on the emulator (before A3 or after D, never between
  them) or a test device, with test data.
- **The owner's confirmation** of the choices made in the build (section 10, under Decided in the
  build). The range (all transactions) was confirmed on 2026-11-29 and is now under Decided.
- **Step 9, desktop**, later: only after Phase 4 step 4.2 exists (section 6).
- **Planned: native reminder scheduling** (section 11), so that every day's reminder wakes the
  phone and alerts with no Home load in between. Not started: on 2026-12-06 the owner accepted the
  follow-up-alarm limit for now.

Built on 2026-11-25:
- Settings: `GET/PUT /api/share-settings`. They live in `core/routes/notification-times.js` (not a new
  `core/routes/share-settings.js`), because both hosts already register that file. `share_email_to`
  is in `CONTACT_SETTINGS_KEYS`. Tests: `test/ws2c-share-settings.test.js` (both passes).
- Home: the "Sending PDFs" settings. Test: `npm run test:share-settings`.
- `@capawesome/capacitor-mail-composer` pinned to exactly `0.2.2`, in `sync-public-modules.js` and the
  import maps of `overview.html` and `home.html`. Test: `test/ws2c-mail-composer.test.js`.
- `ShareToPlugin.java` (WhatsApp, then WhatsApp Business; "not-installed" otherwise), registered in
  `MainActivity.java`, with `<queries>` in the manifest. Test: `test/ws2c-share-to-plugin.test.js`.

- `public/share-pdf.js`: the Overview's share-sheet path, moved out of `overview.html` unchanged.
  Test: `test/share-sheet.test.js`.
- Overview: **Send to WhatsApp** and **Send by email** next to **Download PDF**, in the app only. In a
  plain browser they are hidden and Download PDF works as before. The target in the "Sending PDFs"
  settings is the filled (primary) button; "Ask each time" shows both the same.
  - WhatsApp opens through `ShareTo`, the mail app through `MailComposer` (To and Subject from the
    settings, `{date}` filled in with the phone's date), with the PDF attached. You tap Send there.
  - The PDF's file name (`plannr-overview-<part>-<date>.pdf`, from Download PDF and both Send
    buttons) uses the phone's own date too, so it always matches the subject's `{date}` (owner's
    decision, 2026-11-28). It used to use the UTC date, so between midnight and 05:30 in India the
    file was named for the day before. One helper, `core/local-date.js`, gives both dates. Tests:
    `test/ws2c-pdf-file-name.test.js`, and the India check in `npm run test:share-pdf`.
  - WhatsApp or a mail app missing, or its plugin failing: the share sheet opens and the page says
    why (for example "WhatsApp is not installed, so the share sheet opened instead.").
  - Offline: the PDF is still made and handed over, with a short note that the app will send it
    when the phone is back online (section 5). On a phone the note needs Android's network-state
    permission (`ACCESS_NETWORK_STATE`): without it the WebView never reports offline, so no note
    shows (found on the emulator on 2026-11-28). The app requests it since `f417ab6` (on
    `ws2-c-share`, and in `ws4-d-remind-send` through its merge of `ws2-c-share`). An emulator
    re-check on 2026-11-28, with the permission, showed the note in airplane mode and no note when
    online.
  - Tests: `test/ws2c-share-pdf.test.js`, and `npm run test:share-pdf` (`test-ui/ws2c-share.js`,
    recording stand-ins for the plugins, on a 320 px phone profile and in a plain browser).
  - Emulator (debug build, 2026-11-25): no WhatsApp, so `ShareTo` answered "not-installed", the share
    sheet opened with the PDF, and after BACK the page showed the reason. Gmail is installed (no
    account), so `canComposeMail` answered true and Gmail opened; after BACK the page said the mail
    app opened. Nothing was sent. The fallback for no mail app is covered by the UI suite only.
  - Still for the owner on the real phone (section 9): WhatsApp and Gmail open with the PDF attached.

Built on 2026-11-28 (build steps 2 and 7, and the per-reminder row of section 3):
- **Reminder data (step 2).** `daily_report_times` holds a list of `{ time, part, theme }`: part
  `full`, `pie`, `table` or `ledger`, theme `light` or `dark`, as `/api/overview/pdf` takes them. A
  plain `"HH:MM"` reads as Full and Light, so old settings and old JSON backups work with no
  migration; reading the stored row turns an unknown part or theme into the default.
  `GET /api/notification-times` answers `{ times, reminders }` (`times` as before); `PUT` takes
  `{ reminders }` or the older `{ times }` and refuses an unknown part or theme with a 400 and a
  plain message. One copy for both hosts, in `core/routes/notification-times.js`. Test:
  `test/ws4d-reminder-pdf.test.js` (both passes). A build without this change reads the new list
  as no reminders, so once a reminder is saved in it there is no going back to older builds: the
  owner accepted this one-way change on 2026-11-29 (decision 1).
- **Home: a PDF per reminder.** Next to a new reminder's time, **PDF** (Whole overview, Pie chart,
  Transaction table, Spending by Ledger) and **Theme** (Light, Dark), Whole overview and Light by
  default. Each listed reminder has its own copy of both, saved as soon as it changes ("Saved."),
  and the reminders are scheduled again with it (`onReminderPdfChanged`, which never asks for
  permission). Test: `npm run test:share-settings`.
- **The notification (step 7, `public/notifications.js`).** An action type `daily-report` with one
  action, `send-pdf`, titled **Send PDF**, registered on every app start and before every
  schedule. The daily report reminders, ids 101–105, get `actionTypeId` and
  `extra: { openTarget: 'overview', part, theme }`; the backup reminder (id 201) gets no action
  type (its `extra` only says to open Data Backup).
  **Send PDF** opens `/overview.html?send=1&part=<part>&theme=<theme>`; a tap on the reminder
  itself opens `/overview.html`, which builds nothing. With Plannr closed, the plugin keeps the tap
  until Home's listener is added; after a restart, Android's restore keeps `actionTypeId`, `extra`
  and the stored action type. Both were checked in the plugins' Android source only (the files
  and lines are in the comments of `public/notifications.js`). Test: `test/notifications.test.js`.
  One tap runs once (found in review, 2026-11-28): Capacitor hands the intent that started the app
  to the plugins on every start of its screen, also when Android only rebuilds it (Plannr killed
  in the background while WhatsApp or the mail app is open, a font-size change, the developer
  option Don't keep activities) or reopens it from the recent apps, so the same Send PDF would run again.
  `android/app/src/main/java/com/plannr/app/MainActivity.java` puts a plain launcher intent in its
  place first; a new tap still arrives. Checked in the source and by `test/notifications.test.js`;
  phone check 10.12 tries it.
- **Overview (step 7).** It reads `?send`, `part` and `theme` and takes them out of the address
  before anything else, so a reload or Back sends nothing again. It builds that part and theme for
  all transactions (the range Overview opens with), with no Light or Dark question, and
  `sendPdfToTarget` in `public/share-pdf.js` follows "Send PDFs to": WhatsApp, the mail app with
  the saved recipients and subject, or (Ask each time, or settings that cannot be read) the share
  sheet, with the Send buttons' fallbacks and offline note. If the PDF cannot be made, the page
  says "Couldn't make the PDF, so nothing was sent. Try again from Overview." with the reason, and
  nothing is written, shared or composed. In a plain browser `?send` only shows a short note. Test:
  `npm run test:remind-send` (`test-ui/ws4d-remind-send.js`).

**Decided by the owner on 2026-11-22:** the **Send PDF** action goes on the existing daily report
reminders (ids 101–105). A payment-due reminder is a separate, later feature and is not part of
this plan (section 2).

## 1. What exists today

As written on 2026-11-15, before the build. What has been built since is listed at the top.

| Feature | State | Where |
|---|---|---|
| PDF to WhatsApp | Partial | `public/overview.html` → `downloadPdf()` builds the PDF (`/api/overview/pdf`, the `@capgo/capacitor-pdf-generator` plugin), writes it to the app's cache folder and opens Android's share sheet (`Share.share`, title "Share report"). You pick WhatsApp in the sheet yourself. |
| PDF to email with recipient, subject, attachment | Partial | The same share sheet can hand the PDF to Gmail, but `@capacitor/share` 8.0.3 has no recipient field (its options are `title`, `text`, `url`, `files`, `dialogTitle`), so the recipient is never filled in. |
| A reminder with a "Send PDF" button | Missing | `public/notifications.js` schedules up to 5 daily reminders (ids 101–105, "Time for today's report.") and one backup-overdue reminder (id 201). Tapping one opens Overview or Data Backup. No action buttons. |

How reminders work now: Home saves up to 5 times through `GET/PUT /api/notification-times` (settings key
`daily_report_times`). `notifications.js` schedules them on the device with
`@capacitor/local-notifications` 8.3.1: daily, exact alarms only when Android allows them ("Allow
on-time reminders" button). Nothing uses the network.

## 2. What Android allows, and what it does not

- **Allowed:** a notification with action buttons. In `@capacitor/local-notifications` an action is
  registered with `registerActionTypes()` and attached with `actionTypeId`. On Android each button is
  a `PendingIntent.getActivity(...)` (see the plugin's `LocalNotificationManager.kt`), so tapping it
  **opens Plannr** and fires `localNotificationActionPerformed` with the button's `actionId`.
- **Allowed:** once Plannr is open because you tapped, it may build the PDF and open WhatsApp or the
  mail app with the file attached. That is a user-started action, so Android's limits on starting
  screens from the background do not apply.
- **Not allowed: fully automatic sending.** No app can send a WhatsApp message or an email on your
  behalf without you tapping Send. WhatsApp offers that only through its Business API, which is an
  online server service. That would break offline-first, so it is out of scope. The best Plannr can
  do is two taps: the reminder's **Send PDF**, then **Send** in WhatsApp or the mail app.
- **Not allowed: building the PDF while the app is closed.** The PDF is drawn by the WebView, which
  only exists while the app is open. The reminder therefore opens the app first.

**Which reminder gets the Send PDF button — decided (owner, 2026-11-22): the daily report
reminders.** Plannr has no payment-due reminder today. The only reminders are the daily report
reminders (ids 101–105, `SLOT_IDS` in `public/notifications.js`) and the backup-overdue reminder
(id 201, `BACKUP_REMINDER_ID`). **Send PDF** goes on the daily report reminders, ids 101–105, and
only on them; the backup-overdue reminder keeps no buttons. Contracts do store scheduled payment
dates (the `contract_payment_dates` table, `core/routes/contracts.js`), but nothing schedules a
notification from them. A payment-due reminder (for example "Payment to <contractor> due today")
is a **separate, later feature**. It is not part of this plan and gets its own plan when the owner
asks for it.

## 3. Settings (new, on Home under the reminders)

| Setting | Values | Default | Stored as (settings table) |
|---|---|---|---|
| Send PDFs to | WhatsApp · Email · Ask each time | Ask each time | `share_target` = `whatsapp` / `email` / `ask` |
| Email recipient(s) | up to 5 addresses, comma-separated | empty | `share_email_to` (JSON array of strings) |
| Email subject | text, up to 120 characters | `Plannr report – {date}` | `share_email_subject` |
| Per reminder: which PDF | Full · Pie · Table · Ledger, Light/Dark | Full, Light | `daily_report_times` becomes a list of `{ time, part, theme }`; a plain `"HH:MM"` string still reads as `{ time, part: 'full', theme: 'light' }` |

Decisions in this design (safest, reversible):
- **New keys, not the retired ones.** The desktop era left `daily_report_recipients` and
  `daily_report_whatsapp` behind (see `backup-format.js` `CONTACT_SETTINGS_KEYS`). They may still hold
  old addresses, so the new feature does not read them; it never picks up a recipient you did not
  type here.
- **Contacts stay opt-in in backups.** `share_email_to` joins `CONTACT_SETTINGS_KEYS`, so a JSON backup
  includes it only when you tick the contacts box, as today.
- **No WhatsApp number is stored.** WhatsApp opens on its own contact picker; choosing the chat stays
  with you.

## 4. The Android flow

```
Reminder fires ── [Send PDF] ──► Plannr opens (Overview)
                                   │ builds the reminder's PDF (part + theme), writes it to cache
                                   ▼
                     share_target = whatsapp ──► WhatsApp opens with the PDF attached ──► you pick the chat, tap Send
                     share_target = email ─────► mail app opens: To, Subject, PDF attached ──► you tap Send
                     share_target = ask ───────► Android share sheet (today's behaviour)
```

- Overview gets the same choice next to **Download PDF**: "Send to WhatsApp", "Send by email", or the
  share sheet, so the feature works without a reminder too.
- **WhatsApp missing** (not installed, or the emulator): fall back to the share sheet and say so.
- **No mail app** (`canComposeMail()` is false): fall back to the share sheet and say so.
- Tapping the notification body (not the button) keeps today's behaviour: open Overview, build
  nothing.
- The PDF file stays in the app's cache folder (as today); Android clears it when space is short.
  Its name carries the phone's own date, the same date as the email subject's `{date}`.

## 5. Offline

- Building the PDF needs no network (unchanged; `test/offline.test.js` and `npm run test:offline`).
- Opening WhatsApp or the mail app needs no network either. They hold the message until the phone
  is back online.
- Following the "Offline first" rule in `CONTRIBUTING.md`, the button is optional and labelled, and
  works only when tapped. When `navigator.onLine` is false Plannr adds a clear note to its message
  (`OFFLINE_NOTES` in `public/share-pdf.js`):
  - WhatsApp opened: "You're offline: WhatsApp will send it when you're back online."
  - The mail app opened: "You're offline: your mail app will send it when you're back online."
  - The share sheet opened (Ask each time, or a fallback): "You're offline: the app you pick will
    send it when you're back online."
- On a phone `navigator.onLine` follows the network only when the app holds Android's
  `ACCESS_NETWORK_STATE` permission (in the manifest since `f417ab6`).
- Logging data never depends on any of this.

## 6. Desktop (Electron, Phase 4 of `docs/cross-platform-plan.md`)

- **PDF:** `webContents.printToPDF` (already planned for step 4.2), saved with a Save dialog.
- **Email:** `shell.openExternal('mailto:…?subject=…')` opens the mail program with To and Subject,
  but **`mailto:` cannot attach a file**. Plannr saves the PDF, opens the draft, and shows the file in
  its folder (`shell.showItemInFolder`) so you drag it in. Attaching automatically would need Simple
  MAPI through a native module on Windows; that is not planned.
- **WhatsApp Desktop:** its `whatsapp://send?text=` link cannot attach a file either. Same approach:
  save, show the file, open WhatsApp.
- **Reminders:** Electron `Notification`. Action buttons work on macOS; on Windows they are limited,
  so a click on the notification opens Plannr and shows the same buttons there.
- **Limit, stated plainly:** on desktop it is three steps (save, open, attach), not two.

## 7. Plugins

**Already installed, no change needed.** Versions read from `node_modules/*/package.json` on
2026-11-22. `package.json` gives a caret range for each; `package-lock.json` pins the exact version
that is installed. Keep these versions for this feature (no upgrade as part of it).

| Plugin | Installed | `package.json` | Used here for |
|---|---|---|---|
| `@capacitor/share` | 8.0.3 | `^8.0.1` | the share sheet (today's path and every fallback) |
| `@capacitor/local-notifications` | 8.3.1 | `^8.3.1` | the reminders and the **Send PDF** action |
| `@capacitor/filesystem` | 8.1.5 | `^8.1.3` | writing the PDF to the cache folder (`Directory.Cache`) |
| `@capgo/capacitor-pdf-generator` | 8.0.53 | `^8.0.36` | drawing the PDF |

Notification actions, checked in the plugin's own type definitions
(`node_modules/@capacitor/local-notifications/dist/esm/definitions.d.ts`, version 8.3.1):
- `registerActionTypes(options)` exists and is marked "Only available for iOS and Android" (line 98).
- An `ActionType` has an `id` and a list of `actions`; each `Action` has an `id` and a `title`
  (lines 372 and 438). A notification points to its action type with `actionTypeId` (line 716).
- Tapping a button fires `localNotificationActionPerformed` with `actionId` and the original
  notification (lines 236 and 1018). `public/notifications.js` already listens to this event for
  taps on the notification body.
- The `foreground`, `destructive` and `input` (reply text) options are iOS only. On Android every
  button opens the app (`PendingIntent.getActivity` in the plugin's
  `android/src/main/kotlin/.../LocalNotificationManager.kt`, line 255), which is what section 2
  expects.

**New, added in build step 5 (2026-11-25).**

**`@capawesome/capacitor-mail-composer`, pinned to exactly `0.2.2`** (published 2026-09-04, MIT,
peer `@capacitor/core >=8.0.0`, repository `capawesome-team/capacitor-plugins`).

- It provides `composeMail({ to, cc, bcc, subject, body, isHtml, attachments: [{ path }] })` and
  `canComposeMail()`.
- It opens the mail app and never sends by itself. On Android attachments go through the
  FileProvider Capacitor already registers (`${applicationId}.fileprovider`). The cache folder is
  already in `android/app/src/main/res/xml/file_paths.xml` (`cache-path`).
- Why this one: it is the only one found with a stated Capacitor 8 line and recent releases (0.0.1
  in July 2026 to 0.2.2 in September 2026). The alternative, `capacitor-email-composer` 8.0.0 (January
  2026), works too but releases less often.
- Re-check the version and changelog before installing.

**WhatsApp needs no new dependency.** A small local Android plugin (about 40 lines of Java, in
`android/app/src/main/java/.../ShareToPlugin.java`) sends `ACTION_SEND` with the PDF's FileProvider URI
and `setPackage("com.whatsapp")` (then `com.whatsapp.w4b`, WhatsApp Business). The manifest needs
`<queries>` for both packages (Android 11+ package visibility). The share sheet stays the fallback.

## 8. Files to change

| File | Change |
|---|---|
| `public/share-pdf.js` (new) | build PDF → write to cache → send to target, with the fallbacks; moved out of `overview.html` `downloadPdf()` |
| `public/overview.html` | the two new buttons; `downloadPdf()` calls `share-pdf.js` |
| `public/notifications.js` | `registerActionTypes` ("Send PDF"), `actionTypeId` on the daily report reminders (ids 101–105) only, the listener opens Overview with `?send=1&part=<part>&theme=<theme>` |
| `public/home.html` | the settings above, per-reminder PDF choice |
| `core/routes/share-settings.js` (new) | `GET/PUT /api/share-settings` with validation (addresses, subject length, target); one copy for both backends. Built in `core/routes/notification-times.js` instead (see the top) |
| `core/routes/notification-times.js` | `/api/notification-times` accepts the `{ time, part, theme }` objects and still reads old strings |
| `backup-format.js` | `share_email_to` joins `CONTACT_SETTINGS_KEYS` |
| `android/app/src/main/AndroidManifest.xml` | `<queries>` for `com.whatsapp`, `com.whatsapp.w4b` |
| `android/app/src/main/java/com/plannr/app/ShareToPlugin.java` (new) + `MainActivity` | the WhatsApp intent; `MainActivity` also keeps a rebuilt screen from running the reminder's tap again |
| `package.json`, `sync-public-modules.js`, the import maps in `public/*.html` | the pinned mail-composer plugin |
| `docs/PHONE-TEST-CHECKLIST.md`, `CHANGELOG.md`, `HANDOFF.md` | new checks and notes |

## 9. Tests

Built so far: the node tests `test/ws2c-*.test.js`, `test/ws4d-reminder-pdf.test.js` and
`test/notifications.test.js`, and the UI suites `npm run test:share-settings`,
`npm run test:share-pdf` and `npm run test:remind-send`. The emulator part below is step 8; the
real-phone part is check 10 in `docs/PHONE-TEST-CHECKLIST.md`.

- **Node, both passes (dev server and phone code):** the share-settings route (valid and invalid
  addresses, more than 5, subject too long, unknown target); old reminder strings still read; new
  objects round-trip; contacts excluded from a JSON backup unless opted in.
- **UI (Playwright, with recording stand-ins for the plugins, as `test/shim-capacitor-fake.mjs` does
  for the PDF plugin):**
  - each target calls the right plugin with the PDF path, recipient and subject;
  - each fallback (no WhatsApp, no mail app) opens the share sheet and shows its message;
  - the offline note appears when `navigator.onLine` is false;
  - nothing is sent anywhere (the existing offline tripwire).
- **Emulator (scripted like `docs/PHONE-TEST-CHECKLIST.md`):**
  - a daily report reminder shows the **Send PDF** button, and tapping it opens Plannr and builds
    the PDF; the backup-overdue reminder (id 201) has no button;
  - with no mail app or WhatsApp on the emulator, the fallback sheet opens;
  - never send anything; close every sheet or composer with BACK.
- **Real phone, by the owner:**
  - WhatsApp opens with the PDF attached;
  - Gmail opens with To, Subject and the PDF attached;
  - nothing is sent until you tap Send;
  - airplane mode shows the offline note.

## 10. Build order (about 30 minutes each, one commit each, all suites after each)

1. `core/routes/share-settings.js` with its node tests (both passes). No UI yet. **Done
   2026-11-25**, in `core/routes/notification-times.js` instead of a new file.
2. Reminder data: `{ time, part, theme }` with the old-string fallback, and tests. **Done
   2026-11-28.**
3. Home: the settings UI, and a UI test. **Done 2026-11-25**; the PDF per reminder on 2026-11-28.
4. `public/share-pdf.js`: move today's share-sheet path out of `overview.html` unchanged; the PDF UI
   tests stay green. **Done 2026-11-25.**
5. Install `@capawesome/capacitor-mail-composer@0.2.2` (pinned), add it to the sync and import maps,
   and add the email target with its fallback and a UI test with a stand-in. **Done 2026-11-25.**
6. The WhatsApp plugin (Java) and manifest `<queries>`, plus the fallback; build the APK. **Done
   2026-11-25** (a debug build, checked on the emulator that day).
7. Notification action "Send PDF" in `notifications.js` on the daily report reminders (ids
   101–105), and the `?send=` handling on Overview. **Done 2026-11-28.**
8. Emulator run of the new checks; add them to `docs/PHONE-TEST-CHECKLIST.md`. The checks are
   written (check 10, 2026-11-28). **The emulator run is not done yet**: the orchestrator runs it
   after this build. An APK from this branch, or from `main` since 2026-11-29, has
   `ACCESS_NETWORK_STATE` (`f417ab6`, through the merge of `ws2-c-share`), so 10.4's offline note
   can show (section 5, and the Offline item under
   Built on 2026-11-25).
9. Desktop equivalent: only after Phase 4 step 4.2 exists. Later.

Decided:
- **Which reminders get Send PDF** (owner, 2026-11-22): the daily report reminders, ids 101–105.
  A payment-due reminder is a separate, later feature, not part of this plan (section 2).
- **The reminder data change is one-way** (owner, 2026-11-29, decision 1): the reminders are saved
  as `{ time, part, theme }`, which a build without this change reads as no reminders, so there is
  no going back to older builds. Accepted as built; no migration back.
- **The range is all transactions** (owner, 2026-11-29, decision 2): confirmed as built. It is the
  range Overview opens with (Download PDF does the same when no range is chosen). A today-only
  range would be a new choice per reminder. (Until then it was one of the choices for the owner to
  confirm, below.)
- **A notification already in the shade that no longer fits goes by itself** (owner, 2026-11-29,
  decision 3). A daily report reminder whose PDF or Theme changed on Home, or that was removed,
  loses its shown notification (`removeDeliveredNotifications`; `cancel()` alone keeps it).
  Each reminder keeps its notification id for as long as it exists (since 2026-12-06, below), so
  removing a time removes only that reminder's shown notification, adding a time removes none, and
  an unchanged reminder keeps its. The backup reminder (id 201) goes once a backup is made on Data
  Backup (a JSON or an encrypted one), and when Home finds a backup no longer overdue. Never asks
  for permission; a failed removal changes nothing else. `public/notifications.js`.
  Keeping an unchanged one needs more than not removing it: the plugin's `schedule()` first removes
  the shown notification of every id it schedules (`LocalNotificationManager.kt` line 140), and Home
  scheduled every reminder again after each change and each time it opened, so on the emulator
  (2026-12-04) a Theme change, and opening Home, also cleared the unchanged reminders. Since then,
  after a change on Home, a reminder that is showing and still scheduled exactly as wanted is
  neither cancelled nor scheduled again (`getDeliveredNotifications`, `getAll` with state
  SCHEDULED); if either cannot be read, every reminder is scheduled again. A change also schedules
  a showing reminder again when Android's Alarms & reminders permission for Plannr was allowed or
  taken away since it was last scheduled (the plugin cannot set an alarm again without removing
  the notification). Each time Home opens, every reminder is scheduled again, as before, which
  clears the daily report reminders from the shade and sets each one's alarm again, so that the
  next reminder after a Home load alerts and wakes the phone: the plugin builds each reminder with
  `setOnlyAlertOnce(true)` and posts each day's reminder again under the same id, so a reminder
  still in the shade when its next day's reminder comes makes that one come with no sound,
  vibration or pop-up; and the alarm the plugin sets after each reminder (`AlarmManager.RTC`) does
  not wake the phone and is not allowed while it is idle, where `schedule()` sets an `RTC_WAKEUP`
  alarm allowed while idle. Known limit: with no Home load between two reminders, the second runs
  on that follow-up alarm, and comes silently if the first is still showing. That is so with no
  change at all (as before this branch) and after a change that kept the first in the shade; a
  change that schedules the first again gives it the wakeup alarm. Tapping the first or swiping it
  away makes the second alert, still on the follow-up alarm. (Decided for this branch on 2026-12-05,
  reliability first; the owner kept it on 2026-12-06, below.) The device check is
  `docs/PHONE-TEST-CHECKLIST.md` 10.13; it has not been run yet.
- **When scheduling the reminders again fails** (owner, 2026-11-29, decision 4), Home says
  "Couldn't update your reminders. Please close Plannr completely and open it again."
- **A full storage** (owner, 2026-11-29, decision 5) says Plannr has run out of storage space, the
  same on every platform (`STORAGE_FULL` in `request-rules.js`). Not part of this plan; recorded
  here with the other decisions of that day.
- **Home loads keep scheduling every reminder again** (owner, 2026-12-06). As built on 2026-12-05
  (decision 3 above): each Home load schedules every daily report reminder again, so the next
  reminder after it rings, and the shown daily report reminders leave the shade. It is no longer
  an open question.
- **Deleting a reminder clears only its own notification** (owner, 2026-12-06). Each daily report
  reminder keeps its notification id (101–105) for as long as it exists: a new reminder takes the
  lowest free id, and a removed one frees its id. Before, the ids were positions in the
  time-sorted list, so a delete, or an earlier time added, moved every later reminder to another id
  and took its shown notification away too: on the emulator, deleting the first of two shown
  reminders cleared both. The ids come from the plugin's own stored records (`getPending()`, which
  also lists a cancelled reminder that is still showing), so nothing new is stored and the ids
  survive a phone restart. If the records cannot be read, the ids are positions, as before
  (`idsFor` in `public/notifications.js`), and a change removes every daily report reminder's
  notification, as after a delete the ids may no longer be in time order (`staleReminderIds`;
  chosen in the build on 2026-12-07, confirmed by the owner on 2026-12-12). The plugin removes one
  shown notification by id (`removeDeliveredNotifications`), so no plugin change was needed.
  Known limitation: if the plugin refuses that removal, the notification stays until it is tapped
  or swiped away, or until a new reminder takes its id; `cancel()` keeps a shown notification, and
  a Home load schedules only the reminders that still exist (the CHANGELOG's Known limitations).
  Confirmed by the owner on 2026-12-12.
- **Any successful backup, JSON or encrypted, resets the backup reminder** (owner, 2026-12-06).
  These count: the JSON backup, the encrypted full backup, the Ledger List import's automatic
  safety backup and the storage move's backup (both are encrypted full backups). A CSV export does
  not count. A backup counts once the file is saved; a failed save or a closed share sheet counts
  for nothing. The new setting `last_backup_at` is the last backup of any kind;
  `last_encrypted_export_at` keeps its meaning, the last encrypted backup, which the storage move
  needs (`core/routes/backup-reminder.js`). Chosen in the build and confirmed by the owner on
  2026-12-12: the Ledger List import's safety backup and the storage move's backup count; a JSON
  restore never writes `last_backup_at` (it belongs to this install); an encrypted restore brings
  back the file's own `last_backup_at`, so after an older one the reminder counts from that file.
- **No backup time from a JSON file or from the future** (owner, 2026-12-12). A JSON backup leaves
  `last_encrypted_export_at` out and a JSON restore ignores it, like `last_backup_at`
  (`DEVICE_SETTINGS_KEYS` in `backup-format.js`); old v1 and v2 files that carry it still import.
  A backup time in the future counts as now: the first read stores now in its place. The storage
  move deletes the old copy only after an encrypted backup saved on this install
  (`install_encrypted_backup_at`, which every encrypted restore clears), never because of a
  restored time, and still only after you confirm (Q12). Before, an edited JSON file, or one from
  another install, could turn the reminder off and let the move delete the old copy.
- **The follow-up-alarm limit is accepted for now** (owner, 2026-12-06). When a reminder comes and
  Home is not opened before that same reminder's next day, the next day's one comes on the
  plugin's follow-up alarm (`AlarmManager.RTC`: no wakeup, not while the phone is idle), and
  silently if the first is still showing (`setOnlyAlertOnce(true)`). Tapping the first or swiping
  it away makes the next one alert, still on the follow-up alarm. Opening Home sets every
  reminder's wakeup alarm again. It is logged as a known limitation in the CHANGELOG, and the fix
  is a planned task, **native reminder scheduling** (section 11).

Decided in the build (2026-11-28), for the owner to confirm:
- **Send PDF on every daily report reminder** (this was the open question: only when a target is
  set, or always). The button is on ids 101–105 whatever "Send PDFs to" says; with "Ask each time",
  or when the settings cannot be read, it opens the share sheet, as Download PDF does. Why: it
  works with no set-up and never leaves a button that does nothing. The other choice, the button
  only when WhatsApp or Email is set, would need `notifications.js` to read the share settings when
  it schedules, and to schedule again whenever they change.
- **An unknown or missing part or theme** (in `?send`, or in a reminder scheduled by an older
  version) gives the Whole overview, Light PDF, so a tap always makes something.
  `PUT /api/notification-times` still refuses unknown values.
- **Part and theme travel in the notification's `extra`**, so changing a reminder's PDF on Home
  schedules the reminders again at once. The other choice: Overview looks the reminder up when
  Send PDF is tapped.
- If registering the action type fails, the reminders still come, without the button, and nothing
  says so.
- No progress message while the reminder's PDF is made; the PDF buttons are disabled meanwhile, as
  for Download PDF.

Open questions for the owner:
- Do the retired `daily_report_*` contact keys get deleted by a migration? That needs a decision and a
  pre-migration snapshot, and is not part of this plan.

## 11. Planned

Work that is planned but not started. Each task starts only when the owner says so.

### Task: native reminder scheduling

Planned on 2026-12-06, when the owner accepted the follow-up-alarm limit for now (section 10,
Decided). Not started.

**What it would do.** Schedule each daily report reminder natively, so that every day's alarm is
a wakeup alarm allowed while the phone is idle, and every day's reminder alerts, with no Home load
needed in between. Today only the plugin's `schedule()` sets that alarm
(`setExactAndAllowWhileIdle` with `AlarmManager.RTC_WAKEUP`, `LocalNotificationManager.kt` lines
350-372, in `@capacitor/local-notifications` 8.3.1). After each reminder, the plugin sets the next
day's alarm itself with `AlarmManager.RTC`, which does not wake the phone and waits while it is
idle (`TimedNotificationPublisher.kt` lines 50-77). It also builds each reminder with
`setOnlyAlertOnce(true)` (`LocalNotificationManager.kt` line 199) and posts each day's one under
the same id (`TimedNotificationPublisher.kt` line 41), so a reminder posted while the last one
still shows is silent. Two ways to do it; the task starts by choosing one:
- **A small receiver in Plannr's own Android code.** After each reminder, it sets that reminder's
  next alarm again with `setExactAndAllowWhileIdle` (`AlarmManager.RTC_WAKEUP`), and it removes
  the shown notification of that id just before the next one is posted, so the next one alerts.
  It needs no new dependency. How the receiver learns that a reminder came, and how it sets the
  plugin's own alarm again, is the first thing to settle.
- **A patch to the plugin's follow-up alarm.** In `TimedNotificationPublisher.kt`: set the next
  alarm with `setExactAndAllowWhileIdle` and `AlarmManager.RTC_WAKEUP` when the reminder allows
  it while idle, and remove the shown notification before posting the new one. This is about ten
  lines. But keeping a change to a package needs either a new dependency (for example
  `patch-package`) or a copy of the plugin's Android code in this repository. Either one needs the
  owner's approval first.

**What it touches.**
- Android code in `android/app`: a receiver class and its line in
  `android/app/src/main/AndroidManifest.xml`, and maybe a small bridge for `public/notifications.js`
  like `ShareToPlugin.java`. Or, for the patch, the patch and the way it is kept.
- Tests: node tests that read the Android source, as `test/ws2c-share-to-plugin.test.js` and
  `test/notifications.test.js` do now. Emulator runs on `emulator-5554` with test data:
  `dumpsys alarm` shows each reminder's next alarm is a wakeup one; with the emulator made idle
  (`dumpsys deviceidle force-idle`), a reminder still comes; and several days in a row with no
  Home load (by moving the emulator's clock) show each day's reminder alerting while the last one
  still shows.
- The real-phone check: a new check in `docs/PHONE-TEST-CHECKLIST.md`, run by the owner over two
  or three days without opening Home.

**Risks.**
- Android's exact-alarm rules. From Android 14, a new install does not get Alarms & reminders
  (`SCHEDULE_EXACT_ALARM`) by default, and the user can take it away at any time. Without it only
  an inexact alarm is possible, which can come minutes late, and taking it away drops the app's
  exact alarms. Android also limits how often one app's alarms may fire while the phone is idle,
  so two reminders a few minutes apart, or an extra alarm of Plannr's own next to the plugin's,
  may be held back.
- Battery optimisation. Some phone makers hold back or drop the alarms of apps they think are
  unused, and a force-stopped app gets no alarms until it is opened again.
- Keeping the plugin's records in step. `public/notifications.js` takes each reminder's id from the
  plugin's stored records (`getPending()`) and keeps a shown one by comparing `getAll()`, and the
  plugin's restore after a restart sets its own alarms again from those records. A second owner of
  the same alarms must never leave a reminder twice, not at all, or at an old time: after a change,
  a delete, a restart or an update.
- An update of the plugin (`package.json` allows `^8.3.1`) can change these files. The patch way
  breaks quietly unless a test checks the patched lines, as `test/notifications.test.js` already
  checks the installed plugin's source.

**Rough size: about 3 to 5 working days**, plus two or three days of the owner's time for the
real-phone check, which runs on its own days. About 1 to 2 days for the Android code and its node
tests, 1 to 2 for the emulator runs, and half a day for the docs and the phone check. Reason: the
weaker alarm is one short method in the plugin (`TimedNotificationPublisher.kt` lines 50-77), so
the code is small; most of the time goes on proving, on a device and over several days, that each
day's reminder wakes the phone and alerts.
