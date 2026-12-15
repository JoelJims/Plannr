// Step 1.4 A6: the backup-overdue reminder routes (core/routes/backup-reminder.js).
//
// 1. Over HTTP, through test/helpers.js, so run-tests.js runs these against both platforms (server.js
//    and the phone's public/local-api.js). The clock is real here, so only "today" is checked.
// 2. With a fixed clock: the core module registered on a small fake app, over an in-memory
//    node:sqlite settings table (through the async adapter, db-adapter-node.js), with a host whose
//    now() is set by the test. This is where the
//    "days since" rounding and the overdue boundary are checked.
const H = require('./helpers');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

before(async () => { await H.startApp(); });
after(async () => { await H.stopApp(); });

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const clearReminderSettings = () => H.db.prepare(
  "DELETE FROM settings WHERE key IN ('last_encrypted_export_at', 'last_backup_at', 'install_encrypted_backup_at', 'backup_reminder_days')",
).run();
const setting = (key) => (H.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) || {}).value;

// ---- 1. Over HTTP, both platforms ------------------------------------------------------------------

beforeEach(() => clearReminderSettings());

// Rewritten on 2026-12-06: the answer has a new field, lastBackupAt (the last backup of either kind).
test('reminder: a never-exported install is overdue, with the default 7 days and no false day count', async () => {
  const r = await H.get('/api/backup/reminder');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.json, { lastExportAt: null, lastBackupAt: null, reminderDays: 7, daysSince: null, overdue: true, installEncryptedBackupAt: null });
});

test('reminder: mark-exported stamps now (UTC, the *_at shape) and clears overdue', async () => {
  const before = Date.now();
  const r = await H.post('/api/backup/mark-exported');
  assert.strictEqual(r.status, 200);
  assert.match(r.json.lastExportAt, STAMP);
  const stamped = new Date(r.json.lastExportAt.replace(' ', 'T') + 'Z').getTime();
  assert.ok(stamped >= Math.floor(before / 1000) * 1000 && stamped <= Date.now(), `stamp ${r.json.lastExportAt} is now`);
  assert.strictEqual(r.json.daysSince, 0);
  assert.strictEqual(r.json.overdue, false);
  const row = H.db.prepare("SELECT value FROM settings WHERE key = 'last_encrypted_export_at'").get();
  assert.strictEqual(row.value, r.json.lastExportAt);
  // No kind is an encrypted backup, as before 2026-12-06; it is a backup of any kind too.
  assert.strictEqual(r.json.lastBackupAt, r.json.lastExportAt);
  assert.strictEqual(setting('last_backup_at'), r.json.lastExportAt);
});

// ---- The owner's decision of 2026-12-06: any successful backup (JSON or encrypted) resets the ----
// backup reminder. last_encrypted_export_at keeps its meaning (only a verified encrypted backup):
// the storage move reads it (core/storage-move.js deleteOldCopy, through GET's lastExportAt in
// public/storage-move-ui.js). The last backup of either kind is settings.last_backup_at, and the
// reminder counts from the later of the two.

test('reminder: a JSON backup (kind "json") clears overdue and stamps last_backup_at, and leaves last_encrypted_export_at alone', async () => {
  const before = Date.now();
  const r = await H.post('/api/backup/mark-exported', { kind: 'json' });
  assert.strictEqual(r.status, 200);
  assert.match(r.json.lastBackupAt, STAMP);
  const stamped = new Date(r.json.lastBackupAt.replace(' ', 'T') + 'Z').getTime();
  assert.ok(stamped >= Math.floor(before / 1000) * 1000 && stamped <= Date.now(), `stamp ${r.json.lastBackupAt} is now`);
  assert.deepStrictEqual([r.json.daysSince, r.json.overdue], [0, false]);
  assert.strictEqual(r.json.lastExportAt, null, 'no encrypted backup is claimed');
  assert.strictEqual(setting('last_backup_at'), r.json.lastBackupAt);
  assert.strictEqual(setting('last_encrypted_export_at'), undefined);
  assert.deepStrictEqual((await H.get('/api/backup/reminder')).json, r.json, 'GET answers the same');
});

