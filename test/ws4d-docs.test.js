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
  // The file's own place: after the 1.0.0 notes, the newest "In review" section first.
  const at = (h) => log.indexOf(h);
  assert.ok(at('## 1.0.0') < at(REMIND) && at(REMIND) < at(SHARE) && at(SHARE) < at('## In review — release docs'),
    'order: 1.0.0, the reminder Send PDF, #13, then the older In review sections');
  assert.match(share, /branch `ws2-c-share`, pull request #13/);
  assert.match(remind, /branch `ws4-d-remind-send`/);
  const s = flat(share);
  for (const re of [/Send to WhatsApp/, /Send by email/, /To, Subject/, /share sheet opens/, /[Oo]ffline/,
    /[Nn]othing is sent until you tap Send/, /`share_email_to`/, /0\.2\.2/]) assert.match(s, re);
  const r = flat(remind);
  for (const re of [/ids 101–105/, /\(id 201\) has no button/, /swiped away/, /restart/, /all transactions/,
    /Couldn't make the PDF/, /[Nn]othing is sent until you tap Send/, /`\{ time, part, theme \}`/]) assert.match(r, re);
  claimsHold(share, 'CHANGELOG #13');
  claimsHold(remind, 'CHANGELOG Send PDF');
});
