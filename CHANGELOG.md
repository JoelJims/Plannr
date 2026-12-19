# Changelog

Notable changes to Plannr. The phone app is the product; the desktop server (`server.js`) is a
development and test tool.

## 1.0.0 — first public release (in preparation, not released)

The first public release will be versionName `1.0.0`. `npm run release:android --
--keep-version-name` keeps it and sets the next versionCode when the owner builds the release.
User notes: `docs/release-notes-1.0.0.md`.

### Changed
- **versionName `1.0.0`** (the owner's decision of 2026-12-15). `android/app/build.gradle` says
  `1.0.0` instead of `1.0`, so every build from now on, debug builds too, shows the first public
  version name; versionCode stays 1 until the release raises it. `npm run release:android` has
  `--keep-version-name`, which raises only versionCode: the plain command would make `1.0.1`, and
  `--version-name 1.0.0` is refused because the name is already `1.0.0`.
- **Release signing passwords.** `keystore.properties` now holds only `storeFile` and `keyAlias`.
  The store and key passwords come from `PLANNR_STORE_PASSWORD` and `PLANNR_KEY_PASSWORD`, or
  `npm run release:android` asks for them without echo; they reach Gradle only through its
  environment. A `keystore.properties` that still has password lines stops the release
  (`SETUP.md` §2).

## Not merged yet — the owner's decisions of 2026-11-29 (branch `ws5-a-decisions`)

The owner decided five open points on 2026-11-29; each change is its own commit, with a test that
failed on the code before it. On 2026-12-06 the owner decided three more points for this pull
request (#23): Home loads keep scheduling every reminder again; deleting a reminder clears only its
own notification; any successful backup, JSON or encrypted, resets the backup reminder. On
2026-12-12 the owner confirmed the choices made in the build for those decisions, and decided that a
backup time can no longer come from a JSON file or from the future (below). Not released.

### Added
- **A notification that no longer fits leaves the notification shade by itself** (decision 3).
  On Home, a daily report reminder whose PDF or Theme changes loses its notification if it is
  already showing (its Send PDF would make the old PDF). Removing a time removes only that
  reminder's notification, and adding a time removes none (the owner's decision of 2026-12-06). A
  reminder that did not change keeps its notification at that moment (the next point says until
  when, and when it does not).
- **Each daily report reminder keeps its notification id** (the owner's decision of 2026-12-06:
  deleting a reminder clears only that reminder's notification). The ids are 101–105. A reminder
  keeps its id for as long as it exists, a new reminder takes the lowest free id, and a removed one
  frees its id. Before, the ids were positions in the time-sorted list, so removing a time also
  removed the later reminders' notifications (each moved to another id), and adding an earlier time
  did too: on the emulator, deleting the first of two shown reminders cleared both. The ids come
  from the plugin's own stored records (`getPending()` in `public/notifications.js`), so no database
  or backup format change is needed, and they survive a phone restart.
- **A change on Home (a time added or removed, a PDF or Theme changed) keeps the notifications of
  the reminders it did not change.** On Android the plugin's `schedule()` first removes the shown
  notification of every reminder it schedules (`LocalNotificationManager.kt` line 140 in
  `@capacitor/local-notifications` 8.3.1), and Home scheduled every reminder again after every
  change, so every change also cleared the notifications of reminders that had not changed (found
  on the emulator on 2026-12-04). Now, after a change, a reminder that is showing and still
  scheduled exactly as wanted is neither cancelled nor scheduled again; the others are scheduled
  again as before. A change still clears them all from the shade and schedules every reminder
  again in two cases: when the shade, or which reminders are still scheduled, cannot be read
  (`getDeliveredNotifications()` or `getAll()` fails); and when the stored reminders cannot be read
  (`getPending()` fails) and the change is more than a time added at the end (it then removes them
  all first; Known limitations below). If the stored reminders cannot be read and only a time was
  added at the end, it removes none, and a showing reminder is kept as above only if its id still
  matches its position in the time-sorted list. A change also schedules a showing one again when
  Android's Alarms & reminders permission for Plannr was allowed or taken away since they were last
  scheduled (the plugin cannot set an alarm again without removing the notification).
- **Opening Home schedules every daily report reminder again, as before, and so clears the daily
  report reminders from the shade each time Home opens.** This is on purpose. Each Home load sets
  every reminder's alarm again with the alarm that wakes the phone and is allowed while the phone is
  idle, and takes the reminder out of the shade, so the next reminder after a Home load alerts and
  wakes the phone. The plugin shows each reminder so that it alerts only once while it is showing,
  and each day's reminder is posted again under the same id, so a reminder still in the shade when
  its next day's reminder comes makes that one come with no sound, no vibration and no pop-up. And
  the alarm the plugin sets for the next day after each reminder does not wake the phone and may
  wait while the phone is idle. Scheduling them all again also sets again any alarm Android
  dropped. (Decided for this branch on 2026-12-05; the owner kept it on 2026-12-06: Home loads
  keep scheduling every reminder again, so the next reminder rings, and keep clearing the shown
  daily report reminders. It is no longer an open question.) Its known limit is under Known
  limitations below.
- The backup reminder (id 201) leaves the shade once a backup is made on Data Backup: the JSON
  backup, the encrypted backup, and the safety backups that record a backup (the Ledger List
  import's and the storage move's). Home also removes it whenever a backup is no longer overdue
  (or the reminder is off). A CSV export removes nothing.
- How: the plugin's `removeDeliveredNotifications`, by id (`public/notifications.js`;
  `cancel()` alone only stops what is still to come). It never asks for permission. If removing
  fails, nothing else changes: the change or the backup is still saved and the page says so. In a
  plain browser it does nothing.

### Changed
- **Any successful backup, JSON or encrypted, resets the backup reminder** (the owner's decision of
  2026-12-06). Before, only an encrypted backup counted, so after a JSON backup Home showed the
  backup reminder again the next time it opened. These backups count: the JSON backup, the
  encrypted full backup, the Ledger List import's automatic safety backup and the storage move's
  backup (both are encrypted full backups; that these two count was chosen in the build and
  confirmed by the owner on 2026-12-12). A CSV export never counts: it is not a backup you can
  restore. A backup counts once the file is saved: in a browser once the download starts, on the
  phone once the share sheet has handed the file over. A save that fails, or a share sheet closed
  without choosing, counts for nothing.
  - How: a new setting, `last_backup_at`, is the last backup of any kind. `POST
    /api/backup/mark-exported` takes `{ kind: 'json' }` or `{ kind: 'encrypted' }` (no kind is
    `'encrypted'`, as before; any other kind is refused with a 400). `GET /api/backup/reminder`
    adds `lastBackupAt`, the later of `last_backup_at` and `last_encrypted_export_at`, and counts
    the days and "overdue" from it (`core/routes/backup-reminder.js`, the same on the phone and
    the dev server).
  - `last_encrypted_export_at` and `lastExportAt` keep their meaning: the last verified encrypted
    backup. The storage move still needs an encrypted backup before it deletes the old copy; a
    JSON backup does not meet that rule.
  - `last_backup_at` and `last_encrypted_export_at` belong to this install, not to the data: a JSON
    backup leaves them out, and a JSON restore never writes them, even from a file that has them
    (`DEVICE_SETTINGS_KEYS` in `backup-format.js`). Old v1 and v2 files that carry them still
    import; only these keys are ignored. For `last_backup_at` this was chosen in the build and
    confirmed by the owner on 2026-12-12. For `last_encrypted_export_at` it is the owner's decision
    of 2026-12-12: before, a JSON backup carried it and a JSON restore wrote it, so an edited file,
    or one from another install, could turn the backup reminder off.
  - Home's Backup reminder box now says "Warns you when a backup is overdue." Its What's this text
    says that a JSON backup or an encrypted full backup clears it once the file is saved, that the
    Ledger List import's safety backup counts too, and that a CSV export does not.
- **A backup time in the future counts as now** (the owner's decision of 2026-12-12). The first
  read that finds one (`GET /api/backup/reminder`, and every answer built the same way) stores now
  in its place, so the reminder counts from that moment, as after a backup made then. Before, a
  time in the future read as 0 days until it came, and the reminder stayed off until 8 days after
  it (with the default 7 days).
- **The storage move deletes the old copy only after an encrypted backup saved on this install**
  (the owner's decision of 2026-12-12). An encrypted backup now also stamps
  `install_encrypted_backup_at`; `GET /api/backup/reminder` answers it as
  `installEncryptedBackupAt`, and **Delete the old copy** reads it instead of `lastExportAt`. A
  JSON backup leaves it out and a JSON restore ignores it, and every encrypted restore clears it
  (the restore route and the recovery screen's restore, `forgetInstallBackupTime`), so a time that
  came back with a restore never counts. The old copy still stays until you confirm (Q12). An
  install that moved and saved its encrypted backup before this build saves one more encrypted
  backup before the old copy can be deleted.
- **Full storage.** A save, import or restore that hits a full storage now says "Plannr has run
  out of storage space." on every platform: the phone and the dev server answer the same constant
  (`STORAGE_FULL` in `request-rules.js`), and it names no device (decision 5). Before, it said
  "Your phone's storage is full. Free up some space and try again. Nothing was changed."
- **Reminders that could not be scheduled again.** When a reminder's PDF or Theme is saved but
  scheduling the reminders again fails, Home now says "Couldn't update your reminders. Please
  close Plannr completely and open it again." (decision 4). Before, it said "Saved, but the
  reminders could not be set again, so they may not come. Change it again, or close Plannr (swipe
  it away) and open it again."

### Known limitations
- **With no Home load between two days of a reminder, the second day's one comes on a weaker
  alarm, and silently while the first still shows.** Accepted by the owner on 2026-12-06, for now.
  Known limit: opening Home helps only when it happens between two reminders. When a reminder comes
  and Home does not open before its next day's reminder, that one comes on the plugin's follow-up
  alarm (no wakeup, not while the phone is idle), and if the first is still showing, it comes
  silently. That is so with no change at all, as it was before this branch, and also after a change
  that kept the first in the shade; a change that schedules the first again (it was not showing, or
  it changed) gives it the wakeup alarm. Tapping the reminder or swiping it away makes the next one
  alert again, but it still comes on the follow-up alarm unless Home opens first. Opening Home sets
  every reminder's wakeup alarm again. If Alarms & reminders is taken away and allowed again
  between a change and the next time Home opens, a reminder the change kept may have no alarm until
  Home opens again. Opening Home ends all of these.
  - Why: the plugin (`@capacitor/local-notifications` 8.3.1) sets the next day's alarm after each
    reminder with `AlarmManager.RTC` (`TimedNotificationPublisher.kt` lines 50-77), not the wakeup
    alarm allowed while idle that `schedule()` sets, and it builds each reminder with
    `setOnlyAlertOnce(true)` (`LocalNotificationManager.kt` line 199), so a reminder posted again
    under an id that is still showing makes no sound.
  - The fix is a planned task, **native reminder scheduling**: about 3 to 5 working days
    (`docs/share-and-reminder-pdf-plan.md`, section 11, says what it would do and its risks).
- **A deleted reminder's notification stays if the plugin refuses to remove it.** The plugin can
  remove one shown notification by its id (`removeDeliveredNotifications`), so deleting a reminder
  clears only that reminder's notification (the owner's decision of 2026-12-06). If that call
  fails, the reminder is still deleted, but its notification stays in the shade until you tap it
  or swipe it away, or until a new reminder takes its id (the plugin's `schedule()` removes the
  shown notification of each id it schedules). Why nothing else removes it: `cancel()` only stops
  what is still to come and keeps a shown notification, and a Home load schedules only the
  reminders that still exist. Confirmed by the owner on 2026-12-12.
- **When the plugin's stored records cannot be read** (`getPending()` fails), the ids are positions
  in the time-sorted list, as before 2026-12-06. Then any change on Home but a time added at the end
  removes every daily report reminder's notification from the shade (101–105), the unchanged ones
  too. Why not only the ids by position: after a delete the ids are no longer in time order, so
  positions could remove an unchanged reminder's notification and leave the changed or deleted
  one's, whose Send PDF would make the old PDF (found in the review of #23 on 2026-12-07). Chosen
  in the build and confirmed by the owner on 2026-12-12.
- **An encrypted restore brings back the file's own backup times.** An encrypted backup is the
  whole database, so restoring an older one brings back its `last_backup_at` and
  `last_encrypted_export_at`. The backup reminder then counts from that file's last backup, and
  Home may show it at once (a time in the future counts as now). A JSON restore leaves both as they
  are. The storage move does not count a restored time: every encrypted restore clears its own
  record, `install_encrypted_backup_at`. Confirmed by the owner on 2026-12-12.
- **A phone that moved its data before this build needs one more encrypted backup** before
  **Delete the old copy** works. The rule stays strict: the old copy goes only after an encrypted
  backup made on this install (`install_encrypted_backup_at`), and an earlier encrypted backup
  (`last_encrypted_export_at`) does not count, even one saved after the move. Confirmed by the
  owner on 2026-12-12.
- **If clearing that record fails right after an encrypted restore, the restore still succeeds.**
  The Data Backup page's encrypted restore (`core/routes/backup.js`) clears
  `install_encrypted_backup_at` after the database is replaced; if that clearing fails, the answer
  is still ok and only the error is logged, so the restored file's own record can stay and count
  for **Delete the old copy**. Rare (one settings row deleted right after a full restore that
  worked), and accepted: confirmed by the owner on 2026-12-12.
- No longer a limit (fixed on 2026-12-12): a JSON file can no longer set the last backup time, and
  a time in the future no longer keeps the reminder off (Changed, above).

### Docs
- **The reminder data change is one-way, and accepted** (decision 1): once a reminder is saved in
  the `{ time, part, theme }` form there is no going back to older builds. The reminder's Send PDF
  section below, the plan and the phone checklist (check 10) say so.
- **The reminder's Send PDF covers all transactions, as built** (decision 2): confirmed, so it is
  decided rather than for the owner to confirm, in the plan (section 10, where decisions 3 to 5
  are recorded too) and in the Send PDF section below. The release certificate's fingerprint is
  recorded in pull request #24 (not merged yet).
- **The choices for the owner to confirm in #23 are confirmed** (the owner, 2026-12-12): the
  Ledger List import's and the storage move's backups count; a JSON restore never writes
  `last_backup_at`; an encrypted restore brings back the file's own backup times; with no stored
  records, a change removes every daily report reminder's notification; a deleted reminder's
  notification may stay if the plugin refuses to remove it. The follow-up-alarm limit stays
  accepted, as decided on 2026-12-06.
- **A device check for decision 3 and the backup reminder**: the phone checklist's check 10.13
  shows two reminders, then (a) changes another reminder's Theme, (b) removes the first, (c) adds
  an earlier time, (d) loads Home again and (e) saves a JSON backup on the device, and says which
  notifications should still be in the shade after each step. Not run yet on a real phone.
- **The round in about 30-minute parts**: the phone checklist splits the owner's round for the APK
  after #23 into 17 parts of about 30 minutes, from the APK box to the Results. Each step says
  where it is done: on the phone, on the emulator (test data, or the copy of your data from A3
  until D) or on the laptop. The parts keep the checklist's order rules, and a note warns that A3
  step 4 may refuse a real JSON backup with an amount over the Q10 limits.

### Tests
- `test/notifications.test.js` (which ids are removed for a change, a removal and an added time;
  the backup reminder; a failed removal; a plain browser), `npm run test:share-settings` (Home, with
  the recording stand-in) and `npm run test:backup-shade` (new, `test-ui/ws5a-backup-shade.js`:
  the Data Backup paths and Home's backup reminder). Their stand-ins keep the notification shade the
  way the plugin does on Android: scheduling a reminder again removes its shown notification, and
  `cancel()` leaves it there. Before, the stand-ins' `schedule()` left the shade alone, so the tests
  passed while the emulator lost the unchanged reminders' notifications.
- `test/notifications.test.js` also checks each field a kept reminder is compared on, one at a time
  (its hour, minute, part, theme, tap target, title and body), that each Home load schedules every
  reminder again (its stand-in says when a post alerts and which alarm a reminder is on), that with
  no Home load between two reminders the second comes on the follow-up alarm, silently while the
  first still shows, with no change at all (the known limit above), and that the installed plugin's
  Android source still does what the stand-in copies.
- The decisions of 2026-12-06: `test/notifications.test.js` and `npm run test:share-settings` check
  that deleting the first, middle or last reminder removes only its own notification and every
  other reminder keeps its id, that an added time (an earlier one too) removes nothing, that the
  ids stay the same across Home loads, and that the ids are positions when the stored records
  cannot be read; `test/notifications.test.js` also checks that a change then removes every daily
  report reminder's notification, so a changed or deleted reminder's never stays, also after a
  delete moved the ids out of time order. `test/backup-reminder.test.js` (both passes) checks the
  JSON and encrypted kinds, the later of the two times, the refused kind, that `last_backup_at` and
  `last_encrypted_export_at` are never in a JSON backup or set by a JSON restore (an edited file
  with a recent or future time does not silence the reminder, and an old v1 file that has the field
  still imports), that a time in the future counts as now, and the storage move's encrypted-backup
  rule; `test/backup-encrypted-restore.test.js` (both passes) and `npm run test:storage-startup`
  check that a restored or edited time never unlocks **Delete the old copy**, that an encrypted
  backup saved on this install does, and that it still asks you to confirm first (Q12);
  `npm run test:backup-shade` checks a JSON backup and an encrypted backup each reset the reminder
  on the next Home load, and that a failed save and the CSV exports record nothing.

## Merged into `main` — the reminder's Send PDF (branch `ws4-d-remind-send`, pull request #22)

Built on 2026-11-28 on top of pull request #13 (the next section). Merged into `main` on
2026-11-29 (`0f935ad`), right after #13. Not released. Plan: `docs/share-and-reminder-pdf-plan.md`,
build steps 2 and 7. The emulator run (step 8) and the real-phone checks
(`docs/PHONE-TEST-CHECKLIST.md`, check 10) are still to do. The offline note needs
`ACCESS_NETWORK_STATE`, which came with it: `f417ab6` on `ws2-c-share`, merged in again (next
section).

### Added
- **Send PDF on the daily report reminders.** Each daily report reminder (ids 101–105) has a
  **Send PDF** button. It opens Plannr on the Overview, which makes that reminder's PDF (with no
  Light or Dark question) and opens WhatsApp, the mail app or the share sheet with it, as
  "Send PDFs to" says (Home → Sending PDFs), with the same fallbacks and offline note as the
  Overview's Send buttons. Nothing is sent until you tap Send there. The button is on every daily
  report reminder, whatever "Send PDFs to" says: "Ask each time", or settings that cannot be read,
  opens the share sheet. The backup reminder (id 201) has no button. Tapping a reminder itself
  still opens the Overview and makes nothing.
- It also works when Plannr was closed (swiped away) and after the phone restarts: a tap that
  starts Plannr is kept until Plannr listens for it, and Android's restore after a restart keeps
  the button. This was checked in the plugin's source code only; the emulator and phone checks are
  still to do.
- One tap runs once. If Android later rebuilds Plannr's screen (Plannr was closed in the
  background while WhatsApp or the mail app was open, the font size changed, or Plannr was
  reopened from the recent apps), the tap that started it is not handled again, so the PDF is not
  made or handed over a second time
  (`android/app/src/main/java/com/plannr/app/MainActivity.java`).
- **A PDF per reminder.** On Home, each daily report reminder has its own **PDF** (Whole overview,
  Pie chart, Transaction table, Spending by Ledger) and **Theme** (Light, Dark); Whole overview and
  Light by default. A change is saved at once ("Saved.") and the reminders are scheduled again
  with it, without asking for any permission. If scheduling them again fails, the change is still
  saved and the page says "Couldn't update your reminders. Please close Plannr completely and open
  it again." (the owner's wording, decision 4 of 2026-11-29), and the next change is still saved.
  Home schedules them again on a fresh start (closing Plannr completely and opening it again), and
  so does the next PDF or Theme change; coming back to Plannr from the recent apps or its icon
  usually keeps the same page and then does not, unless Android had closed Plannr in the meantime,
  for example to free memory or after a system font size change: then Plannr opens on Home again,
  and Home schedules them.
- The reminder's PDF covers all transactions (the range the Overview opens with; the owner
  confirmed it on 2026-11-29). If it cannot be made, the page says "Couldn't make the PDF, so
  nothing was sent. Try again from Overview." with the reason, and no app opens. A reload or Back
  afterwards makes and sends nothing again. In a plain browser it only says "Send PDF from a
  reminder works in the Plannr app on the phone. Here, use Download PDF." Overview's PDF section
  then shows the reminder's part (also when the PDF failed, and in a plain browser), so if the
  share sheet was closed, tapping Download PDF again makes the same part; it still asks Light or
  Dark.
- For the owner to confirm (`docs/share-and-reminder-pdf-plan.md`, section 10): the button on
  every daily report reminder rather than only when a target is set, and the Whole overview,
  Light PDF when a reminder's part or theme is unknown. (The range is decided: the owner confirmed
  it on 2026-11-29, decision 2.)