test('reminder: an encrypted backup (kind "encrypted") stamps last_encrypted_export_at and last_backup_at; a later JSON one leaves the encrypted time alone', async () => {
  const r = await H.post('/api/backup/mark-exported', { kind: 'encrypted' });
  assert.strictEqual(r.status, 200);
  assert.match(r.json.lastExportAt, STAMP);
  assert.strictEqual(r.json.lastBackupAt, r.json.lastExportAt);
  assert.deepStrictEqual([r.json.daysSince, r.json.overdue], [0, false]);
  assert.strictEqual(setting('last_encrypted_export_at'), r.json.lastExportAt);
  assert.strictEqual(setting('last_backup_at'), r.json.lastExportAt);
  H.db.prepare("UPDATE settings SET value = '2026-01-01 00:00:00' WHERE key = 'last_encrypted_export_at'").run();
  const j = await H.post('/api/backup/mark-exported', { kind: 'json' });
  assert.strictEqual(j.json.lastExportAt, '2026-01-01 00:00:00', 'the encrypted time is unchanged');
  assert.strictEqual(setting('last_encrypted_export_at'), '2026-01-01 00:00:00');
  assert.deepStrictEqual([j.json.daysSince, j.json.overdue], [0, false], 'the JSON backup reset the reminder');
});

test('reminder: an unknown kind is refused and stamps nothing', async () => {
  for (const kind of ['csv', 'JSON', '', 7]) {
    const r = await H.post('/api/backup/mark-exported', { kind });
    assert.strictEqual(r.status, 400, `kind ${JSON.stringify(kind)}`);
    assert.match(r.json.error, /json|encrypted/);
  }
  assert.strictEqual(setting('last_backup_at'), undefined);
  assert.strictEqual(setting('last_encrypted_export_at'), undefined);
  assert.strictEqual((await H.get('/api/backup/reminder')).json.overdue, true);
});

// last_backup_at belongs to this install (when it last handed a backup over), not to the data: a
// JSON backup leaves it out, and a JSON restore never writes it, even from a file that has it (a
// file's value would describe another install or an older moment). last_encrypted_export_at is
// treated the same way since 2026-12-12 (the next tests).
test('reminder: a JSON backup file leaves last_backup_at out, and a restore never sets it from a file', async () => {
  const mark = await H.post('/api/backup/mark-exported', { kind: 'json' });
  const at = mark.json.lastBackupAt;
  for (const q of ['', '?includeContacts=1']) {
    const file = (await H.get('/api/backup/export' + q)).json;
    const keys = file.tables.settings.map((s) => s.key);
    assert.ok(!keys.includes('last_backup_at'), `export${q}: ${JSON.stringify(keys)}`);
  }
  const file = (await H.get('/api/backup/export')).json;
  file.tables.settings.push({ key: 'last_backup_at', value: '2099-01-01 00:00:00' });
  const imp = await H.post('/api/backup/import', file);
  assert.strictEqual(imp.status, 200, JSON.stringify(imp.json));
  assert.strictEqual(setting('last_backup_at'), at, 'the restore kept this install\'s own record');
  // An install that never backed up: the restore does not create one either.
  clearReminderSettings();
  assert.strictEqual((await H.post('/api/backup/import', file)).status, 200);
  assert.strictEqual(setting('last_backup_at'), undefined);
  const after = (await H.get('/api/backup/reminder')).json;
  assert.deepStrictEqual([after.overdue, after.lastBackupAt], [true, null]);
});

// Fixed on 2026-12-12 (the owner's decision in #23; it was a known limitation before): the time of the
// last encrypted backup belongs to this install, like last_backup_at. A JSON backup leaves it out,
// and a JSON restore ignores it, even in a file that has it (an edited file, or one from another
// install): so a file can no longer turn the backup reminder off. backup-format.js
// DEVICE_SETTINGS_KEYS.
test('reminder: a JSON backup file leaves last_encrypted_export_at out', async () => {
  const mark = (await H.post('/api/backup/mark-exported', { kind: 'encrypted' })).json;
  assert.match(mark.lastExportAt, STAMP);
  for (const q of ['', '?includeContacts=1']) {
    const keys = (await H.get('/api/backup/export' + q)).json.tables.settings.map((s) => s.key);
    assert.ok(!keys.includes('last_encrypted_export_at'), `export${q}: ${JSON.stringify(keys)}`);
  }
});

