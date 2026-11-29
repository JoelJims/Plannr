// The docs for sending the PDF (pull request #13: Send to WhatsApp, Send by email) and for the daily
// report reminders' Send PDF (docs/share-and-reminder-pdf-plan.md). They must say what the code does
// and no more: every button or message a doc names on purpose (in bold, or in "double quotes") must
// be in the app's code word for word, so a doc cannot promise a button or a message the app lacks.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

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

test('CHANGELOG: entries for #13 (Send to WhatsApp / by email) and the reminder Send PDF, newest first', () => {
  const log = read('CHANGELOG.md');
  const SHARE = '## In review — Send the PDF to WhatsApp or by email';
  const REMIND = "## In review — the reminder's Send PDF";
  const share = section(log, SHARE);
  const remind = section(log, REMIND);
  // The file's own place: after the 1.0.0 notes, the newest "In review" section first, then the
  // sections already merged into main (ws3-c-release, pull request #18, and Phase 3, pull request #3).
  const at = (h) => log.indexOf(h);
  const RELEASE = '## Merged into `main` — release docs and key backups';
  const PHASE3 = '## Merged into `main` — Phase 3';
  assert.ok(at('## 1.0.0') < at(REMIND) && at(REMIND) < at(SHARE) && at(SHARE) < at(RELEASE) && at(RELEASE) < at(PHASE3),
    'order: 1.0.0, the reminder Send PDF, #13, then the sections merged into main');
  // Only the two open branches are "In review": ws3-c-release and Phase 3 are merged into main.
  const inReview = log.split(/\r?\n/).filter((l) => l.startsWith('## In review'));
  assert.ok(inReview.length === 2 && inReview[0].startsWith(REMIND) && inReview[1].startsWith(SHARE),
    `no merged branch is still called In review: ${inReview.join(' | ')}`);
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
  // And the round for the APK under test (a build from main without these features) leaves check 10 out.
  assert.match(flat(section(doc, "### The owner's phone: the APK under test")), /Check 10 is not part of this round/);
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
