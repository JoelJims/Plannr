// The daily report reminders, each with its own PDF (docs/share-and-reminder-pdf-plan.md, section 3):
// daily_report_times holds a list of { time, part, theme }. part is full | pie | table | ledger and
// theme light | dark, as the Overview PDF uses. A plain "HH:MM" string, the format saved before this
// change, still reads as { time, part: 'full', theme: 'light' }, so old settings and old backups keep
// working. GET/PUT /api/notification-times live in core/routes/notification-times.js, so both hosts
// (server.js and the phone's public/local-api.js) serve them. Runs in both passes.
const H = require('./helpers');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');

before(async () => { await H.startApp(); });
after(async () => { await H.stopApp(); });

const stored = () => H.db.prepare("SELECT value FROM settings WHERE key = 'daily_report_times'").get();
const store = (value) => H.db.prepare("INSERT INTO settings (key, value) VALUES ('daily_report_times', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(value);
beforeEach(() => { H.db.prepare("DELETE FROM settings WHERE key = 'daily_report_times'").run(); });

const r = (time, part = 'full', theme = 'light') => ({ time, part, theme });

test('nothing saved: no reminders', async () => {
  const got = await H.get('/api/notification-times');
  assert.strictEqual(got.status, 200);
  assert.deepStrictEqual(got.json, { times: [], reminders: [] });
});

test('old settings: a plain "HH:MM" list reads as Full and Light reminders', async () => {
  store(JSON.stringify(['21:00', '08:30']));
  assert.deepStrictEqual((await H.get('/api/notification-times')).json, {
    times: ['08:30', '21:00'],
    reminders: [r('08:30'), r('21:00')],
  }, 'sorted by time, each with the default PDF; `times` still lists the plain times');
});

test('each reminder keeps its own part and theme, saved and read back', async () => {
  const set = await H.put('/api/notification-times', { reminders: [r('21:00', 'pie', 'dark'), r('08:30', 'ledger', 'light'), r('12:15', 'table', 'dark')] });
  assert.strictEqual(set.status, 200);
  const want = { times: ['08:30', '12:15', '21:00'], reminders: [r('08:30', 'ledger'), r('12:15', 'table', 'dark'), r('21:00', 'pie', 'dark')] };
  assert.deepStrictEqual(set.json, want);
  assert.deepStrictEqual((await H.get('/api/notification-times')).json, want);
  assert.deepStrictEqual(JSON.parse(stored().value), want.reminders, 'the settings row holds the { time, part, theme } list');
});

test('part and theme default to Full and Light; plain strings and objects can be mixed; a repeated time keeps the first', async () => {
  const set = await H.put('/api/notification-times', { reminders: ['07:00', { time: ' 09:45 ' }, { time: '18:00', theme: 'dark' }, { time: '07:00', part: 'pie' }] });
  assert.strictEqual(set.status, 200);
  assert.deepStrictEqual(set.json.reminders, [r('07:00'), r('09:45'), r('18:00', 'full', 'dark')]);
});

test('the old request shape still works: { times: ["HH:MM", ...] } saves Full and Light reminders', async () => {
  const set = await H.put('/api/notification-times', { times: ['20:00', '06:30'] });
  assert.strictEqual(set.status, 200);
  assert.deepStrictEqual(set.json, { times: ['06:30', '20:00'], reminders: [r('06:30'), r('20:00')] });
});

test('an unknown part or theme is refused with a clear message, and nothing changes', async () => {
  const good = [r('08:00', 'pie', 'dark')];
  assert.strictEqual((await H.put('/api/notification-times', { reminders: good })).status, 200);
  const cases = [
    [{ reminders: [r('09:00', 'summary')] }, /full, pie, table or ledger/],
    [{ reminders: [r('09:00', 'FULL')] }, /full, pie, table or ledger/],
    [{ reminders: [{ time: '09:00', part: 3 }] }, /full, pie, table or ledger/],
    [{ reminders: [r('09:00', 'full', 'sepia')] }, /light or dark/],
    [{ reminders: [{ time: '09:00', theme: null, part: 'pie' }] }, /light or dark/],
    [{ reminders: [{ part: 'pie' }] }, /HH:MM/],
    [{ reminders: [r('25:00')] }, /HH:MM/],
    [{ reminders: [42] }, /HH:MM/],
    [{ reminders: 'not a list' }, /HH:MM/],
    [{ reminders: ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00'] }, /up to 5/],
  ];
  for (const [body, msg] of cases) {
    const res = await H.put('/api/notification-times', body);
    assert.strictEqual(res.status, 400, JSON.stringify(body));
    assert.match(res.json.error, msg, JSON.stringify(body));
  }
  assert.deepStrictEqual((await H.get('/api/notification-times')).json.reminders, good, 'unchanged after refused values');
});

test('a damaged row, or one with an unknown part or theme, still reads (as none, or as the defaults)', async () => {
  store('not json');
  assert.deepStrictEqual((await H.get('/api/notification-times')).json, { times: [], reminders: [] });
  store(JSON.stringify([{ time: '10:00', part: 'summary', theme: 'sepia' }, '11:00']));
  assert.deepStrictEqual((await H.get('/api/notification-times')).json.reminders, [r('10:00'), r('11:00')]);
});

test('an old JSON backup (plain "HH:MM" reminder times) restores and reads as Full and Light reminders', async () => {
  const backup = (await H.get('/api/backup/export')).json;
  backup.tables.settings = backup.tables.settings.filter((s) => s.key !== 'daily_report_times');
  backup.tables.settings.push({ key: 'daily_report_times', value: JSON.stringify(['19:30', '07:00']) });
  const imp = await H.post('/api/backup/import', backup);
  assert.strictEqual(imp.status, 200, JSON.stringify(imp.json));
  assert.deepStrictEqual((await H.get('/api/notification-times')).json, { times: ['07:00', '19:30'], reminders: [r('07:00'), r('19:30')] });
  // And a new backup carries the new list, which restores as it was. The row is changed between the
  // export and the import, so only a restore that really writes the backup's settings brings the
  // exported list back (re-importing into an unchanged database would pass even if it skipped them).
  assert.strictEqual((await H.put('/api/notification-times', { reminders: [r('06:00', 'table', 'dark')] })).status, 200);
  const fresh = (await H.get('/api/backup/export')).json;
  const row = fresh.tables.settings.find((s) => s.key === 'daily_report_times');
  assert.ok(row, 'the new backup has the daily_report_times row');
  assert.deepStrictEqual(JSON.parse(row.value), [r('06:00', 'table', 'dark')], 'in the new { time, part, theme } form');
  assert.strictEqual((await H.put('/api/notification-times', { reminders: [r('22:15', 'pie'), r('05:45', 'ledger', 'dark')] })).status, 200);
  assert.deepStrictEqual((await H.get('/api/notification-times')).json.reminders, [r('05:45', 'ledger', 'dark'), r('22:15', 'pie')], 'changed after the export');
  assert.strictEqual((await H.post('/api/backup/import', fresh)).status, 200);
  assert.deepStrictEqual((await H.get('/api/notification-times')).json.reminders, [r('06:00', 'table', 'dark')], 'the restore brings back the exported list');
});