### Changed
- **Reminder data.** The `daily_report_times` setting holds a list of `{ time, part, theme }`. A
  plain `"HH:MM"` (older settings and older JSON backups) reads as Whole overview and Light, with
  no migration. `GET /api/notification-times` answers `{ times, reminders }` (`times` as before);
  `PUT` takes `{ reminders }` or the older `{ times }`, and refuses an unknown part or theme with a
  plain message and saves nothing. A build without this change reads the new list as no
  reminders, so once a reminder is saved with this build there is no going back to older builds:
  stay on this build or a newer one. The owner accepted this one-way change on 2026-11-29
  (decision 1).

### Tests
- `test/ws4d-reminder-pdf.test.js` (both passes), `test/notifications.test.js` (the action type,
  which reminders get it, where a tap goes, and the guard in `MainActivity` against running the
  same tap again), `npm run test:share-settings` (the PDF per reminder)
  and `npm run test:remind-send` (new, `test-ui/ws4d-remind-send.js`: the Overview side, with
  recording stand-ins for the plugins). `test/ws4d-docs.test.js` checks that these notes, the
  README, the phone checklist and the plan quote only texts the app has.

## Merged into `main` — Send the PDF to WhatsApp or by email (branch `ws2-c-share`, pull request #13)

Built from 2026-11-25 to 2026-11-28. Merged into `main` on 2026-11-29 (`842381d`). Not released.
Plan: `docs/share-and-reminder-pdf-plan.md`.

