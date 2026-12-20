# The storage-move emulator tests E1 and E6

Two scripted checks of the step 1.4 storage move (`docs/step-1.4-storage-plan.md` §5.3), run on
the Android emulator only. They were first run on 2026-11-20/21 from scratch scripts that were
never committed and were later lost; on 2026-12-19 they were rebuilt from that session's record and
committed here, with some checks added.

| Test | What it does | Checks |
|---|---|---|
| **E1** `scripts/emulator/e1-update-move.js` | Installs the old build (localStorage storage), saves the full test fixture plus 1,000 typical entries through the app, installs the new build over it, runs the move from the Data Backup page, and checks the result | 15 from November + 10 added |
| **E6** `scripts/emulator/e6-way-back.js` | The same start with 200 entries; the move; "Move data back"; the move again; "Delete the old copy"; then (added) back once more, a move that rolls back and a move killed half-way that "Continue" finishes | 27 from November + 12 added |

Each prints `PASS` or `FAIL` per check, then a total such as
`TOTAL: 25 of 25 checks passed (15 from November 2026, 10 added 2026-12-19)`, and exits 0 only when
every check passed. A record of the run (every check, timings, the marker) is written to
`emu-results/<e1|e6>-<label>.json`, a folder git ignores.

## Emulator only

These tests uninstall Plannr and fill it with test data. **They never run on a phone.**
`scripts/emulator/lib.js` stops with `REFUSED: …` (exit code 3) before any install unless:

- exactly one device is attached (disconnect every phone first);
- its serial is `emulator-<port>` and it is online;
- it says it is an emulator (`ro.kernel.qemu` or `ro.boot.qemu` is 1);
- its virtual device (AVD) is named `plannr-test`.

Every adb call then names that emulator (`adb -s emulator-5554 …`); nothing uses `adb -d`.

## How to run them

1. Start the emulator (Android Studio's Device Manager, or):
   `"%LOCALAPPDATA%\Android\Sdk\emulator\emulator.exe" -avd plannr-test -no-snapshot-save`
   and wait until it has started. `adb devices` must list only `emulator-5554`.
2. Have the two APKs:
   - `--old`: the build a phone had before the move existed, `9d7fd97` (SHA-256 `7dc29db3…a2ef`;
     the owner keeps a copy as `Plannr-debug-realphone-9d7fd97.apk`);
   - `--new`: the build under test, signed with the same key (a debug APK from this repo).
3. From the repo folder:

   ```
   npm run emu:e1 -- --old <old apk> --new <new apk> --label <name>
   npm run emu:e6 -- --old <old apk> --new <new apk> --label <name>
   ```

   `--label` names the record (default: the date and time); `--out <folder>` puts it elsewhere;
   E1 also takes `--entries <n>` (default 1000). adb is found through `ADB`, `ANDROID_HOME`,
   `ANDROID_SDK_ROOT` or `%LOCALAPPDATA%\Android\Sdk`. Playwright drives the app's WebView (debug
   builds only); if its browsers live elsewhere, set `PLAYWRIGHT_BROWSERS_PATH`.
4. E1 takes about 1 minute and E6 about 3 on a fast PC (the November runs took longer). Shut the
   emulator down afterwards.

The Android share sheet (the move's step-1 backup, "Download encrypted backup") is answered inside
the page: the app still writes and checks the file; where the file goes is a person's choice, checked
by hand on the phone (`docs/PHONE-TEST-CHECKLIST.md`).

## What the added checks cover

- **E1:** the marker's per-table row counts and SHA-256 against the database file itself, read on the
  PC with the app's own fingerprint (`core/storage-check.js`), and its `integrity_check`; the safety
  copy from before the move (named in the marker, on the phone, byte for byte the data that was
  moved) and the page's "Not confirmed yet" note; "Delete the old copy" refused until an encrypted
  backup is saved on this install after the move, then (after the page's own "Download encrypted
  backup") asked first, and "Cancel" keeps the copy.
- **E6:** deleting asks first and "Cancel" keeps the copy; back to localStorage once more after the
  delete; a **rollback** (the new file is spoiled between writing and checking it: the move stops,
  removes it and stays on localStorage with every row); a **resume** (the app is force-stopped inside
  the move after the new file is written: reopened on localStorage with every row, "Continue" finishes
  on the file with every row). A test-only pause (`plannr-test-move-delay-ms`,
  `public/storage-native.js`) lands both in the right step, as E3 did.

Both leave out of the row comparison only the backup times that saving an encrypted backup records
in `settings` (`last_encrypted_export_at`, as in November, and since December `last_backup_at` and
`install_encrypted_backup_at`), because the move's own step-1 backup changes them.

## What could not be recovered

- **The November logs and records.** Only the results written into `docs/PHONE-TEST-CHECKLIST.md`
  and `docs/session-report-2026-11-21.md` remain; the runs cannot be compared line by line.
- **The count "E1 16 of 16".** The rebuilt E1 has 15 checks, the same 15 the November RC run printed;
  the November count of 16 included the closing "ALL CHECKS PASSED" line (it counted lines containing
  "PASS"). E6's 27 are all here.
- **E2 to E5** (near the limit, kills in each of the 11 steps, low space, Auto Backup) are not part of
  this; their scripts were recovered from the same record but were not asked for, so they are not
  committed. E6's added rollback and resume checks cover one step each, not E3's eleven.
- **The November emulator.** It started from the real phone's build on a slower PC; timings differ.

## Known result (2026-12-19)

On `3b952ae` (main), E1 passes 25 of 25. E6 passes 38 of 39: the November check "the meter and the
panel no longer count an old copy" fails. E6 reopens the app (a force-stop) right after "Delete the
old copy", and the WebView has not yet written the deletion to disk, so the old copy comes back in
localStorage while the marker says it was deleted (the button is then hidden, and the meter and
Android's backup estimate count the old copy again). With 8 seconds between the delete and the
force-stop it stays deleted. The November run passed on a slower emulator. See the PR for the
details and the decision it needs.