test('reminder: an edited JSON file with a recent or future last_encrypted_export_at does not silence the reminder', async () => {
  const recent = new Date(Date.now() - 3600000).toISOString().slice(0, 19).replace('T', ' ');
  for (const value of [recent, '2099-01-01 00:00:00']) {
    clearReminderSettings();
    const file = (await H.get('/api/backup/export')).json;
    file.tables.settings.push({ key: 'last_encrypted_export_at', value });
    const imp = await H.post('/api/backup/import', file);
    assert.strictEqual(imp.status, 200, `${value}: ${JSON.stringify(imp.json)}`);
    assert.strictEqual(setting('last_encrypted_export_at'), undefined, `${value}: never written from a file`);
    const r = (await H.get('/api/backup/reminder')).json;
    assert.deepStrictEqual(r, { lastExportAt: null, lastBackupAt: null, reminderDays: 7, daysSince: null, overdue: true, installEncryptedBackupAt: null }, value);
    // An install that has its own encrypted backup keeps that time.
    const own = (await H.post('/api/backup/mark-exported', { kind: 'encrypted' })).json.lastExportAt;
    assert.strictEqual((await H.post('/api/backup/import', file)).status, 200);
    assert.strictEqual(setting('last_encrypted_export_at'), own, `${value}: this install's own time stays`);
  }
});

// v1 must always stay readable: an old v1 file that carries the field imports as before; only the
// field is ignored.
test('reminder: an old v1 JSON file with last_encrypted_export_at still imports, and the field is ignored', async () => {
  const v2 = (await H.get('/api/backup/export')).json;
  const v1 = { app: 'plannr', kind: 'plannr-backup', schemaVersion: 1, exportedAt: v2.exportedAt, tables: {} };
  for (const [t, rows] of Object.entries(v2.tables)) if (!['users', 'ledger_mains', 'ledger_subs', 'ledger_customs'].includes(t)) v1.tables[t] = rows;
  v1.tables.settings = [...v1.tables.settings, { key: 'last_encrypted_export_at', value: '2099-01-01 00:00:00' }];
  const imp = await H.post('/api/backup/import', v1);
  assert.strictEqual(imp.status, 200, JSON.stringify(imp.json));
  assert.strictEqual(setting('last_encrypted_export_at'), undefined);
  assert.strictEqual((await H.get('/api/backup/reminder')).json.overdue, true);
});

test('reminder: PUT off (null or "off") disables it, and a whole number sets it', async () => {
  for (const days of [null, 'off']) {
    const r = await H.put('/api/backup/reminder', { days });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.reminderDays, null);
    assert.strictEqual(r.json.overdue, false, 'never overdue while off');
  }
  const r = await H.put('/api/backup/reminder', { days: 30 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.reminderDays, 30);
  assert.strictEqual(H.db.prepare("SELECT value FROM settings WHERE key = 'backup_reminder_days'").get().value, '30');
  assert.strictEqual((await H.put('/api/backup/reminder', { days: '14' })).json.reminderDays, 14, 'a numeric string is accepted');
});

test('reminder: PUT refuses anything but a whole number of days from 1 to 365, and stores nothing', async () => {
  for (const days of [0, 366, 1.5, -3, 'abc', '', undefined]) {
    const r = await H.put('/api/backup/reminder', { days });
    assert.strictEqual(r.status, 400, `days=${JSON.stringify(days)}`);
    assert.match(r.json.error, /whole number of days between 1 and 365, or turn it off/);
  }
  assert.strictEqual(H.db.prepare("SELECT value FROM settings WHERE key = 'backup_reminder_days'").get(), undefined);
  assert.strictEqual((await H.put('/api/backup/reminder', { days: 1 })).json.reminderDays, 1);
  assert.strictEqual((await H.put('/api/backup/reminder', { days: 365 })).json.reminderDays, 365);
});