### Added
- **Send to WhatsApp and Send by email** on the Overview, next to **Download PDF**, in the app
  only (a plain browser shows Download PDF alone). Each asks Light or Dark, makes the PDF of the
  part chosen there, and opens WhatsApp (or WhatsApp Business) with the PDF attached, where you
  pick the chat, or the mail app with To, Subject and the PDF attached. Nothing is sent until you
  tap Send there.
- **Sending PDFs** settings on Home: "Send PDFs to" (Ask each time, WhatsApp or Email; its button
  is the filled one on the Overview), up to 5 email recipients, and the subject (up to 120
  characters; by default "Plannr report – {date}", where {date} becomes the phone's date).
- **Fallbacks.** WhatsApp not installed, no mail app, or either plugin failing: the share sheet
  opens instead and the page says why, for example "WhatsApp is not installed, so the share sheet
  opened instead."
- **Offline.** The PDF is still made and handed over, with a short note, for example "You're
  offline: WhatsApp will send it when you're back online." On a phone the note needs Android's
  network-state permission (`ACCESS_NETWORK_STATE`, granted at install, no prompt): without it the
  WebView never reports offline, so no note shows (found on the emulator on 2026-11-28). The app
  now requests it (`f417ab6`, also in `ws4-d-remind-send` through its merge of `ws2-c-share`). An
  emulator re-check on 2026-11-28, with the permission, showed the note in airplane mode and no
  note when online.

### Changed
- The PDF's file name (`plannr-overview-<part>-<date>.pdf`, from Download PDF and both Send
  buttons) uses the phone's own date, the same date as the subject's {date} (owner's decision).
  Before, it used the UTC date, so between midnight and 05:30 in India it said the day before.
- `package.json` `engines` asks for Node 22.13.0, where `node:sqlite` needs no flag (F20).

### Safety
- New settings keys only (`share_target`, `share_email_to`, `share_email_subject`); the retired
  `daily_report_*` contact keys are never read, so no address is used that you did not type here.
  `share_email_to` is contact data: a JSON backup has it only when you tick the contacts box. No
  WhatsApp number is stored.

### Project
- **New dependency:** `@capawesome/capacitor-mail-composer`, pinned to exactly 0.2.2 (run
  `npm ci` after merging). WhatsApp needs no dependency: a small local plugin
  (`android/app/src/main/java/com/plannr/app/ShareToPlugin.java`) opens it, and the manifest lists
  WhatsApp and WhatsApp Business under `<queries>`.

### Tests
- `test/ws2c-share-settings.test.js` (both passes), `test/ws2c-share-pdf.test.js`,
  `test/ws2c-pdf-file-name.test.js`, `test/ws2c-mail-composer.test.js`,
  `test/ws2c-share-to-plugin.test.js`, `test/ws2c-field-border.test.js`,
  `test/ws2c-engines.test.js`; `npm run test:share-settings` and `npm run test:share-pdf` (both
  new).

## Merged into `main` — release docs and key backups (branch `ws3-c-release`, pull request #18)

Merged on 2026-11-27. Not released.

### Changed
- **`.gitignore`: key backups and copies.** Names such as `plannr-release.keystore.bak`,
  `key-backup.zip` and `keystore.properties.bak` are now ignored, like the key itself: a zipped or
  renamed key still signs updates. Ordinary `.zip` and `.bak` files are not ignored.
  `test/release-guards.test.js` checks each name, and that no tracked file is a key.

### Docs
- **The owner's debug to release switch round** (owner's decision): `docs/release-plan.md` §6
  gives the steps (back up twice, prove the restore on the emulator with the release APK, then
  uninstall the debug app, install the release APK, restore, verify), with check boxes and stop
  rules in `docs/PHONE-TEST-CHECKLIST.md`. It is the one exception to "never uninstall" and "no
  restore on the owner's phone"; `README.md`, `docs/RELEASE.md`, `SETUP.md`, `HANDOFF.md` and
  `docs/DEVELOPERS.md` say so. After the round the phone no longer needs the laptop's debug key.
