// E1 on the emulator: update over the old storage, then the move (docs/step-1.4-storage-plan.md §5.3,
// docs/EMULATOR-TESTS.md). EMULATOR ONLY (plannr-test) and test data only: it uninstalls Plannr from
// the emulator first.
//   npm run emu:e1 -- --old <apk the phone had, 9d7fd97> --new <apk to test> [--entries 1000] [--label x]
//   1. uninstall Plannr from the EMULATOR, install --old (localStorage storage, no storage plugins);
//   2. add test data: the full fixture plus --entries typical entries, each saved through the app;
//   3. install --new over it (adb install -r): the data is still there, on localStorage;
//   4. run the move from the Data Backup page (passphrase twice, the step-1 backup, its confirmation),
//      timed; the page reloads onto the file;
//   5. the app is on the file, the marker says native-v1, every table matches what was there before
//      the move (read back by decrypting an encrypted backup), a save goes to the file, the meter
//      shows the file.
//   Added 2026-12-19 (marked "added" in the report):
//   6. the marker's per-table rows and SHA-256 match the database file itself, read on this PC with
//      the app's own fingerprint (core/storage-check.js); integrity_check ok;
//   7. the safety copy from before the move: named in the marker, on the phone, byte for byte the data
//      that was moved; the page says the move is not confirmed yet and the safety copy is kept;
//   8. "Delete the old copy": refused until an encrypted backup is saved on this install after the
//      move; after one (the page's own "Download encrypted backup") it asks first, and "Cancel" keeps
//      the old copy.
// The Android share sheet is answered inside the page: the files are still written and checked by
// the app; where they go is a person's choice, checked by hand on the real phone.
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const L = require('./lib.js');
const F = require('../../test/fixtures/full-dataset');
const { decrypt } = require('../../backup-crypto.js');

let args;
try {
  args = L.parseArgs(process.argv.slice(2), { entries: 1000 });
} catch (e) {
  console.error(`${e.message}\nusage: npm run emu:e1 -- --old <old apk> --new <new apk> [--entries 1000] [--label name] [--out folder]`);
  process.exit(2);
}
const SERIAL = L.connect(); // the emulator-only guard: exits with "REFUSED: ..." on anything else
const { adb, sh, runAs, appPage, done, wait, boot, api, PKG } = L;

const oldApk = args.old;
const newApk = args.new;
const label = `e1-${args.label}`;
const ENTRIES = args.entries;
const PASS = 'emulator-move-passphrase';
const out = { label, oldApk: path.basename(oldApk), newApk: path.basename(newApk), entries: ENTRIES, serial: SERIAL, startedAt: new Date().toISOString() };
const report = L.makeReport();
const check = report.check;
const added = { added: true };
const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

