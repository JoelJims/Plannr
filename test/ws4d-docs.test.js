// The docs for sending the PDF (pull request #13: Send to WhatsApp, Send by email) and for the daily
// report reminders' Send PDF (docs/share-and-reminder-pdf-plan.md). They must say what the code does
// and no more: every button or message a doc names on purpose (in bold, or in "double quotes") must
// be in the app's code word for word, so a doc cannot promise a button or a message the app lacks.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// The code these features live in: the pages, the sharing and reminder modules, and the routes
// that store the settings.
const CODE = [
  'public/overview.html', 'public/home.html', 'public/share-pdf.js', 'public/notifications.js',
  'core/routes/notification-times.js',
].map(read).join('\n');

// The part of a Markdown text from the line that starts with `heading` to the next heading of the
// same or a higher level (or the end).
function section(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(heading));
  assert.ok(start >= 0, `no heading starting with "${heading}"`);
  const level = /^#+/.exec(heading)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#+) /.exec(lines[i]);
    if (m && m[1].length <= level) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}
// Every **bold** run on one line.
const bold = (s) => [...s.matchAll(/\*\*([^*\n]+)\*\*/g)].map((m) => m[1]);
// The text with every run of white space (line breaks and indents too) as one space.
const flat = (s) => s.replace(/\s+/g, ' ');
// Every "double-quoted" run (a quote may wrap onto the next line).
const quoted = (s) => [...flat(s).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
// Every repository path in `backticks`: a name with at least one folder and an extension.
const paths = (s) => [...s.matchAll(/`([\w.-]+(?:\/[\w.-]+)+\.\w+)`/g)].map((m) => m[1]);
// What a doc quotes is in the code, word for word, and every file it names exists.
function claimsHold(part, label) {
  for (const q of quoted(part)) assert.ok(CODE.includes(q), `${label}: "${q}" is in the app's code`);
  for (const p of paths(part)) assert.ok(fs.existsSync(path.join(ROOT, p)), `${label}: ${p} exists`);
}
// The offline note can show on a phone only when the app holds Android's network-state permission:
// without it the WebView never reports offline (found on the emulator on 2026-11-28). The fix is a
// ws2-c-share commit (f417ab6), merged into this branch. While the manifest lacks it, a doc that
// promises the note must say so; once the manifest has it, that warning must go, and the doc still
// names the permission the note depends on.
const NOT_YET = /not yet in `ws4-d-remind-send`/;
function offlineNoteCaveatHolds(text, label) {
  const netState = /android\.permission\.ACCESS_NETWORK_STATE/.test(read('android/app/src/main/AndroidManifest.xml'));
  if (!netState) assert.ok(NOT_YET.test(text) && /`ACCESS_NETWORK_STATE`/.test(text), `${label} says the offline note needs ACCESS_NETWORK_STATE, not yet in this branch`);
  else {
    assert.ok(!NOT_YET.test(text), `the manifest now has ACCESS_NETWORK_STATE: drop the "not yet in ws4-d-remind-send" warning from ${label}`);
    assert.ok(/`ACCESS_NETWORK_STATE`/.test(text), `${label} still names ACCESS_NETWORK_STATE, which the offline note needs`);
  }
}

test('README: What it does lists Send to WhatsApp / Send by email and the reminder Send PDF', () => {
  const what = section(read('README.md'), '## What it does');
  const text = flat(what);
  assert.match(text, /WhatsApp/);
  assert.match(text, /by email/);
  assert.match(text, /nothing is sent until you tap Send/i, 'says nothing is sent without your tap');
  assert.match(text, /share sheet opens instead/, 'the fallback when WhatsApp or a mail app is missing');
  assert.match(text, /offline/i, 'offline');
  assert.match(text, /daily reminders/, 'the reminders');
  const named = bold(what);
  for (const b of ['Send to WhatsApp', 'Send by email', 'Send PDF']) assert.ok(named.includes(b), `names **${b}**`);
  for (const b of named) assert.ok(CODE.includes(b), `**${b}** is a label the app has`);
});

test('CHANGELOG: entries for #13 (Send to WhatsApp / by email) and the reminder Send PDF (#22), both merged into main', () => {
  const log = read('CHANGELOG.md');
  // Pull requests #13 and #22 were merged into main on 2026-11-29 (#13 as 842381d, #22 as 0f935ad),
  // so their sections are headed "Merged into `main`", like the sections merged before them. This
  // branch's own section (ws5-a-decisions) is the one that is not merged yet.
  const DECISIONS = "## Not merged yet — the owner's decisions of 2026-11-29 (branch `ws5-a-decisions`)";
  const REMIND = "## Merged into `main` — the reminder's Send PDF (branch `ws4-d-remind-send`, pull request #22)";
  const SHARE = '## Merged into `main` — Send the PDF to WhatsApp or by email (branch `ws2-c-share`, pull request #13)';
  const share = section(log, SHARE);
  const remind = section(log, REMIND);
  // The file's own place: after the 1.0.0 notes, the section not merged yet, then the merged ones,
  // newest first (#22, #13, ws3-c-release as pull request #18, and Phase 3 as pull request #3).
  const at = (h) => log.indexOf(h);
  const RELEASE = '## Merged into `main` — release docs and key backups';
  const PHASE3 = '## Merged into `main` — Phase 3';
  assert.ok(at('## 1.0.0') < at(DECISIONS) && at(DECISIONS) < at(REMIND) && at(REMIND) < at(SHARE)
    && at(SHARE) < at(RELEASE) && at(RELEASE) < at(PHASE3),
    'order: 1.0.0, ws5-a-decisions (not merged yet), the reminder Send PDF (#22), #13, then the older merged sections');
  // No section is "In review" any more, and the only section not merged is this branch's own.
  const heads = log.split(/\r?\n/).filter((l) => l.startsWith('## '));
  assert.deepStrictEqual(heads.filter((l) => l.startsWith('## In review')), [], 'no section is still In review');
  assert.deepStrictEqual(heads.filter((l) => /not merged/i.test(l)), [DECISIONS], 'only ws5-a-decisions is not merged yet');
  // Each of the two says when it was merged, with its merge commit, and no longer that it is not.
  const intro = (s) => flat(s.slice(0, s.indexOf('\n### ')));
  assert.match(intro(share), /Merged into `main` on 2026-11-29 \(`842381d`\)\./, '#13: merged, with its merge commit');
  assert.match(intro(remind), /Merged into `main` on 2026-11-29 \(`0f935ad`\)/, '#22: merged, with its merge commit');
  for (const [label, s] of [['#13', share], ['#22', remind]])
    assert.doesNotMatch(intro(s), /not merged|No pull request yet/i, `${label} no longer says it is not merged`);
  assert.doesNotMatch(flat(section(log, PHASE3)), /still open/, 'pull request #3 is merged');
  assert.match(share, /branch `ws2-c-share`, pull request #13/);
  assert.match(remind, /branch `ws4-d-remind-send`/);
  const s = flat(share);
  for (const re of [/Send to WhatsApp/, /Send by email/, /To, Subject/, /share sheet opens/, /[Oo]ffline/,
    /[Nn]othing is sent until you tap Send/, /`share_email_to`/, /0\.2\.2/]) assert.match(s, re);
  const r = flat(remind);
  for (const re of [/ids 101–105/, /\(id 201\) has no button/, /swiped away/, /restart/, /all transactions/,
    /Couldn't make the PDF/, /[Nn]othing is sent until you tap Send/, /`\{ time, part, theme \}`/]) assert.match(r, re);
  // Decision 1 (the owner, 2026-11-29): the reminder data change is one-way, and the entry that
  // describes it says so plainly (not in quotes: it is a statement, not a text the app shows).
  const data = flat(section(remind, '### Changed'));
  assert.match(data, /Reminder data\..*no going back to older builds/, 'the reminder data entry says there is no going back to older builds');
  assert.match(data, /owner accepted this one-way change on 2026-11-29/);
  // Decision 2 (2026-11-29): the owner confirmed all transactions as the reminder PDF's range, so it
  // is no longer among the points for the owner to confirm.
  assert.match(r, /covers all transactions \(the range the Overview opens with; the owner confirmed it on 2026-11-29\)/);
  const toConfirm = r.slice(r.indexOf('For the owner to confirm'), r.indexOf('### Changed'));
  assert.ok(toConfirm.length > 0 && !/all transactions/.test(toConfirm), `all transactions is no longer for the owner to confirm: ${toConfirm}`);
  claimsHold(share, 'CHANGELOG #13');
  claimsHold(remind, 'CHANGELOG Send PDF');
  offlineNoteCaveatHolds(s, 'the CHANGELOG #13 entry');
  offlineNoteCaveatHolds(r, 'the CHANGELOG Send PDF entry');
});

test('Phone checklist: check 10 covers sending the PDF and the reminder Send PDF, each check with what you should see', () => {
  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const H = "## 10. Sending the PDF, and the reminder's Send PDF";
  const c10 = section(doc, H);
  assert.ok(doc.indexOf('## 9. ') < doc.indexOf(H) && doc.indexOf(H) < doc.indexOf('## Results'), 'after check 9, before Results');
  const t = flat(c10);
  for (const re of [
    /Send to WhatsApp/, /never tap Send/,                                   // WhatsApp, and nothing goes until Send
    /Send by email/, /To = the address you saved/, /Subject/,               // the mail app with To, Subject, the PDF
    /WhatsApp is not installed, so the share sheet opened instead\./,       // the fallbacks
    /No mail app is set up on this phone, so the share sheet opened instead\./,
    /[Aa]irplane mode/, /You're offline: WhatsApp will send it when you're back online\./,
    /Time for today's report\./, /backup reminder/, /has no button/,        // which reminders have Send PDF
    /Plannr open/, /swipe Plannr away/, /restart the phone/i,               // open, closed, after a restart
    /plannr-overview-pie-/,                                                  // the right PDF
    /Couldn't make the PDF, so nothing was sent\. Try again from Overview\./, // a failed PDF
  ]) assert.match(t, re);
  // Each check says what to do and what you should see.
  const checks = c10.split(/\r?\n(?=- \[ \] )/).slice(1);
  assert.ok(checks.length >= 10, `${checks.length} checks`);
  for (const c of checks) assert.match(flat(c), /You should see/, `says what you should see: ${flat(c).slice(0, 60)}`);
  claimsHold(c10, 'checklist check 10');
  offlineNoteCaveatHolds(t, 'check 10');
  // The real data (review, 2026-11-28): an APK built from a branch never goes on the phone that holds
  // your real data. There check 10 waits until both are in main and runs with the APK under test of a
  // normal round, after its gates (both backups copied off, the same certificate, `adb -d install -r`,
  // stop on anything but Success, never uninstall, C1). C1 alone proves a different APK.
  const GATE = '**Which device, with which APK.**';
  assert.ok(c10.includes(GATE), 'check 10 says which device gets which APK');
  const gate = flat(c10.slice(c10.indexOf(GATE)).split(/\r?\n\r?\n/)[0]);
  for (const re of [/never goes on the phone that holds your real data/, /emulator or on a test device/,
    /merged into `main`/, /APK under test/, /both backups/, /copied off the phone/, /certificate/,
    /`adb -d install -r <APK under test>`/, /`Success`/, /stop and ask/, /never uninstall/, /C1/]) assert.match(gate, re);
  assert.doesNotMatch(t, /only after C1 passes, as check 4\. Before you start/, 'the old gate (C1, which proves a different APK) is gone');
  // A build with the per-reminder PDF saves the reminders in the new form, which older builds read as none.
  assert.match(t, /reads that as no reminders/);
  // Decision 1 (2026-11-29): accepted, and said as plainly as in the CHANGELOG.
  assert.match(t, /no going back to older builds/);
  assert.match(t, /owner accepted this one-way change on 2026-11-29/);
  // One tap runs once, also when Android rebuilds Plannr's screen (MainActivity's guard).
  const once = checks.find((c) => /Don't keep activities/.test(c));
  assert.ok(once, 'a check with Don\'t keep activities');
  assert.match(flat(once), /Send PDF/);
  assert.match(flat(once), /recent apps/);
  assert.match(flat(once), /does not open a second time/);
  assert.match(flat(once), /off afterwards/);
  // Its results table at the end, with a row per check.
  const results = section(doc, '### Check 10: sending the PDF');
  assert.ok(doc.indexOf('## Results') < doc.indexOf('### Check 10: sending the PDF'), 'the results table is under Results');
  const rows = [...results.matchAll(/^\| (10\.\d+)\. /gm)].map((m) => m[1]);
  assert.deepStrictEqual(rows, checks.map((c, i) => `10.${i + 1}`), 'a results row per check, in order');
  claimsHold(results, 'checklist results for check 10');
  // The results note says the same about the real data as the check.
  const note = flat(results);
  assert.match(note, /never install it on the phone that holds your real data/);
  assert.doesNotMatch(note, /then the real phone, after C1 if it holds your real data/);
  // `main` has both features since 2026-11-29 (pull request #13 as 842381d, #22 as 0f935ad), with
  // MainActivity's guard and ACCESS_NETWORK_STATE, so the round for the APK under test (a fresh
  // build from main) includes check 10. On the phone that holds the real data it runs after C1,
  // inside check 4's part for that phone. Its emulator run (the plan's step 8) goes before A3 or
  // after D, never between them: from A3 until D the emulator holds a copy of the real data.
  const all = flat(doc);
  for (const old of [/Check 10 is not part of this round/, /neither feature/, /`main` has neither yet/,
    /`main` does not have it yet/, /Until both are (merged into `main`|in `main`)/, /once both are merged/])
    assert.doesNotMatch(all, old, `main has both features now: ${old}`);
  assert.match(t, /Both were merged into `main` on 2026-11-29/);
  const round = flat(section(doc, "### The owner's phone: the APK under test"));
  assert.match(round, /Check 10 is part of this round/);
  const INSIDE_4 = /after C1, inside check 4's part for the phone that holds your real data/;
  for (const [label, text] of [['check 10', t], ["the owner's round", round], ['the check 10 results note', note]]) {
    assert.match(text, INSIDE_4, `${label}: on the real phone check 10 runs after C1, inside check 4's phone part`);
    assert.match(text, /before A3 or after D, never between them/, `${label}: the emulator run goes before A3 or after D`);
  }
  // The APK under test's own section says what a build from main now has.
  const apk = flat(section(doc, '## The APK under test'));
  assert.match(apk, /pull request #13/);
  assert.match(apk, /pull request #22/);
  assert.match(apk, /check 10/);
});

// The contact keys: what a JSON backup leaves out unless its box is ticked (backup-format.js). A2's
// count and every comparison print them, so each command must look for every one of them:
// share_email_to (Send by email's recipients, which check 10 sets) as well as the daily_report_* keys.
test('Phone checklist: every command that prints the contact keys covers every key in CONTACT_SETTINGS_KEYS', async () => {
  const { CONTACT_SETTINGS_KEYS } = await import(pathToFileURL(path.join(ROOT, 'backup-format.js')).href);
  assert.ok(CONTACT_SETTINGS_KEYS.includes('share_email_to'), 'share_email_to is a contact key');
  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const cmds = doc.split(/\r?\n/).filter((l) => /^\s*node -e /.test(l) && /contact keys/.test(l));
  // A2's count, the three comparisons on the emulator (A3) and C1's comparison on the phone.
  assert.ok(cmds.length >= 5, `${cmds.length} commands print the contact keys`);
  for (const c of cmds) {
    assert.doesNotMatch(c, /s\.key===/, `no command names the keys one by one: ${c.slice(0, 70)}`);
    const list = /\[([^\]]*)\]\.includes\(s\.key\)/.exec(c);
    assert.ok(list, `the contact keys are one list: ${c.slice(0, 70)}`);
    const keys = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepStrictEqual([...keys].sort(), [...CONTACT_SETTINGS_KEYS].sort(), 'every key in CONTACT_SETTINGS_KEYS, and no other');
  }
  // What A2 says about the count names every key, so that "none" is read right.
  const from = doc.indexOf('It prints the number of rows in each table');
  const a2 = flat(doc.slice(from, doc.indexOf('- Optional, a first look', from)));
  for (const k of CONTACT_SETTINGS_KEYS) assert.ok(a2.includes(`\`${k}\``), `A2 names \`${k}\``);
  assert.match(a2, /`CONTACT_SETTINGS_KEYS`/);
});

// scripts/phone-test.ps1 with -AllowExisting changes no ledger data, but it is not read only: it
// force-stops Plannr before each section (Start-Plannr), switches airplane mode for check 4, and
// check 3 saves a JSON backup into the app's cache. The checklist says so, and keeps C3's rule.
test('Phone checklist: phone-test.ps1 is never called read only, and the checklist says what it changes', () => {
  const script = read('scripts/phone-test.ps1');
  for (const s of ['runs only the checks that change no ledger data', '"am force-stop $Pkg"',
    "'cmd connectivity airplane-mode enable'", "'cmd connectivity airplane-mode disable'",
    "Invoke-Tap -Id 'downloadJsonBtn'", 'plannr-backup-.*\\.json'])
    assert.ok(script.includes(s), `phone-test.ps1 still has ${s}`);
  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const all = flat(doc);
  assert.doesNotMatch(all, /phone-test\.ps1[^.]*?(read only|read-only|changes nothing)/, 'no sentence calls phone-test.ps1 read only');
  const WHAT = [/changes no ledger data/, /force-stops Plannr before each section/, /airplane mode on and off/,
    /JSON backup and the Overview PDF into Plannr's cache/, /wait a minute after your last change/];
  const auto = flat(section(doc, '### The automated part: `scripts/phone-test.ps1`'));
  for (const re of WHAT) assert.match(auto, re, `The automated part: ${re}`);
  const s = doc.indexOf('5. **Verify.**');
  assert.ok(s >= 0, 'step 5 of Moving your real data');
  const verify = flat(doc.slice(s, doc.indexOf('6. **Keep the old copy**', s)));
  for (const re of WHAT) assert.match(verify, re, `Moving your real data, step 5: ${re}`);
  assert.match(verify, /as in C3/);
  // C3's own rule stays.
  assert.match(all, /It force-stops Plannr, and while the data is in `localStorage` a kill can lose the last seconds of saves: wait a minute after your last entry before you run it\./);
});

// Decision 3 as built since 2026-12-05 (public/notifications.js): a change on Home keeps the shown
// notifications of the reminders it did not change, but each Home load schedules every daily report
// reminder again, which clears them from the shade and sets each one's wakeup alarm again, so that
// the next reminder after a Home load alerts and wakes the phone. With no Home load between two
// reminders, the second runs on the plugin's follow-up alarm (no wakeup) and comes silently if the
// first is still showing, with no change at all (as before this branch) and after a change that kept
// the first: that limit is not only a kept reminder's, and no doc may promise that every day's
// reminder alerts. The CHANGELOG, the plan and the phone checklist say so plainly, with the cases
// where a change clears them all, and none of them still says that opening Home keeps them.
test('Decision 3 docs: a change keeps the other shown reminders; each Home load schedules every reminder again, and why', () => {
  const log = flat(section(read('CHANGELOG.md'), "## Not merged yet — the owner's decisions of 2026-11-29"));
  for (const re of [
    /A change on Home \(a time added or removed, a PDF or Theme changed\) keeps the notifications of the reminders it did not change/,
    /[Oo]pening Home schedules every daily report reminder again/,
    /clears the daily report reminders from the shade each time Home opens/,
    /Each Home load sets every reminder's alarm again with the alarm that wakes the phone and is allowed while the phone is idle, and takes the reminder out of the shade, so the next reminder after a Home load alerts and wakes the phone/,
    // The fallback. Rewritten on 2026-12-10 (recheck of #23): this pinned "the shade or the stored
    // reminders cannot be read", which was not true for a time added at the end when getPending()
    // fails: then nothing is removed, and a showing reminder whose id is still its position is kept.
    /A change still clears them all from the shade and schedules every reminder again in two cases: when the shade, or which reminders are still scheduled, cannot be read \(`getDeliveredNotifications\(\)` or `getAll\(\)` fails\); and when the stored reminders cannot be read \(`getPending\(\)` fails\) and the change is more than a time added at the end \(it then removes them all first; Known limitations below\)\./,
    /If the stored reminders cannot be read and only a time was added at the end, it removes none, and a showing reminder is kept as above only if its id still matches its position in the time-sorted list\./,
    /Alarms & reminders permission for Plannr was allowed or taken away since they were last scheduled/,
    // The known limit: no Home load between two reminders, with no change at all or after a change that kept the first.
    /Known limit: opening Home helps only when it happens between two reminders\. When a reminder comes and Home does not open before its next day's reminder, that one comes on the plugin's follow-up alarm \(no wakeup, not while the phone is idle\), and if the first is still showing, it comes silently\. That is so with no change at all, as it was before this branch, and also after a change that kept the first in the shade; a change that schedules the first again \(it was not showing, or it changed\) gives it the wakeup alarm\./,
    /Tapping the reminder or swiping it away makes the next one alert again, but it still comes on the follow-up alarm unless Home opens first/,
  ]) assert.match(log, re, `CHANGELOG ws5-a-decisions: ${re}`);
  assert.doesNotMatch(log, /Opening Home no longer clears/, 'the CHANGELOG no longer says opening Home keeps them');
  assert.doesNotMatch(log, /The one exception/, 'a change clears them all in more than one case');
  assert.doesNotMatch(log, /each day's reminder alerts/, 'Home loads make the next reminder alert, not every day\'s');
  assert.doesNotMatch(log, /Known limit: between a change and the next time Home opens/, 'the limit is not only a kept reminder\'s');
  assert.doesNotMatch(log, /the shade or the stored reminders cannot be read/, 'a time added at the end does not clear them all when only getPending() fails');
  // What the fallback sentences say is what the code does: staleReminderIds reads the stored records
  // (getPending) only for a change that is more than a time added at the end, and then removes every
  // daily report reminder's notification; with no records the ids are positions; keptShowing keeps
  // none when the shade (getDeliveredNotifications) or the scheduled ones (getAll) cannot be read.
  const n = read('public/notifications.js');
  assert.match(n, /if \(!byPosition\.length\) return \[\];[^\n]*\r?\n {2}const records = await storedDaily\(\);\r?\n {2}if \(!records\) return \[\.\.\.SLOT_IDS\];/, 'only times added at the end: nothing is read or removed');
  assert.match(n, /if \(!records\) return reminders\.map\(\(_, i\) => SLOT_IDS\[i\]\);/, 'no records: ids by position');
  assert.match(n, /async function keptShowing\(wanted\) \{\r?\n {2}try \{\r?\n {4}const shown = new Set\(\(\(await LocalNotifications\.getDeliveredNotifications\(\)\)[^\n]*\r?\n[^\n]*\r?\n {4}const records = new Map\(\(\(await LocalNotifications\.getAll\(\{ state: 'SCHEDULED' \}\)\)[^\n]*\r?\n[^\n]*\r?\n {2}\} catch \{ return new Set\(\); \}\r?\n\}/, 'keptShowing keeps none when either cannot be read');

  const order = section(read('docs/share-and-reminder-pdf-plan.md'), '## 10. ');
  const d3 = flat(order.slice(order.indexOf('**A notification already in the shade that no longer fits goes by itself**'), order.indexOf('**When scheduling the reminders again fails**')));
  for (const re of [
    /after a change on Home, a reminder that is showing and still scheduled exactly as wanted is neither cancelled nor scheduled again/,
    /if either cannot be read, every reminder is scheduled again/,
    /[Ee]ach time Home opens, every reminder is scheduled again/,
    /clears the daily report reminders from the shade and sets each one's alarm again, so that the next reminder after a Home load alerts and wakes the phone/,
    /allowed or taken away since it was last scheduled/,
    // The known limit: no Home load between two reminders, with no change at all or after a change that kept the first.
    /Known limit: with no Home load between two reminders, the second runs on that follow-up alarm, and comes silently if the first is still showing\. That is so with no change at all \(as before this branch\) and after a change that kept the first in the shade; a change that schedules the first again gives it the wakeup alarm\. Tapping the first or swiping it away makes the second alert, still on the follow-up alarm\./,
    /`docs\/PHONE-TEST-CHECKLIST\.md` 10\.13/,
  ]) assert.match(d3, re, `plan, decision 3: ${re}`);
  assert.doesNotMatch(d3, /each day's reminder alerts/, 'plan: Home loads make the next reminder alert, not every day\'s');
  assert.doesNotMatch(d3, /Until Home opens again, a reminder kept after a change runs on that follow-up alarm/, 'plan: the limit is not only a kept reminder\'s');

  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const c10 = section(doc, "## 10. Sending the PDF, and the reminder's Send PDF");
  const check = flat(c10.split(/\r?\n(?=- \[ \] )/).find((c) => c.startsWith('- [ ] **10.13.')) || '');
  // 10.13 was rewritten for the build after #23 (steps (a) to (e)), so its title, its permission
  // step and its results row are pinned in their new words; the 10.13 test at the end pins the rest.
  for (const re of [
    /\*\*10\.13\. Reminders in the shade: a change, a delete or an added time keeps the other reminders; loading Home clears them; a backup clears the backup reminder\*\*/,
    // Before the times are added, Alarms & reminders is allowed, or the reminders come late.
    /Before you start: .*Android must let the reminders come on time \(without it, Android 14 and later can deliver a reminder minutes late\)\. If Home shows \*\*Allow on-time reminders\*\*, tapping it opens Android's \*\*Alarms & reminders\*\* setting for Plannr.* Then, on Home, add three times/,
    /since the times were added/,
    /each time Home loads it schedules every reminder again/,
    /You should see/,
  ]) assert.match(check, re, `checklist 10.13: ${re}`);
  assert.doesNotMatch(check, /after the reminders came/, '10.13: the exception is about a change since the times were added');
  assert.match(flat(section(doc, '### Check 10: sending the PDF')),
    /\| 10\.13\. Reminders in the shade \(a build after #23; not run yet on a real phone\) \| \(a\) another reminder's Theme changed: both shown stay; \(b\) the first of two shown deleted: only it goes; \(c\) an earlier time added: the 4-minute one stays; \(d\) Home again: it goes, the backup reminder stays; \(e\) a JSON backup saved on the device: the backup reminder goes and Home does not bring it back \(or: not run, and why\) \|/);
});

test('Plan: the status, build steps 2 and 7 done, what is left, and the open question decided', () => {
  const plan = read('docs/share-and-reminder-pdf-plan.md');
  const top = plan.slice(0, plan.indexOf('## 1. '));
  const t = flat(top);
  assert.doesNotMatch(t, /Not built yet: the reminder \*\*Send PDF\*\* action/, 'the old "not built yet" line is gone');
  assert.match(t, /Built on 2026-11-28/);
  for (const re of [/`daily_report_times` holds a list of `\{ time, part, theme \}`/, /ids 101–105/,
    /\/overview\.html\?send=1&part=<part>&theme=<theme>/, /all transactions/,
    /Couldn't make the PDF, so nothing was sent\. Try again from Overview\./]) assert.match(t, re);
  // What is left: the emulator run (step 8, by the orchestrator), the real phone, the owner, desktop later.
  assert.match(t, /Left: .*Step 8, the emulator run.*orchestrator/);
  assert.match(t, /real phone/i);
  assert.match(t, /Step 9, desktop/);
  // Both parts were merged into main on 2026-11-29: part 1 (#13) as 842381d, part 2 (#22) as 0f935ad.
  for (const old of [/built, not merged/, /no pull request yet/, /waits until both parts are merged/, /Until then it runs/])
    assert.doesNotMatch(t, old, `both parts are merged now: ${old}`);
  assert.match(t, /Status: \*\*built, and merged into `main` on 2026-11-29\./);
  assert.match(t, /pull request #13, merged into `main` on 2026-11-29 as `842381d`/);
  assert.match(t, /pull request #22, merged into `main` on 2026-11-29 as `0f935ad`/);
  // So the real phone gets check 10 with the owner's APK under test, as the checklist says.
  assert.match(t, /after C1, inside check 4's part for the phone that holds the real data/);
  assert.match(t, /before A3 or after D, never between them/);
  offlineNoteCaveatHolds(t, 'the plan status');
  // Decision 1 (2026-11-29): the reminder data change is one-way, said where the data is described.
  assert.match(t, /Reminder data \(step 2\)\..*no going back to older builds/);
  assert.match(t, /owner accepted this one-way change on 2026-11-29/);
  for (const q of quoted(top)) assert.ok(CODE.includes(q), `plan status: "${q}" is in the app's code`);
  // The build order marks what is done; step 8's emulator run is not.
  const order = section(plan, '## 10. ');
  // One numbered step: its line and the indented lines under it.
  const step = (n) => {
    const lines = order.split(/\r?\n/);
    const i = lines.findIndex((l) => l.startsWith(`${n}. `));
    assert.ok(i >= 0, `build step ${n}`);
    let j = i + 1;
    while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
    return flat(lines.slice(i, j).join('\n'));
  };
  for (const n of [1, 2, 3, 4, 5, 6, 7]) assert.match(step(n), /\*\*Done 2026-11-2[58]/, `step ${n} is marked done`);
  assert.match(step(2), /Done 2026-11-28/);
  assert.match(step(7), /Done 2026-11-28/);
  assert.match(step(8), /check 10/);
  assert.match(step(8), /not done yet/i);
  // The open question about the button is decided, and no longer open.
  const open = flat(order.slice(order.indexOf('Open questions')));
  assert.doesNotMatch(open, /only when a target is set, or always/);
  assert.match(flat(order), /Decided in the build \(2026-11-28\), for the owner to confirm/);
  assert.match(flat(order), /every daily report reminder/);
  // Decision 1 is listed with the decided points.
  const decided = flat(order.slice(order.indexOf('Decided:'), order.indexOf('Decided in the build')));
  assert.match(decided, /one-way.*2026-11-29.*no going back to older builds/);
  // Decision 2: the range, all transactions, moved from "for the owner to confirm" to decided.
  const toConfirm = flat(order.slice(order.indexOf('Decided in the build'), order.indexOf('Open questions')));
  assert.match(decided, /\*\*The range is all transactions\*\* \(owner, 2026-11-29, decision 2\)/);
  assert.doesNotMatch(toConfirm, /all transactions/, 'no longer waiting for the owner');
  // Decisions 3, 4 and 5 of 2026-11-29 are recorded there too, with the date.
  for (const n of [3, 4, 5]) assert.match(decided, new RegExp(`\\(owner, 2026-11-29, decision ${n}\\)`), `decision ${n}`);
  for (const q of quoted(order)) assert.ok(CODE.includes(q), `plan section 10: "${q}" is in the app's code`);
  // The Files table names the address the code really opens.
  assert.match(section(plan, '## 8. '), /`\?send=1&part=<part>&theme=<theme>`/);
});

// The owner's decisions of 2026-12-06 for pull request #23 (branch ws5-a-decisions), as built by
// a3d9a77 and 46dba1e: Home loads keep scheduling every reminder again (decided, no longer a
// question); deleting a reminder clears only its own notification, and adding a time clears none
// (each reminder keeps its id, read from the plugin's stored records); any successful backup, JSON
// or encrypted, resets the backup reminder (core/routes/backup-reminder.js, last_backup_at). The
// docs record them and no longer say the old things: ids by position, only an encrypted backup
// counting, a JSON backup changing nothing.
test('Decisions of 2026-12-06: recorded in the CHANGELOG and the plan; the sentences they made wrong are gone', () => {
  const log = flat(section(read('CHANGELOG.md'), "## Not merged yet — the owner's decisions of 2026-11-29"));
  for (const re of [
    /On 2026-12-06 the owner decided three more points for this pull request \(#23\)/,
    /Removing a time removes only that reminder's notification, and adding a time removes none \(the owner's decision of 2026-12-06\)/,
    /\*\*Each daily report reminder keeps its notification id\*\*/,
    /a new reminder takes the lowest free id, and a removed one frees its id/,
    /`getPending\(\)`/,
    /the owner kept it on 2026-12-06: Home loads keep scheduling every reminder again/,
    /It is no longer an open question/,
    /\*\*Any successful backup, JSON or encrypted, resets the backup reminder\*\* \(the owner's decision of 2026-12-06\)/,
    /These backups count: the JSON backup, the encrypted full backup, the Ledger List import's automatic safety backup and the storage move's backup/,
    /A CSV export never counts/,
    /`last_backup_at`/, /`\{ kind: 'json' \}`/, /`lastBackupAt`/,
    /`last_encrypted_export_at` and `lastExportAt` keep their meaning/,
    /"Warns you when a backup is overdue\."/,
  ]) assert.match(log, re, `CHANGELOG ws5-a-decisions: ${re}`);
  for (const old of [/by position, so each later reminder/, /moves up one/, /each moves down one/,
    /Known limit: only an encrypted backup counts/, /for the owner to confirm in the pull request; keeping a shown reminder on Home loads/])
    assert.doesNotMatch(log, old, `CHANGELOG: no longer ${old}`);
  // Every text the CHANGELOG quotes from Home is in Home.
  assert.ok(read('public/home.html').includes('Warns you when a backup is overdue.'));

  const order = section(read('docs/share-and-reminder-pdf-plan.md'), '## 10. ');
  const decided = flat(order.slice(order.indexOf('Decided:'), order.indexOf('Decided in the build')));
  for (const re of [
    /\*\*Home loads keep scheduling every reminder again\*\* \(owner, 2026-12-06\)\..*no longer an open question/,
    /\*\*Deleting a reminder clears only its own notification\*\* \(owner, 2026-12-06\)\..*keeps its notification id \(101–105\) for as long as it exists/,
    /If the records cannot be read, the ids are positions, as before/,
    /\*\*Any successful backup, JSON or encrypted, resets the backup reminder\*\* \(owner, 2026-12-06\)\..*the Ledger List import's automatic safety backup.*A CSV export does not count/,
    /the owner kept it on 2026-12-06/,
    /removing a time removes only that reminder's shown notification, adding a time removes none/,
  ]) assert.match(decided, re, `plan, Decided: ${re}`);
  for (const old of [/The ids are slots by position/, /for the owner to confirm in the pull request; keeping shown reminders on Home loads too/])
    assert.doesNotMatch(decided, old, `plan: no longer ${old}`);
  for (const q of quoted(order)) assert.ok(CODE.includes(q), `plan section 10: "${q}" is in the app's code`);

  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const all = flat(doc);
  for (const old of [/changes nothing in Plannr/, /the time of your previous encrypted backup/,
    /only while an encrypted backup is overdue/, /no encrypted backup yet/])
    assert.doesNotMatch(all, old, `checklist: no longer ${old}`);
  const c10 = section(doc, "## 10. Sending the PDF, and the reminder's Send PDF");
  const c105 = flat(c10.split(/\r?\n(?=- \[ \] )/).find((c) => c.startsWith('- [ ] **10.5.')) || '');
  assert.match(c105, /only while a backup is overdue: no backup \(JSON or encrypted\) saved within the days set/);
  assert.match(all, /the file still carries the time of your previous backup/);
  assert.match(all, /A JSON backup changes none of your data\. With this build, a saved one is recorded as your last backup, so it resets the backup reminder/);
  claimsHold(c10, 'checklist check 10');

  const storage = flat(read('docs/step-1.4-storage-plan.md'));
  assert.match(storage, /\*\*Changed on 2026-12-06\*\*.*`mark-exported` now takes `\{ kind \}`/);
  assert.match(storage, /`lastExportAt` \(`last_encrypted_export_at`\) keeps its meaning/);
});

// The edges of the changes of 2026-12-06 (a3d9a77, 46dba1e), logged as the owner asked ("If the
// plugin can't, log it as a known limitation and explain why"): a removal the plugin refuses leaves
// that one notification in the shade (cancel() keeps a shown one; a Home load schedules only the
// reminders that exist); with no stored records the ids fall back to positions; an encrypted
// restore brings back the file's own backup times. The choices the build made on its own are
// marked for the owner to confirm in #23. Each statement is checked against the code it describes.
// Rewritten on 2026-12-12: the owner confirmed every choice made in the build for #23 (rows 2 to 6
// of the list of known limits), so none is "for the owner to confirm" any more.
test('Decisions of 2026-12-06: their known limitations are logged, and the owner confirmed the choices made in the build on 2026-12-12', () => {
  const log = section(read('CHANGELOG.md'), "## Not merged yet — the owner's decisions of 2026-11-29");
  const known = flat(section(log, '### Known limitations'));
  for (const re of [
    /\*\*A deleted reminder's notification stays if the plugin refuses to remove it\.\*\*/,
    /until you tap it or swipe it away, or until a new reminder takes its id/,
    /`cancel\(\)` only stops what is still to come and keeps a shown notification, and a Home load schedules only the reminders that still exist\. Confirmed by the owner on 2026-12-12\./,
    /\*\*When the plugin's stored records cannot be read\*\* \(`getPending\(\)` fails\), the ids are positions in the time-sorted list, as before 2026-12-06/,
    /Then any change on Home but a time added at the end removes every daily report reminder's notification from the shade \(101–105\), the unchanged ones too\./,
    /after a delete the ids are no longer in time order, so positions could remove an unchanged reminder's notification and leave the changed or deleted one's, whose Send PDF would make the old PDF \(found in the review of #23 on 2026-12-07\)\. Chosen in the build and confirmed by the owner on 2026-12-12\./,
    /\*\*An encrypted restore brings back the file's own backup times\.\*\*.*`last_backup_at` and `last_encrypted_export_at`/,
    /A JSON restore leaves both as they are\. The storage move does not count a restored time: every encrypted restore clears its own record, `install_encrypted_backup_at`\. Confirmed by the owner on 2026-12-12\./,
  ]) assert.match(known, re, `CHANGELOG Known limitations: ${re}`);
  const changed = flat(section(log, '### Changed'));
  assert.match(changed, /that these two count was chosen in the build and confirmed by the owner on 2026-12-12/);
  assert.match(changed, /For `last_backup_at` this was chosen in the build and confirmed by the owner on 2026-12-12\./);
  assert.match(flat(section(log, '### Docs')), /\*\*The choices for the owner to confirm in #23 are confirmed\*\* \(the owner, 2026-12-12\): the Ledger List import's and the storage move's backups count; a JSON restore never writes `last_backup_at`; an encrypted restore brings back the file's own backup times; with no stored records, a change removes every daily report reminder's notification; a deleted reminder's notification may stay if the plugin refuses to remove it\. The follow-up-alarm limit stays accepted, as decided on 2026-12-06\./);
  assert.doesNotMatch(flat(log), /for the owner to confirm in #23\.|for the owner to decide in #23/, 'nothing is left for the owner to confirm or decide in #23');
  // What the limitations say is what the code does.
  const n = read('public/notifications.js');
  assert.match(n, /async function removeShown\(ids\) \{[\s\S]*?catch \{ return \[\]; \}/, 'a refused removal is caught and removes nothing');
  assert.match(n, /if \(!records\) return reminders\.map\(\(_, i\) => SLOT_IDS\[i\]\);/, 'no records: ids by position');
  assert.match(n, /if \(!records\) return \[\.\.\.SLOT_IDS\];/, 'no records: a change removes every daily notification');

  const order = section(read('docs/share-and-reminder-pdf-plan.md'), '## 10. ');
  const decided = flat(order.slice(order.indexOf('Decided:'), order.indexOf('Decided in the build (2026-11-28)')));
  assert.match(decided, /Known limitation: if the plugin refuses that removal, the notification stays until it is tapped or swiped away, or until a new reminder takes its id/);
  assert.match(decided, /If the records cannot be read, the ids are positions, as before \(`idsFor` in `public\/notifications\.js`\), and a change removes every daily report reminder's notification, as after a delete the ids may no longer be in time order \(`staleReminderIds`; chosen in the build on 2026-12-07, confirmed by the owner on 2026-12-12\)/);
  assert.match(decided, /Chosen in the build and confirmed by the owner on 2026-12-12: the Ledger List import's safety backup and the storage move's backup count; a JSON restore never writes `last_backup_at`/);
  assert.doesNotMatch(decided, /for the owner to confirm in (pull request )?#23|for the owner to decide in #23/);
  for (const q of quoted(order)) assert.ok(CODE.includes(q), `plan section 10: "${q}" is in the app's code`);

  // The comparison note a885b5b added is wrapped like the rest of the checklist's text.
  const lines = read('docs/PHONE-TEST-CHECKLIST.md').split(/\r?\n/);
  const at = lines.findIndex((l) => l.includes('request #23) is never in a JSON backup'));
  assert.ok(at > 0, 'the note on last_backup_at is there');
  for (const l of lines.slice(at - 1, at + 4)) assert.ok(l.length <= 100, `wrapped at 100: ${l}`);
});

// The owner's decision of 2026-12-12 in #23 (rows 1 and 7 of the list of known limits): a JSON file
// can no longer set a backup time, a time in the future counts as now, and the storage move counts
// only an encrypted backup saved on this install. Until then the docs logged it as a known
// limitation (a JSON restore wrote the file's last_encrypted_export_at). Each statement is checked
// against the code it describes; test/backup-reminder.test.js and
// test/backup-encrypted-restore.test.js show it over HTTP, both hosts.
test('Decision of 2026-12-12: no backup time from a JSON file or from the future, and the storage move counts only an encrypted backup saved on this install', () => {
  const log = section(read('CHANGELOG.md'), "## Not merged yet — the owner's decisions of 2026-11-29");
  const known = flat(section(log, '### Known limitations'));
  for (const gone of [/A JSON restore brings back the file's `last_encrypted_export_at`/, /can set a false time for the last backup/,
    /keeps it off until/, /Whether to change this is for the owner to decide/])
    assert.doesNotMatch(known, gone, `no longer a known limitation: ${gone}`);
  assert.match(known, /No longer a limit \(fixed on 2026-12-12\): a JSON file can no longer set the last backup time, and a time in the future no longer keeps the reminder off \(Changed, above\)\./);
  const changed = flat(section(log, '### Changed'));
  for (const re of [
    /`last_backup_at` and `last_encrypted_export_at` belong to this install, not to the data: a JSON backup leaves them out, and a JSON restore never writes them, even from a file that has them \(`DEVICE_SETTINGS_KEYS` in `backup-format\.js`\)\. Old v1 and v2 files that carry them still import; only these keys are ignored\./,
    /\*\*A backup time in the future counts as now\*\* \(the owner's decision of 2026-12-12\)\. The first read that finds one \(`GET \/api\/backup\/reminder`, and every answer built the same way\) stores now in its place/,
    /\*\*The storage move deletes the old copy only after an encrypted backup saved on this install\*\* \(the owner's decision of 2026-12-12\)\. An encrypted backup now also stamps `install_encrypted_backup_at`; `GET \/api\/backup\/reminder` answers it as `installEncryptedBackupAt`, and \*\*Delete the old copy\*\* reads it instead of `lastExportAt`\./,
    /every encrypted restore clears it \(the restore route and the recovery screen's restore, `forgetInstallBackupTime`\), so a time that came back with a restore never counts\. The old copy still stays until you confirm \(Q12\)\./,
  ]) assert.match(changed, re, `CHANGELOG Changed: ${re}`);
  const tests = flat(section(log, '### Tests'));
  assert.match(tests, /that `last_backup_at` and `last_encrypted_export_at` are never in a JSON backup or set by a JSON restore \(an edited file with a recent or future time does not silence the reminder, and an old v1 file that has the field still imports\), that a time in the future counts as now/);
  assert.match(tests, /check that a restored or edited time never unlocks \*\*Delete the old copy\*\*, that an encrypted backup saved on this install does, and that it still asks you to confirm first \(Q12\)/);
  const order = section(read('docs/share-and-reminder-pdf-plan.md'), '## 10. ');
  const decided = flat(order.slice(order.indexOf('Decided:'), order.indexOf('Decided in the build (2026-11-28)')));
  assert.match(decided, /\*\*No backup time from a JSON file or from the future\*\* \(owner, 2026-12-12\)\. A JSON backup leaves `last_encrypted_export_at` out and a JSON restore ignores it/);
  assert.match(decided, /The storage move deletes the old copy only after an encrypted backup saved on this install \(`install_encrypted_backup_at`, which every encrypted restore clears\), never because of a restored time, and still only after you confirm \(Q12\)\./);
  for (const q of quoted(order)) assert.ok(CODE.includes(q), `plan section 10: "${q}" is in the app's code`);
  // No doc says a restore can set a false backup time any more, and none says it cannot (the old,
  // wrong sentence).
  const wrong = /cannot set a false time for the last backup|a restore never sets a false "last backup" time|an edited one could silence|can set a false time for the last backup/;
  for (const [label, text] of [['CHANGELOG', flat(log)], ['plan section 10', flat(order)],
    ['backup-format.js', flat(read('backup-format.js'))], ['core/routes/backup-reminder.js', flat(read('core/routes/backup-reminder.js'))]])
    assert.doesNotMatch(text, wrong, `${label}: no stale sentence on a false backup time`);

  // What it says is what the code does.
  const bf = read('backup-format.js');
  assert.match(bf, /export const DEVICE_SETTINGS_KEYS = \['last_backup_at', 'last_encrypted_export_at', 'install_encrypted_backup_at'\];/);
  assert.match(bf, /tables\.settings = tables\.settings\.filter\(\(r\) => !DEVICE_SETTINGS_KEYS\.includes\(r\.key\)\);/, 'a JSON backup leaves them out');
  assert.match(bf, /if \(DEVICE_SETTINGS_KEYS\.includes\(r\.key\)\) continue;/, 'a JSON restore skips them');
  const br = read('core/routes/backup-reminder.js');
  assert.match(br, /const lastExportAt = await getBackupTime\('last_encrypted_export_at'\);\s*const lastBackupAt = laterStamp\(await getBackupTime\('last_backup_at'\), lastExportAt\);/);
  assert.match(br, /if \(!\(then > now\.getTime\(\)\)\) return value;\s*const stamp = toUtcStamp\(now\);\s*await setSetting\(key, stamp\);/, 'a time in the future is stored as now');
  assert.match(br, /encrypted: \['last_encrypted_export_at', 'last_backup_at', INSTALL_ENCRYPTED_BACKUP_KEY\],/);
  assert.match(br, /export const INSTALL_ENCRYPTED_BACKUP_KEY = 'install_encrypted_backup_at';/);
  assert.match(read('core/routes/backup.js'), /await restore\(plain\);[\s\S]*?await forgetInstallBackupTime\(adapter\);[\s\S]*?res\.json\(\{ ok: true, snapshot \}\);/, 'the restore route clears it after a restore');
  assert.match(read('public/storage-recovery.js'), /await a\.replaceWith\(plain\);[\s\S]{0,300}await forgetInstallBackupTime\(a\);/, 'the recovery screen\'s restore clears it too');
  assert.match(read('public/storage-move-ui.js'), /return \(await r\.json\(\)\)\.installEncryptedBackupAt \|\| null;/);
  assert.match(read('core/storage-move.js'), /if \(confirmed !== true\) throw new MoveError\('confirm', 'Deleting the old copy cannot be undone\./, 'Q12: still only after you confirm');
  assert.match(read('test/backup-reminder.test.js'), /test\('reminder: an edited JSON file with a recent or future last_encrypted_export_at does not silence the reminder'/);
  assert.match(read('test/backup-reminder.test.js'), /test\('fixed clock: a backup time in the future counts as now, and the reminder counts from then'/);
  assert.match(read('test/backup-encrypted-restore.test.js'), /test\('the storage move counts only an encrypted backup saved on this install: a restored or edited time never unlocks it'/);
});

// The owner's decision of 2026-12-06: "Silent/weaker reminders when Home isn't opened between days:
// accept for now. Log it as a known limitation in the CHANGELOG and docs, and add a planned task
// "native reminder scheduling" with a rough size estimate." The repository had no list of planned
// work, so the share-PDF plan gets a section 11, Planned. The task says what it would do, what it
// touches, its risks and a size in working days, and any new dependency needs the owner's approval.
// The plugin lines it names are checked in the installed plugin.
test('Decision of 2026-12-06: the follow-up-alarm limit is a known limitation, accepted, and native reminder scheduling is planned with a size', () => {
  const log = section(read('CHANGELOG.md'), "## Not merged yet — the owner's decisions of 2026-11-29");
  const known = flat(section(log, '### Known limitations'));
  for (const re of [
    /\*\*With no Home load between two days of a reminder, the second day's one comes on a weaker alarm, and silently while the first still shows\.\*\* Accepted by the owner on 2026-12-06, for now\./,
    /Known limit: opening Home helps only when it happens between two reminders\./,
    /Opening Home sets every reminder's wakeup alarm again\./,
    /`AlarmManager\.RTC` \(`TimedNotificationPublisher\.kt` lines 50-77\)/,
    /`setOnlyAlertOnce\(true\)` \(`LocalNotificationManager\.kt` line 199\)/,
    /The fix is a planned task, \*\*native reminder scheduling\*\*: about 3 to 5 working days \(`docs\/share-and-reminder-pdf-plan\.md`, section 11/,
  ]) assert.match(known, re, `CHANGELOG Known limitations: ${re}`);
  assert.doesNotMatch(flat(section(log, '### Added')), /Known limit: opening Home/, 'the limit moved from Added to Known limitations');

  const plan = read('docs/share-and-reminder-pdf-plan.md');
  const top = plan.slice(0, plan.indexOf('## 1. '));
  assert.match(flat(top), /Left: .*\*\*Planned: native reminder scheduling\*\* \(section 11\)/);
  for (const q of quoted(top)) assert.ok(CODE.includes(q), `plan status: "${q}" is in the app's code`);
  const order = section(plan, '## 10. ');
  const decided = flat(order.slice(order.indexOf('Decided:'), order.indexOf('Decided in the build (2026-11-28)')));
  assert.match(decided, /\*\*The follow-up-alarm limit is accepted for now\*\* \(owner, 2026-12-06\)\. When a reminder comes and Home is not opened before that same reminder's next day, the next day's one comes on the plugin's follow-up alarm .*silently if the first is still showing .*Tapping the first or swiping it away makes the next one alert, still on the follow-up alarm\. Opening Home sets every reminder's wakeup alarm again\..*\*\*native reminder scheduling\*\* \(section 11\)/);
  for (const q of quoted(order)) assert.ok(CODE.includes(q), `plan section 10: "${q}" is in the app's code`);

  assert.ok(plan.indexOf('## 10. ') < plan.indexOf('## 11. Planned'), 'section 11, Planned, after section 10');
  const planned = section(plan, '## 11. Planned');
  const task = flat(section(planned, '### Task: native reminder scheduling'));
  for (const re of [
    /\*\*What it would do\.\*\* Schedule each daily report reminder natively, so that every day's alarm is a wakeup alarm allowed while the phone is idle, and every day's reminder alerts, with no Home load needed in between\./,
    /\*\*A small receiver in Plannr's own Android code\.\*\* .*`setExactAndAllowWhileIdle` \(`AlarmManager\.RTC_WAKEUP`\).*It needs no new dependency\./,
    /\*\*A patch to the plugin's follow-up alarm\.\*\* In `TimedNotificationPublisher\.kt`/,
    /\*\*What it touches\.\*\* .*`android\/app`.*Emulator runs on `emulator-5554` with test data.*The real-phone check/,
    /\*\*Risks\.\*\* .*exact-alarm rules.*Battery optimisation.*Keeping the plugin's records in step/,
    /\*\*Rough size: about 3 to 5 working days\*\*.*Reason: /,
  ]) assert.match(task, re, `planned task: ${re}`);
  // A new dependency is never proposed without the owner's approval.
  assert.match(task, /either a new dependency \(for example `patch-package`\) or a copy of the plugin's Android code in this repository\. Either one needs the owner's approval first\./);
  for (const p of paths(planned)) assert.ok(fs.existsSync(path.join(ROOT, p)), `section 11: ${p} exists`);

  // The plugin lines the CHANGELOG and the plan name say what they say (the installed plugin).
  const LN = path.join(ROOT, 'node_modules', '@capacitor', 'local-notifications');
  const ktLines = (f) => fs.readFileSync(path.join(LN, 'android/src/main/kotlin/com/capacitorjs/plugins/localnotifications', f), 'utf8').split(/\r?\n/);
  const publisher = ktLines('TimedNotificationPublisher.kt');
  const manager = ktLines('LocalNotificationManager.kt');
  assert.match(publisher[49], /private fun rescheduleNotificationIfNeeded/, 'TimedNotificationPublisher.kt line 50');
  assert.match(publisher.slice(49, 77).join('\n'), /alarmManager\.setExact\(AlarmManager\.RTC, trigger, pendingIntent\)[\s\S]*alarmManager\.set\(AlarmManager\.RTC, trigger, pendingIntent\)/);
  assert.match(publisher[40], /notificationManager\.notify\(id, notification\)/, 'TimedNotificationPublisher.kt line 41');
  assert.match(manager[198], /mBuilder\.setOnlyAlertOnce\(true\)/, 'LocalNotificationManager.kt line 199');
  assert.match(manager.slice(349, 372).join('\n'), /setExactAndAllowWhileIdle\(AlarmManager\.RTC_WAKEUP, trigger, pendingIntent\)/, 'LocalNotificationManager.kt lines 350-372');
  assert.strictEqual(JSON.parse(read('package.json')).dependencies['@capacitor/local-notifications'], '^8.3.1');
});

// The next APK for the owner's round is a debug build from main right after #23 is merged, so it
// has everything on ws5-a-decisions. The checklist's APK section, its build steps, check 10's
// intro, check 4 and the round's results say so, and what this build changes in what you see:
// decision 3 in the shade, the backup reminder after a JSON or encrypted backup, and the wording
// of decisions 4 and 5. The texts it quotes are the app's own.
test('Phone checklist: the APK under test is a build from main right after #23, and the round says what that build changes', () => {
  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const apk = flat(section(doc, '## The APK under test'));
  for (const re of [
    /a \*\*fresh debug APK built from `main` right after pull request #23 is merged\*\*/,
    /It has everything `main` had before #23 \(`0f935ad`\)/,
    /plus `ACCESS_NETWORK_STATE`/,
    /From pull request #23 \(the owner's decisions of 2026-11-29 and 2026-12-06\) it also has these changes/,
    /A change keeps the other shown reminders\. Deleting a reminder clears only that one; adding a time clears none/,
    /Each time Home loads, it schedules every reminder again: the shown daily report reminders leave the shade, and each one's wakeup alarm is set again/,
    /\*\*The backup reminder\*\* goes once a backup \(JSON or encrypted\) is saved, and does not come back on the next Home load/,
    /A CSV export does not count/,
    /\*\*New wording\*\* \(decisions 4 and 5\)/,
  ]) assert.match(apk, re, `APK under test: ${re}`);
  // The two texts the New wording point quotes are the app's own: Home's (decision 4) and the
  // storage-full constant (decision 5).
  const wording = apk.slice(apk.indexOf('**New wording**'), apk.indexOf('If anything else was merged'));
  assert.deepStrictEqual(quoted(wording).slice(0, 2),
    ["Couldn't update your reminders. Please close Plannr completely and open it again.", 'Plannr has run out of storage space.']);
  assert.ok(read('public/home.html').includes("Couldn't update your reminders. Please close Plannr completely and open it again."));
  assert.match(read('request-rules.js'), /export const STORAGE_FULL = 'Plannr has run out of storage space\.';/);
  // The box the owner fills in is still there, with its four rows.
  for (const row of ['| File | |', '| SHA-256 | |', '| Built from commit | |', '| Signing certificate SHA-256 | |'])
    assert.ok(section(doc, '## The APK under test').includes(row), `the box keeps ${row}`);

  const build = flat(section(doc, '### Build a fresh APK from main'));
  assert.match(build, /After pull request #23 is merged/);
  assert.match(build, /git log --oneline -1 --grep "Merge pull request #23 " # must print the merge of #23/);
  assert.match(build, /If it prints nothing, #23 is not in your copy of `main` yet: stop and ask/);

  const c10 = flat(section(doc, "## 10. Sending the PDF, and the reminder's Send PDF"));
  assert.match(c10, /a build from `main` at `0f935ad` or later has everything 10\.1 to 10\.12 need\. 10\.13 checks decision 3 as pull request #23 built it/);
  assert.match(c10, /so it needs a build from `main` after pull request #23 is merged: the APK under test of this round/);
  assert.match(c10, /removing that time also takes its notification out of the shade if it still shows, and adding a time leaves every shown reminder where it is/);
  assert.match(flat(section(doc, '## 4. Airplane mode')), /a saved one also resets the backup reminder: if it shows, it leaves the shade, and the next Home load does not bring it back/);
  const round = flat(section(doc, "### The owner's phone: the APK under test"));
  assert.match(round, /The APK under test must be a fresh build from `main` after pull request #23 is merged/);
  assert.match(round, /and what 10\.13 checks once #23 is merged/);
  const plan = flat(read('docs/share-and-reminder-pdf-plan.md').split('## 1. ')[0]);
  assert.match(plan, /a fresh build from `main` right after pull request #23 is merged; 10\.13 needs #23/);
  for (const old of [/after PR #3 is merged/, /After PR #3 is merged/, /a fresh build from `main` after PR #3/])
    assert.doesNotMatch(flat(doc), old, `the round's APK is no longer a build after PR #3: ${old}`);
});

// Check 10.13 for the build after #23: (a) a change keeps the other shown reminders, (b) deleting
// the first of two shown reminders clears only it, (c) adding an earlier time clears none, (d) a
// Home load clears the shown daily reminders, (e) after a JSON backup the backup reminder leaves the
// shade and the next Home load does not bring it back. Not run yet on a real phone.
test('Phone checklist 10.13: steps (a) to (e) for the build after #23, not run yet on a real phone', () => {
  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const c10 = section(doc, "## 10. Sending the PDF, and the reminder's Send PDF");
  const raw = c10.split(/\r?\n(?=- \[ \] )/).find((c) => c.startsWith('- [ ] **10.13.')) || '';
  const check = flat(raw);
  assert.match(check, /\*\*Not run yet on a real phone\.\*\* It needs the APK under test of this round, a build from `main` after pull request #23\./);
  assert.match(check, /Run it on the emulator with test data \(before A3 or after D\), or on a test device\./);
  assert.match(check, /On the phone that holds your real data, run it only as \*\*Which device, with which APK\*\* above says/);
  for (const re of [
    /Write down your reminders under \*\*Daily report reminders\*\* \(each time, PDF and Theme\)\. You put them back at the end\./,
    /Keep every change and every Home load at least one minute away from the minute of any reminder that has not come yet today, your own reminders too\./,
    /a change or a Home load made in a reminder's own minute, before that reminder came, moves it to the next day/,
    /Home keeps at most 5 reminders, and this check adds up to 3 at a time\. If yours and 3 more would be more than 5, run it on the emulator\. Never remove one of your own reminders for it\./,
    /Never tap Send, and never pick an app that sends or uploads \(WhatsApp, Gmail, Drive, Quick Share or any other\) in a share sheet\./,
    /add three times one right after the other: 3, 4 and 30 minutes ahead/,
    /Pull the notification shade down: both are there\./,
  ]) assert.match(check, re, `10.13 before the steps: ${re}`);
  // The five steps, in order.
  const steps = ["(a) **Change another reminder.** Change the 30-minute reminder's **Theme**",
    '(b) **Delete the first.** **Remove** the 3-minute time.',
    '(c) **Add an earlier time.** Add a time earlier than the 4-minute one that has already passed today',
    '(d) **Load Home.** Open the Overview and tap **← Back** at its top, which loads Home again.',
    '(e) **A JSON backup clears the backup reminder.**'];
  const at = steps.map((s) => check.indexOf(s));
  assert.ok(at.every((i) => i >= 0), `10.13 has steps (a) to (e): ${at}`);
  assert.deepStrictEqual([...at].sort((x, y) => x - y), at, '10.13: steps (a) to (e) in order');
  assert.match(check, /\*\*Download JSON backup\*\*, and save the file on the device itself, in \*\*Download\*\*, as A1 step 3 does\. Then tap \*\*← Back to home\*\* at the top of Data Backup, which loads Home\./);
  for (const re of [
    /after \(a\), both shown reminders are still there: a change keeps the reminders it did not change/,
    /After \(b\), only the 3-minute reminder's notification has gone; the 4-minute one is still there \(before #23 both went\)/,
    /After \(c\), it is still there: adding a time clears none/,
    /After \(d\), it has gone: each time Home loads it schedules every reminder again/,
    /The backup reminder, if it shows, is still there after \(a\) to \(d\)/,
    /After \(e\), once the file is saved, the backup reminder leaves the shade, and when Home loads it does not come back, and Home shows no backup banner/,
  ]) assert.match(check, re, `10.13 You should see: ${re}`);
  // Where (e) cannot run, it says so, and names the suite that covers it.
  assert.match(check, /on the emulator the share sheet offered only Quick Share, Drive and Gmail \(2026-11-22\), none of which saves on the device, so pick none of them, close the sheet with BACK and write \(e\) not run/);
  assert.match(check, /On your real phone in this round the backup reminder does not show \(A1 made a backup\): skip \(e\) there\./);
  assert.match(check, /`npm run test:backup-shade` covers it/);
  assert.match(JSON.parse(read('package.json')).scripts['test:backup-shade'], /test-ui\/ws5a-backup-shade\.js/);
  // The exceptions: a permission change since the times were added, and the known limitation that
  // when the stored reminders cannot be read, the ids are positions. Rewritten on 2026-12-07 (review
  // of #23): a change then removes every daily notification, so (a) does too; it said "so (b) and
  // (c) remove the 4-minute one too".
  assert.match(check, /if \*\*Alarms & reminders\*\* for Plannr was allowed or taken away since the times were added, a step from \(a\) to \(c\) also removes the shown reminders it did not change/);
  assert.match(check, /when it cannot read the stored reminders, the ids are positions, as before #23, and each of \(a\) to \(c\) removes every daily reminder's notification, the 4-minute one too/);
  assert.match(check, /Afterwards: \*\*Remove\*\* the test times still listed \(the 4-minute, the 30-minute and the earlier one\), still a minute away from any reminder's minute, and check that your own reminders are as you wrote them down\. If one is not, set it back\./);
  // What it quotes is Home's own text, and every file it names exists.
  assert.deepStrictEqual(quoted(raw), ["Couldn't update your reminders. Please close Plannr completely and open it again."]);
  claimsHold(raw, 'checklist 10.13');
  assert.doesNotMatch(check, /\(a\) change the 4-minute reminder's \*\*Theme\*\*|\(b\) \*\*Remove\*\* the 30-minute time/, '10.13: the old steps are gone');
  // Where to run it, and the CHANGELOG's Docs entry.
  assert.match(flat(c10), /10\.13 runs on the emulator with test data, or on a test device\. On the phone that holds your real data it runs only as 10\.13 itself says, and its step \(e\) does not run there in this round\./);
  const docs = flat(section(section(read('CHANGELOG.md'), '## Not merged yet'), '### Docs'));
  assert.match(docs, /\*\*A device check for decision 3 and the backup reminder\*\*: the phone checklist's check 10\.13 shows two reminders, then \(a\) changes another reminder's Theme, \(b\) removes the first, \(c\) adds an earlier time, \(d\) loads Home again and \(e\) saves a JSON backup on the device, and says which notifications should still be in the shade after each step\. Not run yet on a real phone\./);
  assert.doesNotMatch(docs, /removes a later time and loads Home again/, 'CHANGELOG: the old 10.13 steps are gone');
});

// The owner's whole round for the next APK (a debug build from `main` right after #23 is merged),
// from the APK box to the Results, in parts of about 30 minutes. Every step says where it is done:
// on the PHONE (by hand, or `adb -d`), on the EMULATOR (test data only; or, from A3 until D, the
// copy of the owner's data) or on the LAPTOP. The parts keep the checklist's own order: A3 and the
// rehearsal of B only on the emulator; check 10's emulator run before A3 or after D, never between;
// B is only `adb -d install -r`; check 10 on the phone after C1; the test-data checks only on the
// emulator after D; check 7 skipped; the debug to release switch not in this round. And the risk
// that A3 refuses a real JSON backup with an amount over the Q10 limits is written down.
test('Phone checklist: the round in about 30-minute parts, each step on the phone, the emulator or the laptop, in the checklist order', () => {
  const doc = read('docs/PHONE-TEST-CHECKLIST.md');
  const HEAD = '## The round in about 30-minute parts';
  const raw = section(doc, HEAD);
  assert.ok(doc.indexOf(HEAD) < doc.indexOf('## The APK under test'), 'the parts come before The APK under test');
  for (const l of raw.split(/\r?\n/)) assert.ok(l.length <= 100, `wrapped at 100: ${l}`);
  const intro = flat(raw.slice(0, raw.indexOf('### Part 1.')));

  // Each numbered step starts with where it is done. A step goes on over the lines indented by 3.
  const TAG = /^\d+\. \*\*(PHONE|EMULATOR, test data|EMULATOR, your data|LAPTOP)\*\*/;
  const itemsOf = (text) => {
    const out = []; let cur = null;
    for (const l of text.split(/\r?\n/)) {
      if (/^\d+\. /.test(l)) { cur = [l]; out.push(cur); } else if (cur && /^ {3}\S/.test(l)) cur.push(l); else cur = null;
    }
    return out.map((c) => flat(c.join(' ')));
  };
  const parts = raw.split(/\r?\n(?=### Part )/).slice(1).map((p) => {
    const first = p.split(/\r?\n/)[0];
    const m = /^### Part (\d+)\. (.+) \(about (\d+) minutes\)$/.exec(first);
    assert.ok(m, `a part heading with its time: ${first}`);
    return { n: Number(m[1]), minutes: Number(m[3]), items: itemsOf(p) };
  });
  assert.ok(parts.length >= 10, `${parts.length} parts`);
  assert.deepStrictEqual(parts.map((p) => p.n), parts.map((_, i) => i + 1), 'the parts are numbered 1, 2, 3, …');
  const total = parts.reduce((s, p) => s + p.minutes, 0);
  assert.ok(intro.includes(`${parts.length} parts, about ${Math.round(total / 60)} hours in all`), `the intro says ${parts.length} parts, about ${Math.round(total / 60)} hours`);
  for (const p of parts) {
    assert.ok(p.minutes >= 25 && p.minutes <= 35, `Part ${p.n} is about 30 minutes (${p.minutes})`);
    assert.ok(p.items.length > 0, `Part ${p.n} has steps`);
    for (const it of p.items) {
      const tag = TAG.exec(it);
      assert.ok(tag, `Part ${p.n}: every step says where it is done: ${it.slice(0, 70)}`);
      const adb = [...it.matchAll(/\badb ([\w-]+)/g)].map((x) => x[1]);
      if (tag[1] === 'PHONE') {
        assert.ok(!it.includes('emulator-5554'), `Part ${p.n}: a phone step names no emulator: ${it.slice(0, 70)}`);
        for (const a of adb) assert.ok(a === '-d' || a === 'devices', `Part ${p.n}: a phone step uses adb -d only: ${it.slice(0, 70)}`);
      } else if (tag[1] === 'LAPTOP') {
        assert.deepStrictEqual(adb, [], `Part ${p.n}: a laptop step runs no adb command: ${it.slice(0, 70)}`);
      } else {
        for (const a of adb) assert.strictEqual(a, '-s', `Part ${p.n}: an emulator step uses adb -s emulator-5554 only: ${it.slice(0, 70)}`);
        if (adb.length) assert.match(it, /adb -s emulator-5554 /);
      }
    }
  }
  // The steps, by what they do first (the words right after "where:").
  const steps = parts.flatMap((p) => p.items.map((it) => ({ n: p.n, tag: TAG.exec(it)[1], it, what: it.slice(it.indexOf(': ') + 2) })));
  const where = (re) => steps.filter((s) => re.test(s.it));
  const partOf = (re) => { const w = steps.filter((s) => re.test(s.what)); assert.ok(w.length, `a step does ${re}`); return w[0].n; };
  const a1 = partOf(/^A1, steps 1 to 5\b/);
  const a2 = partOf(/^A2,/);
  const a3 = partOf(/^A3 steps? /);
  const a4 = partOf(/^A4\b/);
  const c1 = partOf(/^C1,/);
  const d = partOf(/^D step 1\b/);
  // B: one step, on the phone, `adb -d install -r` and nothing else.
  const b = where(/\binstall\b/).filter((s) => s.tag === 'PHONE');
  assert.strictEqual(b.length, 1, 'one step installs on the phone');
  assert.match(b[0].what, /^B, `adb -d install -r <APK under test>`, and nothing else\./);
  assert.strictEqual(b[0].it.match(/\binstall\b/g).length, 1, 'the B step has one install');
  assert.ok(a1 < a2 && a2 <= a3 && a3 <= a4 && a4 <= b[0].n && b[0].n <= c1 && c1 < d, `A1 ${a1}, A2 ${a2}, A3 ${a3}, A4 ${a4}, B ${b[0].n}, C1 ${c1}, D ${d}`);
  // The copy of the owner's data is on the emulator only from A3 until D, and no test check runs
  // on the emulator then.
  for (const s of steps) {
    if (s.tag === 'EMULATOR, your data') assert.ok(s.n >= a3 && s.n <= d, `the copy of your data only from A3 until D: Part ${s.n}`);
    if (s.tag === 'EMULATOR, test data') assert.ok(s.n < a3 || s.n > d, `no test check on the emulator from A3 until D: Part ${s.n}`);
  }
  // A3, the rehearsal of B (steps 11 to 17) included: steps 1 to 17, only on the emulator (its
  // hash and comparison lines on the laptop).
  const a3Steps = new Set();
  for (const s of steps.filter((x) => /^A3 steps? /.test(x.what))) {
    assert.ok(s.tag === 'EMULATOR, your data' || s.tag === 'LAPTOP', `A3 on the emulator: ${s.it.slice(0, 70)}`);
    for (const m of s.what.matchAll(/A3 steps? (\d+)(?: to (\d+))?/g)) for (let i = Number(m[1]); i <= Number(m[2] || m[1]); i++) a3Steps.add(i);
  }
  assert.deepStrictEqual([...a3Steps].sort((x, y) => x - y), Array.from({ length: 17 }, (_, i) => i + 1), 'A3 steps 1 to 17');
  // The intro's rules name the parts that keep them.
  for (const re of [
    /- \*\*PHONE\*\*: your phone, which holds your real data\. By hand, or with `adb -d` where the checklist says so\./,
    /- \*\*EMULATOR, test data\*\*: `emulator-5554`, with test data only\./,
    /- \*\*EMULATOR, your data\*\*: `emulator-5554` from A3 until D, while it holds a copy of your data\./,
    /- \*\*LAPTOP\*\*: no device\./,
    /A3, the rehearsal of B included, runs only on the emulator\./,
    /Check 10's emulator run goes before A3 or after D, never between them/,
    /B is `adb -d install -r <APK under test>` and nothing else/,
    /Not in this round: check 7 \(skipped/,
    /The debug to release switch round/,
  ]) assert.match(intro, re, `the intro: ${re}`);
  assert.ok(intro.includes(`From A1 until C1 passes (Parts ${a1} to ${c1}), change nothing in Plannr on the phone`), 'the A1-to-C1 rule names its parts');
  assert.ok(intro.includes(`From A3 until D (Parts ${a3} to ${d}), start the emulator only with \`-no-snapshot-save\``), 'the A3-to-D rule names its parts');
  for (const s of steps) assert.doesNotMatch(s.it, /\bcheck 7\b|switch round|Moving your real data/, `not in this round: Part ${s.n}`);
  // Check 10: its emulator run before A3 or after D; on the phone after C1 (inside check 4's part)
  // and before D. 10.1, 10.2 and 10.4 only on the phone, 10.3 only on the emulator.
  for (const c of ['10.1', '10.2', '10.4', '10.3', '10.5', '10.6', '10.7', '10.8', '10.9', '10.10', '10.12', '10.13']) {
    const w = where(new RegExp(`\\b${c.replace('.', '\\.')}\\b`));
    const tags = [...new Set(w.map((s) => s.tag))].sort();
    const want = ['10.1', '10.2', '10.4'].includes(c) ? ['PHONE'] : c === '10.3' ? ['EMULATOR, test data'] : ['EMULATOR, test data', 'PHONE'];
    assert.deepStrictEqual(tags, want, `${c} runs on: ${want.join(' and ')}`);
    for (const s of w) if (s.tag === 'PHONE') assert.ok(s.n > c1 && s.n < d, `${c} on the phone after C1 and before D: Part ${s.n}`);
  }
  assert.match(flat(raw), /10\.11 is not a device check/);
  assert.match(where(/^\d+\. \*\*PHONE\*\*[^:]*: 10\.13,/)[0]?.it || '', /10\.13, only if 10\.13 itself allows it on your phone.*Step \(e\) is skipped there/);
  // The phone checks after C1, before D.
  for (const re of [/\bC2\b/, /\bC3\b/, /\bC4\b/, /\bC5\b/, /\bC6\b/, /\bC9\b/, /\bC10\b/, /^S, with /, /\bcheck 4\b/]) {
    const w = steps.filter((s) => re.test(s.it) || re.test(s.what));
    assert.ok(w.length, `a step runs ${re}`);
    for (const s of w) assert.ok(s.tag === 'PHONE' && s.n > c1 && s.n < d, `${re} on the phone after C1 and before D: Part ${s.n}`);
  }
  // The test-data checks, only on the emulator after D.
  for (const re of [/\bcheck 2\b/, /\bcheck 3\b/, /\bcheck 6\b/, /\bcheck 9\b/, /\bC7\b/, /\bC8\b/, /\bC11\b/]) {
    const w = where(re);
    assert.ok(w.length, `a step runs ${re}`);
    for (const s of w) assert.ok(s.n > d && (s.tag === 'EMULATOR, test data' || s.tag === 'LAPTOP'), `${re} on the emulator with test data, after D: Part ${s.n}`);
  }
  // Everything else in the round has a step, and the sections the parts name exist.
  for (const name of ['Build a fresh APK from main', 'Check the APK on the laptop', 'Connect the phone',
    'What the phone has now', '0. Phone details', 'D step 2', 'D step 3', 'D step 4', 'the Results'])
    assert.ok(steps.some((s) => s.it.includes(name)), `a step does ${name}`);
  for (const h of ['Build a fresh APK from main', 'Check the APK on the laptop', 'Connect the phone',
    'What the phone has now', 'Rules for this round', 'After each restore: compare the files',
    'The debug to release switch round', 'Running these on an emulator', '0. Phone details', 'Results'])
    assert.match(doc, new RegExp(`^#{2,5} ${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'), `the checklist has a section ${h}`);
  // Nothing is ever sent: no step asks to tap Send, and the only picks are none, or Message yourself.
  const all = flat(raw);
  assert.doesNotMatch(all.replace(/[Nn]ever tap Send/g, ''), /tap Send/);
  assert.doesNotMatch(all, /\bpick (?!only Message yourself|nothing)/);
  // The risk: A3 step 4 refuses a JSON backup with an amount over the Q10 limits.
  for (const re of [
    /\*\*A risk in A3: an amount over Plannr's limits\.\*\*/,
    /one entry \(cash in, cash out, a contractor payment\) at most ₹1,00,00,000 \(₹1 crore\)/,
    /a total \(the budget, a loan, the contract's amounts, an allowance's cap and rate\) at most ₹10,00,00,00,000 \(₹1,000 crore\)/,
    /A3 step 4 answers "This backup was not imported:"/,
    /That is a stop \(A4\): do not correct the file to get past it, do not go to B, keep both backups, and ask\./,
  ]) assert.match(intro, re, `the A3 risk: ${re}`);
  assert.deepStrictEqual(quoted(raw), ['This backup was not imported:'], 'the one quoted text');
  assert.ok(read('backup-format.js').includes('`This backup was not imported: ${'), "the refusal text is the app's own");
  const parsers = read('core/parsers.js');
  assert.match(parsers, /export const MAX_AMOUNT_PAISE = 1000000000;/, '₹1,00,00,000 in paise');
  assert.match(parsers, /export const MAX_TOTAL_PAISE = 1000000000000;/, '₹10,00,00,00,000 in paise');
  // Only the JSON import checks them: the encrypted restore replaces the whole database.
  const routes = read('core/routes/backup.js');
  const jsonImport = routes.slice(routes.indexOf("app.post('/api/backup/import',"), routes.indexOf("app.get('/api/backup/size-note'"));
  assert.match(jsonImport, /check\(req\.body\)/);
  assert.doesNotMatch(routes.slice(routes.indexOf("app.post('/api/backup/import-encrypted'")), /\bcheck\(/);
  // The CHANGELOG's Docs entry.
  const log = flat(section(section(read('CHANGELOG.md'), '## Not merged yet'), '### Docs'));
  assert.match(log, /\*\*The round in about 30-minute parts\*\*: the phone checklist splits the owner's round for the APK after #23/);
});