- **The strict stop on password lines in `keystore.properties` stays** (owner's decision),
  recorded in `docs/release-plan.md` §6.

## Merged into `main` — Phase 3 (branch `plannr-phase3`, pull request #3)

Fixes from the security and quality review of 2026-11-21
(`docs/security-quality-review-2026-11-21.md`; finding ids in brackets). Pull requests #4 to #8
were merged into `plannr-phase3` on 2026-11-23. Pull request #3 (`plannr-phase3` into `main`) was
merged on 2026-11-27. Not released.

### Changed
- **Overview budget (F4, option (b), decided by the owner).** The budget bar, its "Spent" caption
  and its label now always use the whole project's spend, also when a date range is set. The label
  reads "₹X left of total budget · Budget ₹Y" or "₹X over total budget · Budget ₹Y" (before: "₹X
  left · Budget ₹Y" and "Over budget by ₹X"). With a range set, the caption says "Spent ₹X in
  total"; the range's own figures stay in the cards above. The PDF's budget line uses the same
  figure and words. Before, "left" compared the range's spend with the whole budget.

### Fixed
- **Restore is all or nothing (S3/Q6).** An encrypted restore that failed a check after the backup
  was copied in left the backup's data live while saying the restore had failed. Now the data from
  just before the restore is put back, and the message says "Nothing was changed: your data is as
  it was before." The safety copy is still written first.
- **Contracts (Q3).** A contract and its payment dates are saved together or not at all. Before, a
  date that failed to save left the contract saved with some dates missing.
- **CSV export on the phone (F2).** "Download CSV (for Excel)" saved nothing on the phone while
  saying it was downloading. The CSV files now go through the same path as every other file on the
  Data Backup page: written, checked, then one share sheet with all of them.
- **Overview figures (F3).** The figures no longer show ₹0.00 while loading or after a failed load
  (which read as "nothing spent"). They show "…" while loading and "—" with a message and the
  reason if the load fails.
- **Home (F5).** The "First login — welcome." line, left over from the removed login, is gone.
- **Phone start-up (Q13).** If the phone cannot open the database or plan its upgrade, the page
  says "Plannr could not open your data." and the reason. Before, it stayed blank.
- **Ledger entries (Q14).** An entry and its custom category name are saved in one transaction.
  Before, if the second write failed, the entry stayed saved while the answer was an error, so a
  retry saved it twice.
- **Backup check (Q9).** A JSON backup whose `sequences` names a table without an id column is
  refused with a clear message ("… has no id column, so it cannot have a sequence.") and nothing
  changes. Before, the restore failed with a 500.
- **Move data back (Q4).** The room check also counts the old copy, its rollback journal and the
  other `localStorage` keys. Before, a move back that "fit" could still run out of room (it was
  then rolled back, so nothing was lost).
- **Safety snapshots (Q12).** A snapshot taken by the storage move no longer cuts the
  regular rotation from three snapshots to two. Move snapshots are kept until the move is confirmed
  on the Data Backup page (owner's decision, branch `ws3-b-q12`); after that, from the next
  snapshot written, the newest three snapshots in total remain. The one just written is never
  deleted, and a move back makes the move unconfirmed again.

### Safety
- **A warning about the old storage (Q2).** While the data is still in the WebView's
  `localStorage`, the Storage section of the Data Backup page says that the last few seconds of
  saves can be lost if Plannr is force-stopped or crashes, and to wait a few seconds before
  swiping Plannr away. The move panel says the new storage writes each save straight away.
- **Import refuses badly shaped ledger codes (F1).** A JSON backup whose category or sub-category
  codes are not in the `N.0` / `N.M` form, or whose sub-category sits under the wrong category, is
  refused before anything changes.
- **Android permissions (S7).** The APK no longer asks for the fingerprint and biometric
  permissions, which came from a plugin's dependency and were never used.

### Accessibility
- **Dialogs (F18).** While a confirm or choice dialog is open, Tab and Shift+Tab stay inside it.
  When it closes, keyboard focus goes back to the control that opened it.
- **The bulk-edit table** (Overview and Money Debited) gives every control a name for screen
  readers, for example "Amount, row 3". Nothing visible changes.

### Tools
- `scripts/phone-test.ps1` waits until Home has settled before its offline check, waits up to
  90 s for the PDF's share sheet and reports how long the PDF took.
- **The release key lives outside the project**, in `D:\Keys\plannr\` (`SETUP.md` §2).
  `keystore.properties` stays in the project root and points to it with a relative `storeFile`
  path. `npm run release:android` now also checks that the key file is there before it builds,
  and stops, naming the path, if it is missing. Its "Signing:" line shows the key's path only
  when the release can go ahead; otherwise it says "NOT ready" (or "NOT found" when there is no
  `keystore.properties`) and the reason follows. It reads
  only the `storeFile` line of `keystore.properties`. The key folder must be on the same drive
  as the project (`C:\Keys\plannr\` on a PC with only `C:`); an absolute `storeFile` line, or one
  that starts with a drive letter, is refused. A `keystore.properties` saved with a UTF-8
  byte-order mark is refused too, with its own message (Gradle cannot read the first entry of such
  a file), and so is one saved as UTF-16, which Windows PowerShell 5.1's plain `Out-File` and `>`
  write (Gradle cannot read any of it). A `--dry-run` that would stop now says so and lists no
  steps after the stop.
- **Release docs.** `SETUP.md` and `docs/RELEASE.md` now check the release APK's signature with
  `apksigner verify --print-certs` instead of `keytool -printcert -jarfile`, which can say "Not a
  signed jar file" for a correctly signed APK of this build. `SETUP.md` §8 names the real output,
  `Plannr.apk`. The key-generation command in `docs/release-plan.md` §1.1 writes the key straight
  into `D:\Keys\plannr\`.
- **Version names (decided).** The first public `versionName` is `1.0.0`; `versionCode` keeps
  going up by 1 per published build. `npm run release:android` now turns `1.0` into `1.0.0`
  (before: `1.1`), then bumps the last number (`1.0.0` → `1.0.1`).
- `test/release-guards.test.js` also fails if a `.p12` or `.pem` key file is tracked by git.

### Tests and CI
- CI also runs on pull requests into `plannr-phase3` (`.github/workflows/tests.yml`).
- `npm run test:modal-focus` (`test-ui/c-modal-focus.js`, the F18 check) is part of the full suite
  and of CI.
- **F7.** The `static-hosting` and `offline` UI suites ignore sqlite-wasm's own two-line fallback
  message, and only that, through one shared collector (`test-ui/_console-errors.js`).
  `static-hosting` also checks that every `.wasm` file is served as `application/wasm`.
- **F8 / F9 (partly).** `contract-phase-a` waits for what it reads next (at most 15 s) instead of
  sleeping a fixed time, and its waits let only a timeout pass. The other suites still use fixed
  ports and sleeps.

### Clean-up (nothing visible changes)
- One shared copy, used by both `server.js` and `public/local-api.js`, of the owner queries
  (`core/owner.js`), the IST date stamp (`core/ist-date.js`) and the start-up jobs helper
  (`createStartJobs` in `core/request-queue.js`). One copy of `parsePaise` for the contract pages
  (`PlannrUI.parsePaise` in `public/plannr-ui.js`).
- Two helpers nothing called are gone from `server.js`. `test/c-dead-code.test.js` checks that
  every top-level function in `server.js`, `local-server.js` and `public/local-api.js` is used.

### Docs
- `docs/release-plan.md` (new): what the first public release APK needs: the signing key, version
  numbers, moving from the debug build, the release notes and a checklist. Still a plan, apart
  from the key's new place, the release script's key checks and the version rule (all above).
- `docs/PHONE-TEST-CHECKLIST.md`: the owner's phone round as decided on 2026-11-22. A1: an
  encrypted and a JSON backup on the phone. A2: both copied to the laptop by cable. A3: both
  restored on the emulator and compared, and the install rehearsed there. A4: go only if all of it
  matches. B: `adb -d install -r`, never uninstall. C: the checks for this build. D: clear the data
  from the emulator.
- `docs/share-and-reminder-pdf-plan.md`: Send PDF goes on the existing daily report reminders (ids
  101–105); a payment reminder is a separate, later feature. Still a plan, not built.

## Merged into `main` — Phase 2 (branch `plannr-phase2`, pull requests #1 and #2)

Merged on 2026-11-21. Not released: no public APK has been published yet. The items under "Added
since the first Phase 2 notes" came after the notes further down.

### Added since the first Phase 2 notes

#### Storage on the phone (step 1.4)
- **The phone's database can move to a file.** The Data Backup page has a "Where your data is
  kept" section with **Move to the new storage**: it saves an encrypted backup first, copies the
  data from the WebView's `localStorage` into a database file (the `@capacitor-community/sqlite`
  plugin, pinned at 8.1.1), checks the copy and only then switches. An interrupted move offers
  **Continue** or **Not now**. Afterwards **Move data back** returns to the old storage and
  **Delete the old copy** removes it (only after a backup made since the move).
- A move that runs out of space says so with both numbers (needed and free) and leaves the old
  data untouched.
- **Recovery screen.** If the database file is missing or damaged at start-up, Plannr stops on a
  recovery screen instead of opening empty: use the old copy, or restore an encrypted backup into a
  new file.
- **Android Auto Backup** now includes the database file and its marker. Safety snapshots are no
  longer included; they stay on the phone (this changes the Auto Backup note further down).
- The encrypted backup format is one shared implementation for the phone and the desktop; files
  from either restore on the other.
- A database whose first upgrade failed part-way no longer loses the contract services on the next
  start, and the snapshot from before the upgrade is kept until an upgrade finishes.

#### Fixes from the review (2026-11-21)
- **Old databases (Q1).** A database first made by the two oldest schemas starts again (the dev
  server refused it, and so did the phone after restoring an encrypted backup made from one).
- **Ledger codes (F1).** Ledger codes are escaped wherever they go into a page, so a crafted backup
  cannot put markup into the ledger lists.
- **Home backup banner.** The empty red "Back up now" banner no longer shows on every start when no
  backup is overdue.
- **Dev tools (R2).** A `PLANNR_DB` that is set but empty is refused instead of opening the real
  database. `.gitignore` also covers other key files, `.env` variants and exported data (S9).

#### Project
- The server routes moved into shared modules under `core/` (step 1.3) and the storage work above
  (step 1.4), so the phone and the dev server run the same code. Nothing visible changes.
- CI: GitHub Actions runs `npm test` on Ubuntu and Windows and the UI suites on Ubuntu.
- A short plain-English README with screenshots; technical detail moved to `docs/DEVELOPERS.md`.
- MIT license (`LICENSE`).
- `scripts/phone-test.ps1` runs the phone checks that can be automated over adb.
- `docs/share-and-reminder-pdf-plan.md`: a plan (not built) for sending the PDF to WhatsApp or
  e-mail, also from a reminder.


### Backups and data safety
- **Complete backups.** The JSON backup (format v2) now holds everything needed to rebuild the app
  on a new phone: people, categories and saved custom names as well as all entries. Format v1 files
  still restore. The encrypted backup was already a whole-database copy.
- **Database versioning.** `db.js` has a migration runner on `PRAGMA user_version`, shared by the
  phone and the desktop server. Each upgrade step runs in its own transaction after a safety
  snapshot; data from a newer app version is refused, not misread. See `CONTRIBUTING.md`.
- **Storage limit.** The Data Backup page shows how much of the phone's app storage is used (about
  10 MB), warns at 70% and 90%, and a save that hits the limit says "Storage is full" instead of
  "Something went wrong".
- **Safety snapshots.** Kept in the app's private folder, newest 3 only, gzip-compressed; an
  encrypted restore now takes one first.
- **Android Auto Backup** is limited to the ledger and the safety snapshots, well under 25 MB.

### Safe updates
- `test/release-guards.test.js` fails if the app id (`com.plannr.app`) or the page origin
  (`https://localhost`: `server.androidScheme`, `server.hostname`) would change — either one
  would open an empty database after an update — or if the release key could be committed.
- `npm run release:android` runs every test, raises `versionCode`/`versionName`, runs
  `android:sync` and builds the signed release APK (`--dry-run` to preview).
- `docs/RELEASE.md`: back up the phone, build, install over the old app, check the data.
- `docs/PHONE-TEST-CHECKLIST.md`: the checks only a real phone can do — where the WebView keeps
  the data, the real storage limit, backups with categories, airplane mode, updating over the old
  version, Auto Backup (`bmgr backupnow`, uninstall, reinstall) and a test build without the
  INTERNET permission. All passed on an Android 16 emulator; still to repeat on the phone.

### Fixed (found on the emulator)
- Opening Home no longer pushes Android's "Alarms & reminders" settings screen over the app on
  every start (Android 14+, once notifications are allowed). Reminders use exact alarms only when
  Android already allows them; otherwise Home offers an "Allow on-time reminders" button, and the
  settings screen opens only when it is tapped. Times saved earlier get the same note and button
  when Home opens. `test/notifications.test.js`.
- Saving a backup, a CSV or the PDF no longer says "✗ … timed out after 20s" while the share sheet
  is still open. The share sheet now waits for the user however long they take, so an encrypted
  backup saved after 20 s is now recorded as exported. Closing the sheet without choosing shows a
  plain "Not saved" note instead of a red error, and the Ledger List import says nothing was
  imported. `test/share-sheet.test.js`.
- The Recycle Bin lists deleted items again. With even one item in it, it said "Network error
  loading the Recycle Bin." and showed nothing, so deleted entries could not be restored (a helper
  was defined in the page's other script block). `test-ui/backup-roundtrip.js` now checks it.

### Phone and dev server answer alike (cross-platform plan, steps 1.1 and 1.2)
- `npm test` runs the HTTP test files a second time, against `public/local-api.js` (the phone's
  API code) instead of `server.js`. The tests that differ on the phone are listed with a reason in
  `test/phone-code-differences.json`. Only differences by design are left there: 16 tests of
  dev-server-only features and 1 per-platform answer (`/api/storage`).
- Shared request rules (`request-rules.js`, used by both):
  - Size limits per kind of request: 32 KB normal, 256 KB Save All, 20 MB backup restore. Each
    has its own message, so a long text no longer gets the "save fewer rows" batch message.
  - A body that is not valid JSON gets "Invalid request." on the phone too, instead of a
    misleading "Enter a valid amount".
  - An unknown `/api` request gets a JSON 404 on both.
- The phone's PDF: the Transactions total row was one column too wide. Fixed.
- The PDF and encrypted-backup tests now check the phone's own code in the second pass (through
  test stand-ins for the PDF plugin and the sqlite-wasm database copy).

### Offline first (owner's decision, 2026-11-15)
- The Android app keeps the INTERNET permission. The branch that removed it (`plannr-no-internet`)
  is kept as a reference, not merged; phone checklist check 7 is skipped.
- The core never needs the network, and two tests hold it to that:
  - `test/offline.test.js` runs on both the dev server and the phone code. It checks that no app
    file loads anything from outside and that the PDF page needs nothing from outside. Then it logs,
    edits and deletes entries, backs up and restores, and makes the PDF page while every outside
    connection is refused.
  - `npm run test:offline` opens every page in a real browser with no connection. It logs, edits
    and deletes an entry through the real form, downloads both backups and presses the PDF button,
    and fails on any request outside the app.
- The rule for any future online feature (optional, clearly labelled, used only when the user uses
  it, a clear message offline, never needed for logging data) is in `CONTRIBUTING.md` and the
  cross-platform plan.
- Privacy text (README): "Plannr works fully offline and your data stays on your device. Optional
  features use the internet only when you use them. Android's own Auto Backup may save a copy to
  your Google account."

### Proposals (not implemented)
- `docs/storage-proposal.md`: moving the phone database off `localStorage` (native SQLite plugin
  or sqlite-wasm on OPFS), with a one-time migration plan, a safety snapshot and a way back.

### Desktop server is dev-only
- `server.js` prints `DEV MODE – not used by the phone app` on start, and marks its responses with
  `X-Plannr-Dev-Server`. Pages decide where `/api` goes with `public/runtime-mode.js`: inside the
  app always the in-app database (no probe at all), in a browser `server.js` only with that header.
  The old rule ("the page has an ETag") is gone.
- `express`, `playwright` and `@capacitor/cli` moved to `devDependencies`.

### Retired
- `plannr-start.cmd` — the Windows Task Scheduler launcher that ran `server.js` at logon (it also
  carried a stale comment about Gmail credentials in `.env` for the long-removed Daily Report
  email). The desktop server is no longer meant to run unattended; start it with `npm start` when
  developing.
- `stop-plannr.cmd` — stopped that unattended server. Not needed with `npm start` (Ctrl+C). The
  server still honours a `.plannr-stop` file in the project root.
- `backup-db.cmd` — **kept for now, retiring next.** A scheduled task on the maintainer's PC still
  runs it every night to back up the desktop database (`data/plannr.db`). It will be removed once
  that data has been moved to the phone (export a complete backup from the desktop, restore it on the
  phone) and the scheduled task is turned off. `backup-db.js` stays as a manual desktop tool.