// The old build only (its db.js is synchronous).
const dumpOld = (p) => p.evaluate(async (src) => { const { db } = await import('/db.js'); return new Function('return ' + src)()(db); }, F.dumpAll.toString());
// The data as the app sees it now, wherever it is: an encrypted backup, decrypted here and read with
// node:sqlite (a temp file, deleted after). Making it does not record a backup time.
async function dumpViaBackup(p) {
  const b64 = await p.evaluate(async (pp) => {
    await import('/local-bootstrap.js');
    const r = await fetch('/api/backup/export-encrypted', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase: pp }) });
    if (!r.ok) return null;
    const buf = new Uint8Array(await (await r.blob()).arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, PASS);
  if (!b64) return null;
  const plain = await decrypt(Buffer.from(b64, 'base64'), PASS);
  const tmp = path.join(os.tmpdir(), `plannr-e1-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
  fs.writeFileSync(tmp, plain);
  const d = new DatabaseSync(tmp, { readOnly: true });
  try { return F.dumpAll(d); } finally { d.close(); fs.rmSync(tmp, { force: true }); }
}
// Every table, with the values saving an encrypted backup changes left out: the time of the last one
// (November), and since December the time of the last backup of any kind and of the last encrypted
// backup on this install (the owner's decisions of 2026-12-06 and 2026-12-12), which the move's own
// step-1 backup now records too.
const BACKUP_TIMES = ['last_encrypted_export_at', 'last_backup_at', 'install_encrypted_backup_at'];
const comparable = (d) => {
  const t = { ...d.tables };
  if (t.settings) t.settings = t.settings.filter((r) => !BACKUP_TIMES.includes(r.key));
  return { userVersion: d.userVersion, tables: t };
};
// What the old build had, as the new build sees it: every row of every old table, on the old columns.
function keptAcrossUpdate(oldD, newD) {
  const bad = [];
  for (const [t, rows] of Object.entries(oldD.tables)) {
    const now = newD.tables[t];
    if (!now) { bad.push(`${t}: gone`); continue; }
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const pick = (r) => cols.map((c) => r[c]);
    const a = rows.filter((r) => !(t === 'settings' && r.key === 'last_encrypted_export_at')).map(pick);
    const b = now.filter((r) => !(t === 'settings' && r.key === 'last_encrypted_export_at')).map(pick);
    if (t === 'settings') { // the new build may add settings of its own; every old one must be there unchanged
      const have = new Set(b.map((x) => JSON.stringify(x)));
      const missing = a.filter((x) => !have.has(JSON.stringify(x)));
      if (missing.length) bad.push(`settings: ${missing.length} changed or missing`);
    } else if (sha(a) !== sha(b)) bad.push(`${t}: ${a.length} rows before, ${b.length} after`);
  }
  return bad;
}
const rowsOf = (d) => Object.values(d.tables).reduce((n, r) => n + r.length, 0);
const lsChars = (p) => p.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + localStorage.getItem(k).length; } return n; });
const kvvfsKeys = (p) => p.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) if (String(localStorage.key(i)).startsWith('kvvfs-local')) n++; return n; });

// The database file as it is on the phone now, read on this PC with the app's own fingerprint.
async function fingerprintOfFile() {
  const { fingerprint } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'core', 'storage-check.js')).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-e1-file-'));
  try {
    const listing = runAs('ls databases');
    const main = L.pullAppFile('databases/plannrSQLite.db');
    if (!main) return { error: 'the database file could not be read', listing };
    fs.writeFileSync(path.join(dir, 'plannrSQLite.db'), main);
    for (const extra of ['-wal', '-journal']) {
      if (listing.includes(`plannrSQLite.db${extra}`)) {
        const b = L.pullAppFile(`databases/plannrSQLite.db${extra}`);
        if (b) fs.writeFileSync(path.join(dir, `plannrSQLite.db${extra}`), b);
      }
    }
    const d = new DatabaseSync(path.join(dir, 'plannrSQLite.db'), { readOnly: true });
    try {
      const adapter = { all: async (sql) => d.prepare(sql).all(), get: async (sql) => d.prepare(sql).get() };
      return { fp: await fingerprint(adapter), bytes: main.length, listing };
    } finally { d.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

let s = 20261120;
const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const day = (i) => new Date(Date.UTC(2025, 3, 1) + (i % 600) * 86400000).toISOString().slice(0, 10);
const REASONS = ['Cement 50 bags', 'Steel rods 12 mm', 'Sand, one load', 'Mason wages, week', 'Electrician', 'Floor tiles', 'Paint, 20 L', 'Transport'];

(async () => {
  console.log(`E1 on ${SERIAL} (plannr-test): ${label}`);
  // ---- 1-2. the old build with test data ----
  console.log('  uninstall (emulator):', adb('uninstall', PKG));
  const inst = adb('install', oldApk);
  if (!check(`install the old build (${path.basename(oldApk)})`, /Success/.test(inst), inst.split('\n').pop())) throw new Error('install failed');
  let p = await appPage();
  await boot(p);
  await p.evaluate(async ([src, data]) => { const { db } = await import('/db.js'); new Function('return ' + src)()(db, data); }, [F.seedInto.toString(), F.DATA]);
  await wait(2500);
  p = await appPage();
  await boot(p);
  const LIMIT = 5 * 1024 * 1024;
  const ledgers = (await api(p, 'GET', '/api/ledgers')).json;
  const mains = (ledgers.ledgers || ledgers).filter((l) => l.code !== 'CUSTOM');
  const t0 = Date.now();
  let addedRows = 0, refused = 0;
  // Each entry saved through the app, as a person would.
  for (let i = 0; i < ENTRIES; i++) {
    const l = pick(mains);
    const subs = l.subLedgers || l.subs || [];
    const body = { amountRupees: (Math.round(rnd() * 250000) / 100 + 50).toFixed(2), txDate: day(i), byType: 'user', byUserId: pick([1, 2]),
      ledgerCode: l.code, contractScope: pick(['extra', 'included']), reason: pick(REASONS) + ' #' + i };
    if (subs.length && rnd() < 0.7) body.subledgerCode = pick(subs).code;
    const r = await api(p, 'POST', '/api/cash-out', body);
    if (r.status === 201) addedRows++; else { refused++; if (refused <= 3) console.log('   refused:', r.status, JSON.stringify(r.json).slice(0, 200)); }
  }
  out.seed = { added: addedRows, refused, seconds: Math.round((Date.now() - t0) / 1000), localStorageChars: await lsChars(p) };
  check('test data added', addedRows >= ENTRIES && refused === 0, JSON.stringify(out.seed));
  const before = await dumpOld(p);
  out.before = { rows: rowsOf(before), tables: Object.keys(before.tables).length, userVersion: before.userVersion, fraction: +(out.seed.localStorageChars / LIMIT).toFixed(3) };
  console.log(`  before the update: ${out.before.rows} rows in ${out.before.tables} tables (user_version ${before.userVersion}), localStorage ${(100 * out.before.fraction).toFixed(1)}% full`);
  await wait(2500); // localStorage reaches the disk about 1 s after a write
  sh(`am force-stop ${PKG}`);

  // ---- 3. the new build over it ----
  const up = adb('install', '-r', newApk);
  check(`install -r the new build (${path.basename(newApk)})`, /Success/.test(up), up.split('\n').pop());
  p = await appPage();
  await p.evaluate(() => { location.href = '/data-backup.html'; });
  await p.waitForLoadState('load');
  await wait(1500);
  const stopped = await boot(p);
  const st0 = await L.storageNow(p);
  check('the update keeps the app on localStorage, with the storage plugins seen', !stopped && st0 && st0.use === 'localstorage' && st0.native === true, JSON.stringify(st0) + (stopped || ''));
  const kept = await dumpViaBackup(p);
  const lost = kept ? keptAcrossUpdate(before, kept) : ['no backup'];
  check('the update kept every row (an update, not a reinstall)', lost.length === 0, kept ? `${rowsOf(kept)} rows, user_version ${kept.userVersion}${lost.length ? '; ' + lost.join('; ') : ''}` : 'no backup');
  const pre = runAs('ls databases files 2>&1');
  check('no database file and no marker yet', !/plannrSQLite\.db|plannr-storage\.json/.test(pre), pre.replace(/\n/g, ' '));

  // ---- 4. the move, from the page ----
  await L.shareAnswered(p);
  await p.waitForSelector('#moveStart:not([hidden])');
  await p.fill('#movePass', PASS);
  await p.fill('#movePass2', PASS);
  const tMove = Date.now();
  await p.click('#moveBtn');
  await p.waitForSelector('.pl-confirm-backdrop:not([hidden]) [data-plc="ok"]', { timeout: 300000 });
  const tAsked = Date.now();
  const nav = p.waitForNavigation({ timeout: 900000 });
  await p.click('.pl-confirm-backdrop [data-plc="ok"]');
  await nav;
  const tDone = Date.now();
  out.timing = { backupSeconds: +((tAsked - tMove) / 1000).toFixed(1), moveSeconds: +((tDone - tAsked) / 1000).toFixed(1) };
  console.log(`  move: the backup took ${out.timing.backupSeconds} s; the move after the confirmation ${out.timing.moveSeconds} s`);

  // ---- 5. on the file ----
  await p.waitForLoadState('load');
  await wait(1500);
  const stopped2 = await boot(p);
  const st1 = await L.storageNow(p);
  check('after the reload the app is on the file', !stopped2 && st1 && st1.use === 'native', JSON.stringify(st1 && { use: st1.use, native: st1.native }) + (stopped2 || ''));
  const markerText = runAs('cat files/plannr-storage.json');
  let m = null; try { m = JSON.parse(markerText); } catch { /* checked below */ }
  out.marker = m;
  check('the marker says native-v1, with the old copy kept', m && m.storage === 'native-v1' && m.oldCopy && m.oldCopy.kept === true, markerText.slice(0, 300));
  const files = runAs('ls -l databases files 2>&1');
  out.files = files;
  check('the database file is there, the candidate is gone', /plannrSQLite\.db/.test(files) && !/plannr-movingSQLite\.db/.test(files), files.replace(/\n/g, ' | '));

  // (added) 6. the marker's per-table rows and checksums against the file itself, before anything
  // else is saved to it.
  const ff = await fingerprintOfFile();
  out.fileFingerprint = ff.fp ? { integrity: ff.fp.integrity, userVersion: ff.fp.userVersion, tables: ff.fp.tables, bytes: ff.bytes } : ff;
  check('(added) the database file reads on this PC: integrity_check ok', !!ff.fp && ff.fp.integrity === 'ok', ff.fp ? `${ff.bytes} bytes, ${ff.fp.integrity}` : ff.error, added);
  const per = (m && m.check && m.check.perTable) || {};
  const names = Object.keys(per).sort();
  const fileNames = ff.fp ? Object.keys(ff.fp.tables).sort() : [];
  const tableDiffs = [];
  for (const t of new Set([...names, ...fileNames])) {
    const a = per[t];
    const b = ff.fp && ff.fp.tables[t];
    if (!a || !b) tableDiffs.push(`${t}: ${a ? 'not in the file' : 'not in the marker'}`);
    else if (a.rows !== b.rows || a.sha256 !== b.sha256) tableDiffs.push(`${t}: marker ${a.rows} rows ${String(a.sha256).slice(0, 12)}, file ${b.rows} rows ${String(b.sha256).slice(0, 12)}`);
  }
  const fileRows = fileNames.reduce((n, t) => n + ff.fp.tables[t].rows, 0);
  check('(added) every table\'s row count and SHA-256 in the marker match the database file',
    !!ff.fp && names.length > 0 && tableDiffs.length === 0 && m.check.tables === names.length && m.check.rows === fileRows,
    tableDiffs.length ? tableDiffs.slice(0, 4).join('; ') : `${names.length} tables, ${fileRows} rows, each SHA-256 equal`, added);

  // (added) 7. the safety copy from before the move.
  const snapPath = m && m.safetyCopy && m.safetyCopy.snapshot;
  out.safetyCopy = m && m.safetyCopy;
  check('(added) the marker names the safety copy from before the move, not confirmed yet', !!snapPath && m.safetyCopy.confirmed === false, JSON.stringify(m && m.safetyCopy), added);
  const snapGz = snapPath ? L.pullAppFile(`files/${snapPath}`) : null;
  let snapSha = null;
  try { snapSha = snapGz ? crypto.createHash('sha256').update(zlib.gunzipSync(snapGz)).digest('hex') : null; } catch (e) { snapSha = `unreadable: ${e.message}`; }
  check('(added) the safety copy is on the phone and is, byte for byte, the data that was moved', !!snapSha && m.oldCopy && snapSha === m.oldCopy.checksum,
    snapGz ? `${snapGz.length} bytes gzipped; sha256 ${String(snapSha).slice(0, 16)}… vs the old copy's ${String(m.oldCopy && m.oldCopy.checksum).slice(0, 16)}…` : `not found: files/${snapPath}`, added);

  const after = await dumpViaBackup(p);
  check('every table matches what was there before the move', after && kept && sha(comparable(after)) === sha(comparable(kept)), after ? `${rowsOf(after)} rows, user_version ${after.userVersion}` : 'no backup');
  const lsBefore = await lsChars(p);
  const save = await api(p, 'POST', '/api/cash-in', { amountRupees: '1234.00', txDate: '2026-11-20', byType: 'relative', byLabel: 'E1 check', reason: 'saved on the file' });
  check('a save goes through on the file', save.status === 201, JSON.stringify(save.json).slice(0, 200));
  const lsAfter = await lsChars(p);
  check('localStorage (the old copy) was not written by that save', lsAfter === lsBefore, `${lsBefore} -> ${lsAfter} chars`);
  const storage = await api(p, 'GET', '/api/storage');
  out.storage = storage.json;
  check('/api/storage reports the file', storage.status === 200 && storage.json.kind === 'file' && storage.json.databaseBytes > 0, JSON.stringify(storage.json));
  await p.reload(); await p.waitForLoadState('load');
  // Wait for the page to fill the meter and the panel (it reads the database and the plugin's file
  // sizes first); a fixed 2.5 s was too short when the emulator was slow (RC run, 2026-11-21).
  const tFill = Date.now();
  await p.waitForFunction(() => { const t = (id) => (document.getElementById(id) || {}).textContent || '';
    return !/Checking/.test(t('storageText')) && t('moveDoneText').trim() && t('oldCopyText').trim(); }, null, { timeout: 60000 }).catch(() => null);
  out.pageFillMs = Date.now() - tFill; console.log(`  the page filled in ${out.pageFillMs} ms`);
  const meter = await p.evaluate(() => document.getElementById('storageText').textContent);
  check('the meter shows the file and the Google backup estimate', /^Your data file is .* of the 25 MB it allows/.test(meter), meter);
  const panel = await p.evaluate(() => [document.getElementById('moveDoneText').textContent, document.getElementById('oldCopyText').textContent]);
  check('the panel says where the data is, and that the old copy is kept', /own file/.test(panel[0]) && /old copy/i.test(panel[1]), panel.join(' / '));
  out.panel = panel;
  const confirmNote = await p.evaluate(() => (document.getElementById('moveConfirmText') || {}).textContent || '');
  check('(added) the page says the move is not confirmed yet and the safety copy is kept', /Not confirmed yet/.test(confirmNote) && /safety copy from before the move is kept/.test(confirmNote), confirmNote, added);

  // (added) 8. "Delete the old copy": the backup rule, then the question.
  await L.boot(p);
  await p.click('#deleteOldCopyBtn');
  await p.waitForFunction(() => document.getElementById('moveMsg').textContent.trim() || document.querySelector('.pl-confirm-backdrop:not([hidden])'), null, { timeout: 30000 }).catch(() => null);
  const refusedMsg = await p.evaluate(() => document.getElementById('moveMsg').textContent);
  const askedEarly = await p.$('.pl-confirm-backdrop:not([hidden])');
  if (askedEarly) await p.click('.pl-confirm-backdrop [data-plc="cancel"]').catch(() => {});
  check('(added) delete refused: no encrypted backup saved on this install since the move (the step-1 backup is older)', /Save an encrypted backup first/.test(refusedMsg) && !askedEarly, refusedMsg, added);
  check('(added) …and the old copy is still there', (await kvvfsKeys(p)) > 0, '', added);
  // An encrypted backup the way a person makes one: the page's "Download encrypted backup".
  await L.shareAnswered(p);
  await p.fill('#encExportPass', PASS);
  await p.fill('#encExportPass2', PASS);
  await p.click('#encExportBtn');
  await p.waitForFunction(() => !document.getElementById('encExportBtn').disabled && !document.getElementById('encExportPass').value, null, { timeout: 120000 }).catch(() => null);
  await wait(1500);
  const rem = (await api(p, 'GET', '/api/backup/reminder')).json || {};
  out.installEncryptedBackupAt = rem.installEncryptedBackupAt;
  const movedAtMs = Date.parse(m && m.movedAt);
  const backupMs = Date.parse(String(rem.installEncryptedBackupAt || '').replace(' ', 'T') + (/Z$|[+-]\d\d:?\d\d$/.test(String(rem.installEncryptedBackupAt || '')) ? '' : 'Z'));
  check('(added) the page\'s encrypted backup is recorded as made on this install, after the move', Number.isFinite(backupMs) && backupMs > movedAtMs, `${rem.installEncryptedBackupAt} vs moved ${m && m.movedAt}`, added);
  await wait(1100); // the backup's time must be later than the move's, to the second
  await p.click('#deleteOldCopyBtn');
  const asked = await p.waitForSelector('.pl-confirm-backdrop:not([hidden]) [data-plc="cancel"]', { timeout: 30000 }).then(() => true, () => false);
  const question = asked ? await p.evaluate(() => (document.querySelector('.pl-confirm-backdrop:not([hidden])') || {}).textContent || '') : '';
  check('(added) after that backup, deleting asks first ("cannot be undone")', asked && /cannot be undone/.test(question), question.replace(/\s+/g, ' ').trim().slice(0, 200), added);
  if (asked) await p.click('.pl-confirm-backdrop [data-plc="cancel"]');
  await p.waitForFunction(() => /old copy is kept/.test(document.getElementById('moveMsg').textContent), null, { timeout: 30000 }).catch(() => null);
  const keptMsg = await p.evaluate(() => document.getElementById('moveMsg').textContent);
  const m2 = (() => { try { return JSON.parse(runAs('cat files/plannr-storage.json')); } catch { return null; } })();
  check('(added) "Cancel" keeps the old copy: the page says so, the copy and the marker are unchanged',
    /The old copy is kept/.test(keptMsg) && (await kvvfsKeys(p)) > 0 && m2 && m2.oldCopy && m2.oldCopy.kept === true, `${keptMsg} / marker oldCopy.kept=${m2 && m2.oldCopy && m2.oldCopy.kept}`, added);

  const sum = report.summary();
  out.checks = report.results;
  out.summary = sum;
  out.finishedAt = new Date().toISOString();
  const rec = L.writeRecord(args.out, label, out);
  console.log(sum.text);
  console.log(sum.failed ? `${sum.failed} CHECK(S) FAILED` : 'ALL CHECKS PASSED');
  console.log(`  record: ${rec}`);
  await done();
  process.exit(sum.failed ? 1 : 0);
})().catch(async (e) => {
  console.error('FAILED:', e && e.stack || e);
  out.error = String(e && e.stack || e);
  out.checks = report.results;
  out.summary = report.summary();
  console.log(out.summary.text);
  try { L.writeRecord(args.out, label, out); } catch { /* the console has it */ }
  await done();
  process.exit(1);
});
