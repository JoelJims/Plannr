// The packaged desktop app (an electron-builder installer) runs db.js from inside app.asar, a file
// that Electron reads as a folder but that nothing can create a folder in. The desktop's database is
// userData/plannr.db (PLANNR_DB, desktop/core-api.js), so db.js must not need its own data/ folder:
// it used to create data/ next to itself whatever PLANNR_DB said, and the installed app stopped at
// start with "ENOTDIR, not a directory" (found on the unsigned NSIS test build, 2026-12-19).
//
// Here a copy of db.js (and what it imports) sits in a temporary folder where data is a FILE, so
// creating data/ fails the same way. With PLANNR_DB naming a file elsewhere, db.js must open it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');

function copyDbModule(dir) {
  for (const rel of ['db.js', 'ledgers.js', path.join('core', 'db-adapter.js')]) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  }
}

function openWith(dbFile, appDir) {
  const script = `
    const m = await import(${JSON.stringify(pathToFileURL(path.join(appDir, 'db.js')).href)});
    if (m.ready) await m.ready();
    m.db.exec('CREATE TABLE probe (x INTEGER)');
    m.db.prepare('INSERT INTO probe (x) VALUES (?)').run(7);
    const x = m.db.prepare('SELECT x FROM probe').get().x;
    m.db.close();
    process.stdout.write(JSON.stringify({ path: m.DB_PATH, x }));
  `;
  return spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
    env: { ...process.env, PLANNR_DB: dbFile }, encoding: 'utf8', timeout: 60000,
  });
}

test('db.js opens PLANNR_DB when it cannot create a data/ folder next to itself (the packaged app.asar)', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-asar-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const appDir = path.join(tmp, 'app');
  copyDbModule(appDir);
  fs.writeFileSync(path.join(appDir, 'data'), 'a file, as inside app.asar: no folder can be made here');
  const userData = path.join(tmp, 'userData');
  fs.mkdirSync(userData);
  const dbFile = path.join(userData, 'plannr.db');

  const r = openWith(dbFile, appDir);
  assert.equal(r.status, 0, `db.js did not open PLANNR_DB:\n${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.path, dbFile);
  assert.equal(out.x, 7, 'a row was written to and read back from PLANNR_DB');
  assert.ok(fs.statSync(dbFile).size > 0, 'the database file is in the userData folder');
  assert.ok(fs.statSync(path.join(appDir, 'data')).isFile(), 'nothing was made at <app>/data');
});

test('db.js makes the folder of the database file it opens', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-dbdir-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const appDir = path.join(tmp, 'app');
  copyDbModule(appDir);
  const dbFile = path.join(tmp, 'not-made-yet', 'plannr.db');

  const r = openWith(dbFile, appDir);
  assert.equal(r.status, 0, `db.js did not open PLANNR_DB:\n${r.stderr}`);
  assert.ok(fs.statSync(dbFile).size > 0, 'the folder and the database file were made');
});