test('reminder: a stored value out of range or not a number reads as the default', async () => {
  for (const bad of ['0', '400', '2.5', 'weekly']) {
    H.db.prepare("INSERT INTO settings (key, value) VALUES ('backup_reminder_days', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(bad);
    assert.strictEqual((await H.get('/api/backup/reminder')).json.reminderDays, 7, `stored ${bad}`);
  }
});

// ---- 2. Fixed clock: the core module itself --------------------------------------------------------

const loadCore = () => import(pathToFileURL(path.join(__dirname, '..', 'core', 'routes', 'backup-reminder.js')).href);

// A fake app that records the routes, and a res that records the answer.
async function fixedClockApp() {
  const core = await loadCore();
  const { openNodeSqliteAdapter } = await import(pathToFileURL(path.join(__dirname, '..', 'db-adapter-node.js')).href);
  const adapter = openNodeSqliteAdapter(':memory:');
  await adapter.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  const clock = { now: new Date('2026-03-10T12:00:00Z') };
  const routes = {};
  const app = {};
  const auth = () => {};
  for (const m of ['get', 'put', 'post']) {
    app[m] = (p, a, handler) => {
      assert.strictEqual(a, auth, `${m} ${p} is registered behind ctx.auth`);
      routes[`${m.toUpperCase()} ${p}`] = handler;
    };
  }
  core.register(app, { auth, adapter, host: { now: () => new Date(clock.now.getTime()) } });
  const call = async (key, body) => {
    const res = { code: 200, body: undefined, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[key]({ body: body || {}, query: {} }, res);
    return res;
  };
  return { core, adapter, clock, routes, call, status: async () => (await call('GET /api/backup/reminder')).body };
}

test('fixed clock: the core registers exactly the three reminder routes, each behind auth', async () => {
  const { routes } = await fixedClockApp();
  assert.deepStrictEqual(Object.keys(routes).sort(), ['GET /api/backup/reminder', 'POST /api/backup/mark-exported', 'PUT /api/backup/reminder']);
});

// Rewritten on 2026-12-06: the answer has a new field, lastBackupAt (the last backup of either kind).
test('fixed clock: mark-exported stamps host.now() exactly, not the database clock', async () => {
  const { call, adapter } = await fixedClockApp();
  const r = await call('POST /api/backup/mark-exported');
  assert.strictEqual(r.body.lastExportAt, '2026-03-10 12:00:00');
  assert.strictEqual((await adapter.get("SELECT value FROM settings WHERE key = 'last_encrypted_export_at'")).value, '2026-03-10 12:00:00');
  assert.deepStrictEqual(r.body, { lastExportAt: '2026-03-10 12:00:00', lastBackupAt: '2026-03-10 12:00:00', reminderDays: 7, daysSince: 0, overdue: false, installEncryptedBackupAt: '2026-03-10 12:00:00' });
  assert.strictEqual((await adapter.get("SELECT value FROM settings WHERE key = 'last_backup_at'")).value, '2026-03-10 12:00:00');
});

// The decision of 2026-12-06: the reminder counts from the LATER of the last backup of any kind and
// the last encrypted one (an install from before this change has only the encrypted time; a restore
// of an encrypted backup brings both back as they were in that file).
test('fixed clock: the reminder counts from the later of the last JSON or encrypted backup', async () => {
  const { call, clock, status, adapter } = await fixedClockApp();
  await call('POST /api/backup/mark-exported', { kind: 'encrypted' }); // 2026-03-10 12:00:00
  clock.now = new Date('2026-03-15T12:00:00Z');
  const j = await call('POST /api/backup/mark-exported', { kind: 'json' });
  assert.deepStrictEqual(j.body, { lastExportAt: '2026-03-10 12:00:00', lastBackupAt: '2026-03-15 12:00:00', reminderDays: 7, daysSince: 0, overdue: false, installEncryptedBackupAt: '2026-03-10 12:00:00' });
  clock.now = new Date('2026-03-20T12:00:00Z');
  assert.deepStrictEqual(await status(), { lastExportAt: '2026-03-10 12:00:00', lastBackupAt: '2026-03-15 12:00:00', reminderDays: 7, daysSince: 5, overdue: false, installEncryptedBackupAt: '2026-03-10 12:00:00' }, 'counted from the JSON backup');
  clock.now = new Date('2026-03-23T12:00:00Z');
  const late = await status();
  assert.deepStrictEqual([late.daysSince, late.overdue], [8, true], '8 days after the JSON backup');
  // An encrypted time later than last_backup_at (an install from before this change, say) wins.
  await adapter.run("UPDATE settings SET value = '2026-03-22 12:00:00' WHERE key = 'last_encrypted_export_at'");
  assert.deepStrictEqual(await status(), { lastExportAt: '2026-03-22 12:00:00', lastBackupAt: '2026-03-22 12:00:00', reminderDays: 7, daysSince: 1, overdue: false, installEncryptedBackupAt: '2026-03-10 12:00:00' });
  // Only the encrypted time, as on an install from before this change.
  await adapter.run("DELETE FROM settings WHERE key = 'last_backup_at'");
  assert.deepStrictEqual(await status(), { lastExportAt: '2026-03-22 12:00:00', lastBackupAt: '2026-03-22 12:00:00', reminderDays: 7, daysSince: 1, overdue: false, installEncryptedBackupAt: '2026-03-10 12:00:00' });
  // Only a JSON backup, ever.
  await adapter.run("DELETE FROM settings WHERE key = 'last_encrypted_export_at'");
  await call('POST /api/backup/mark-exported', { kind: 'json' });
  assert.deepStrictEqual(await status(), { lastExportAt: null, lastBackupAt: '2026-03-23 12:00:00', reminderDays: 7, daysSince: 0, overdue: false, installEncryptedBackupAt: '2026-03-10 12:00:00' });
});

// The storage move's own rule: deleting the old copy needs an ENCRYPTED backup saved on this install
// after the move. public/storage-move-ui.js gives the move GET's installEncryptedBackupAt as that time
// (since 2026-12-12; before, lastExportAt), so a JSON backup must not count there.
test('fixed clock: a JSON backup does not meet the storage move\'s encrypted-backup rule; an encrypted one does', async () => {
  const { call, clock, status } = await fixedClockApp();
  const move = await import(pathToFileURL(path.join(__dirname, '..', 'core', 'storage-move.js')).href);
  const host = {
    marker: { read: async () => ({ storage: move.MARKER_NATIVE, movedAt: '2026-03-10T00:00:00.000Z' }), write: async () => {} },
    local: { exists: async () => true },
    now: () => new Date(clock.now.getTime()),
    lastEncryptedBackupAt: async () => (await status()).installEncryptedBackupAt || null, // as public/storage-move-ui.js does
  };
  const stepOf = async () => { try { await move.deleteOldCopy(host); return 'deleted'; } catch (e) { return e.step; } };
  assert.strictEqual(await stepOf(), 'backup', 'no backup yet');
  await call('POST /api/backup/mark-exported', { kind: 'json' });
  assert.strictEqual((await status()).overdue, false, 'the reminder is reset');
  assert.strictEqual(await stepOf(), 'backup', 'but the move still asks for an encrypted backup');
  clock.now = new Date('2026-03-10T13:00:00Z');
  await call('POST /api/backup/mark-exported', { kind: 'encrypted' });
  assert.strictEqual(await stepOf(), 'confirm', 'an encrypted backup meets it (the next step asks to confirm)');
  const fs = require('node:fs');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'storage-move-ui.js'), 'utf8'), /return \(await r\.json\(\)\)\.installEncryptedBackupAt \|\| null;/, 'storage-move-ui.js reads installEncryptedBackupAt');
});

