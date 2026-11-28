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
