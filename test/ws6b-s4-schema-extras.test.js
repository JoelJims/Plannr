// S4 (review 2026-11-21): a crafted backup could bring triggers or views, which then run inside the
// app's own database (a trigger fires on the app's next write). Plannr has never created a trigger
// or a view, so a database image that has one is refused before anything is replaced: by every
// adapter's replaceWith (the restore, the recovery screen's restore and the storage move all go
// through it), and by the old localStorage restore (public/local-snapshot.js).
const H = require('./helpers');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const { encrypt, decrypt } = require('../backup-crypto');
const { makeFakePlugins } = require('./_fake-capacitor-sqlite.js');

const ROOT = path.join(__dirname, '..');
const plainRows = (rows) => rows.map((r) => ({ ...r })); // node:sqlite rows have a null prototype
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const PASS = 'schema-extras-passphrase';
const RESTORE_FAILED = "Couldn't restore this backup. Your data hasn't changed.";
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-s4-'));
let n = 0;

before(async () => { await H.startApp(); });
after(async () => { await H.stopApp(); fs.rmSync(DIR, { recursive: true, force: true }); });

// `bytes` (a SQLite image) with `sql` run on it.
function withSql(bytes, sql) {
  const f = path.join(DIR, `img-${++n}.db`);
  fs.writeFileSync(f, bytes);
  const d = new DatabaseSync(f);
  d.exec(sql);
  d.close();
  return new Uint8Array(fs.readFileSync(f));
}
const TRIGGER = "CREATE TRIGGER s4_t AFTER INSERT ON cash_in BEGIN INSERT INTO settings (key, value) VALUES ('s4', 'fired') ON CONFLICT(key) DO UPDATE SET value = 'fired'; END;";
const VIEW = 'CREATE VIEW s4_v AS SELECT 1 AS x;';
const settingsS4 = () => H.db.prepare("SELECT value FROM settings WHERE key = 's4'").get();
const objectsOf = (type) => H.db.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type).map((r) => r.name);

test('an encrypted backup with a trigger or a view is refused, and nothing changes', async () => {
  const exp = await H.raw('POST', '/api/backup/export-encrypted', { passphrase: PASS });
  assert.strictEqual(exp.status, 200);
  const plain = await decrypt(await exp.bytes(), PASS);
  const before = H.db.prepare('SELECT COUNT(*) AS n FROM cash_in').get().n;

  for (const sql of [TRIGGER, VIEW]) {
    const crafted = await encrypt(withSql(plain, sql), PASS);
    const r = await H.post('/api/backup/import-encrypted', { passphrase: PASS, dataBase64: Buffer.from(crafted).toString('base64') });
    assert.notStrictEqual(r.status, 200, sql);
    assert.strictEqual(r.json.error, RESTORE_FAILED, sql);
    assert.deepStrictEqual(objectsOf('trigger'), [], sql);
    assert.deepStrictEqual(objectsOf('view'), [], sql);
  }
  const s = await H.post('/api/cash-in', { amountRupees: '1.00', txDate: '2026-11-20', byType: 'relative', byLabel: 'S4', reason: 'after the refused restore' });
  assert.strictEqual(s.status, 201);
  assert.strictEqual(H.db.prepare('SELECT COUNT(*) AS n FROM cash_in').get().n, before + 1);
  assert.strictEqual(settingsS4(), undefined, 'no trigger fired');
});

test('an encrypted backup without triggers or views still restores', async () => {
  const exp = await H.raw('POST', '/api/backup/export-encrypted', { passphrase: PASS });
  const r = await H.post('/api/backup/import-encrypted', { passphrase: PASS, dataBase64: Buffer.from(await exp.bytes()).toString('base64') });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
});

// The adapters themselves, on their own files.
function imageWith(sql) {
  const f = path.join(DIR, `src-${++n}.db`);
  const d = new DatabaseSync(f);
  d.exec(`CREATE TABLE cash_in (x); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO cash_in VALUES (1); ${sql}`);
  d.close();
  return new Uint8Array(fs.readFileSync(f));
}

test('db-adapter-node: replaceWith refuses an image with a trigger or a view and changes nothing', async () => {
  const { openNodeSqliteAdapter } = await load('db-adapter-node.js');
  const file = path.join(DIR, `node-${++n}.db`);
  const db = openNodeSqliteAdapter(file);
  try {
    await db.exec("CREATE TABLE t (a); INSERT INTO t VALUES ('mine')");
    for (const sql of [TRIGGER, VIEW]) {
      await assert.rejects(db.replaceWith(imageWith(sql)), /has a trigger or a view \((s4_t|s4_v)\); a Plannr database never has one/);
      assert.deepStrictEqual(plainRows(await db.all('SELECT a FROM t')), [{ a: 'mine' }]);
    }
    assert.deepStrictEqual(fs.readdirSync(DIR).filter((f) => f.startsWith(path.basename(file) + '.incoming-')), []);
    await db.replaceWith(imageWith(''));
    assert.deepStrictEqual(plainRows(await db.all('SELECT x FROM cash_in')), [{ x: 1 }]);
  } finally { await db.close(); }
});

test('db-adapter-capacitor: replaceWith refuses an image with a trigger or a view and changes nothing', async () => {
  const { openCapacitorAdapter } = await load('public/db-adapter-capacitor.js');
  const phone = makeFakePlugins(fs.mkdtempSync(path.join(DIR, 'phone-')));
  const db = await openCapacitorAdapter(phone);
  try {
    await db.exec("CREATE TABLE t (a); INSERT INTO t VALUES ('mine')");
    for (const sql of [TRIGGER, VIEW]) {
      await assert.rejects(db.replaceWith(imageWith(sql)), /has a trigger or a view \((s4_t|s4_v)\); a Plannr database never has one/);
      assert.deepStrictEqual(fs.readdirSync(phone.databasesDir).sort(), ['plannrSQLite.db'], 'the refused candidate is removed');
      assert.deepStrictEqual(plainRows(await db.all('SELECT a FROM t')), [{ a: 'mine' }]);
    }
    await db.replaceWith(imageWith(''));
    assert.deepStrictEqual(plainRows(await db.all('SELECT x FROM cash_in')), [{ x: 1 }]);
  } finally { await db.close(); }
});