test('fixed clock: days since is floored, and overdue starts only AFTER the threshold', async () => {
  const { call, clock, status } = await fixedClockApp();
  await call('POST /api/backup/mark-exported'); // 2026-03-10 12:00:00
  const at = (iso) => { clock.now = new Date(iso); return status(); };
  assert.deepStrictEqual([(await at('2026-03-11T11:59:59Z')).daysSince, (await at('2026-03-11T12:00:00Z')).daysSince], [0, 1]);
  const almost7 = await at('2026-03-17T11:59:59Z');
  assert.deepStrictEqual([almost7.daysSince, almost7.overdue], [6, false], '6 days 23:59:59 reads as 6');
  const day7 = await at('2026-03-17T12:00:00Z');
  assert.deepStrictEqual([day7.daysSince, day7.overdue], [7, false], 'exactly the threshold is not overdue yet');
  const day8 = await at('2026-03-18T12:00:00Z');
  assert.deepStrictEqual([day8.daysSince, day8.overdue], [8, true]);
  // Turning it off clears overdue; a longer threshold moves the boundary.
  assert.strictEqual((await call('PUT /api/backup/reminder', { days: 'off' })).body.overdue, false);
  assert.deepStrictEqual((await call('PUT /api/backup/reminder', { days: 8 })).body.overdue, false);
  assert.strictEqual((await at('2026-03-19T12:00:00Z')).overdue, true);
});

test('fixed clock: a clock set back before the last backup reads as 0 days, not negative', async () => {
  const { call, clock, status } = await fixedClockApp();
  await call('POST /api/backup/mark-exported');
  clock.now = new Date('2026-03-01T00:00:00Z');
  const s = await status();
  assert.deepStrictEqual([s.daysSince, s.overdue], [0, false]);
});

// The owner's decision of 2026-12-12 in #23: a backup time in the future counts as "now". The first
// read that finds one stores now in its place, so the reminder counts from that moment, exactly as
// after a backup made then. Before, a time in the future read as 0 days until it came, so the
// reminder stayed off until 8 days after it (with the default 7 days).
test('fixed clock: a backup time in the future counts as now, and the reminder counts from then', async () => {
  for (const keys of [['last_encrypted_export_at'], ['last_backup_at'], ['last_encrypted_export_at', 'last_backup_at']]) {
    const { clock, status, adapter } = await fixedClockApp(); // now: 2026-03-10 12:00:00
    for (const k of keys) await adapter.run('INSERT INTO settings (key, value) VALUES (?, ?)', [k, '2099-01-01 00:00:00']);
    const first = await status();
    assert.deepStrictEqual([first.lastBackupAt, first.daysSince, first.overdue], ['2026-03-10 12:00:00', 0, false], `${keys}: counts as now`);
    if (keys.includes('last_encrypted_export_at')) assert.strictEqual(first.lastExportAt, '2026-03-10 12:00:00', `${keys}: lastExportAt too`);
    for (const k of keys) assert.strictEqual((await adapter.get('SELECT value FROM settings WHERE key = ?', [k])).value, '2026-03-10 12:00:00', `${k} now stores now`);
    clock.now = new Date('2026-03-17T12:00:00Z');
    assert.deepStrictEqual([(await status()).daysSince, (await status()).overdue], [7, false], `${keys}: 7 days later, not overdue yet`);
    clock.now = new Date('2026-03-18T12:00:00Z');
    assert.deepStrictEqual([(await status()).daysSince, (await status()).overdue], [8, true], `${keys}: 8 days later, overdue, as after a backup made then`);
  }
  // A time in the past is left as it is.
  const { status, adapter } = await fixedClockApp();
  await adapter.run("INSERT INTO settings (key, value) VALUES ('last_backup_at', '2026-03-09 12:00:00')");
  assert.deepStrictEqual([(await status()).lastBackupAt, (await status()).daysSince], ['2026-03-09 12:00:00', 1]);
});

test('fixed clock: daysSinceUtc and toUtcStamp on their own', async () => {
  const { daysSinceUtc, toUtcStamp } = await loadCore();
  assert.strictEqual(toUtcStamp(new Date('2026-12-31T23:59:59.999Z')), '2026-12-31 23:59:59');
  assert.strictEqual(daysSinceUtc('2026-01-01 00:00:00', new Date('2026-01-31T00:00:00Z')), 30);
  // The stamp is UTC: India's midnight (18:30 UTC the day before) is not a day boundary.
  assert.strictEqual(daysSinceUtc('2026-01-01 18:00:00', new Date('2026-01-01T19:00:00Z')), 0);
});

// ---- 3. What Home says (the decision of 2026-12-06) -------------------------------------------------

test('Home says a JSON or an encrypted backup clears the backup reminder, and no longer that only an encrypted one counts', () => {
  const fs = require('node:fs');
  const home = fs.readFileSync(path.join(__dirname, '..', 'public', 'home.html'), 'utf8');
  const a = home.indexOf('<div class="notif-settings" id="backupReminderSettings">');
  const box = home.slice(a, home.indexOf('<label for="backupReminderSelect">', a)).replace(/\s+/g, ' ');
  assert.ok(a > 0 && box.length > 0, 'the Backup reminder settings box');
  assert.match(box, /<p class="notif-hint">Warns you when a backup is overdue\.<\/p>/);
  assert.match(box, /A JSON backup or an encrypted full backup clears it, once the file is saved\./);
  assert.match(box, /The Ledger List import's safety backup counts too: it is an encrypted full backup\./);
  assert.match(box, /A CSV export doesn't count: it is not a backup you can restore\./);
  assert.doesNotMatch(home, /Only a full encrypted backup clears it|the encrypted full backup is overdue|neither is a complete restore point/);
});
