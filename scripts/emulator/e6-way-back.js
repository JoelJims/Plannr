// E6 on the emulator: the way back (docs/step-1.4-storage-plan.md §5.3, docs/EMULATOR-TESTS.md).
// EMULATOR ONLY (plannr-test) and test data only: it uninstalls Plannr from the emulator first.
//   npm run emu:e6 -- --old <apk the phone had, 9d7fd97> --new <apk to test> [--label x]
//   1. a clean Plannr: the old build with the full fixture and 200 entries, the new build over it, the
//      move (as in E1);
//   2. "Move data back": the app reopens on localStorage with every row, the database file is kept,
//      the page says so; a save goes to localStorage;
//   3. the move again: back on the file with every row (and that save);
//   4. deleting the old copy is refused until an encrypted backup is saved after the move; then it is
//      deleted: no localStorage copy left, the marker records it, the meter drops the old copy, the
//      app still opens on the file with every row.
//   Added 2026-12-19 (marked "added" in the report):
//   4a. before deleting, the app asks; "Cancel" keeps the old copy;
//   5. back to localStorage once more, then two interrupted moves, with the data checked each time:
//      - rollback: the new file is spoiled while the move runs (between writing it and checking it);
//        the check fails, the move undoes itself and the app stays on localStorage, every row;
//      - resume after a kill: the app is force-stopped inside the move (after the new file is
//        written); reopened it is on localStorage with every row and offers "Continue", which
//        finishes the move with every row.
//   The test-only pause (localStorage plannr-test-move-delay-ms, public/storage-native.js) lands the
//   spoiling and the kill in the right step, as in E3.
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const L = require('./lib.js');
const F = require('../../test/fixtures/full-dataset');

let args;
try {
  args = L.parseArgs(process.argv.slice(2));
} catch (e) {
  console.error(`${e.message}\nusage: npm run emu:e6 -- --old <old apk> --new <new apk> [--label name] [--out folder]`);
  process.exit(2);
}
const SERIAL = L.connect(); // the emulator-only guard: exits with "REFUSED: ..." on anything else
const { adb, sh, runAs, appPage, wait, boot, api, PKG, openBackupPage, confirmUntilReload } = L;

const oldApk = args.old;
const newApk = args.new;
const label = `e6-${args.label}`;
const PASS = 'emulator-way-back-passphrase';
const DELAY = 3001; // ms; the test-only pause at each step of the move (a value nothing else uses)
const out = { label, oldApk: path.basename(oldApk), newApk: path.basename(newApk), serial: SERIAL, startedAt: new Date().toISOString() };
const report = L.makeReport();
const check = report.check;
const added = { added: true };
const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

async function dump(p) {
  const b64 = await p.evaluate(async () => {
    await import('/local-bootstrap.js');
    const { exportSnapshotBytes } = await import('/local-snapshot.js');
    const buf = await exportSnapshotBytes();
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const tmp = path.join(os.tmpdir(), `plannr-e6-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
  fs.writeFileSync(tmp, Buffer.from(b64, 'base64'));
  const d = new DatabaseSync(tmp, { readOnly: true });
  try { return F.dumpAll(d); } finally { d.close(); fs.rmSync(tmp, { force: true }); }
}
// Every table, with the values saving an encrypted backup changes left out (see E1's BACKUP_TIMES).
const BACKUP_TIMES = ['last_encrypted_export_at', 'last_backup_at', 'install_encrypted_backup_at'];
const comparable = (d) => {
  const t = { ...d.tables };
  if (t.settings) t.settings = t.settings.filter((r) => !BACKUP_TIMES.includes(r.key));
  return sha({ userVersion: d.userVersion, tables: t });
};
const rowsOf = (d) => Object.values(d.tables).reduce((n, r) => n + r.length, 0);
const kvvfsKeys = (p) => p.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) if (String(localStorage.key(i)).startsWith('kvvfs-local')) n++; return n; });
const marker = () => { try { return JSON.parse(runAs('cat files/plannr-storage.json')); } catch { return null; } };
const files = () => runAs('ls -l databases 2>&1').replace(/\n/g, ' | ');

let s = 20261122;
const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const day = (i) => new Date(Date.UTC(2025, 3, 1) + (i % 600) * 86400000).toISOString().slice(0, 10);

async function moveFromPage(p, button = '#moveBtn') {
  await L.shareAnswered(p);
  await p.fill('#movePass', PASS);
  await p.fill('#movePass2', PASS);
  await p.click(button);
  await confirmUntilReload(p);
}

// The test-only pause at each step of the move, and a count of the pauses the page has reached.
const armPauses = (p) => p.evaluate((D) => {
  localStorage.setItem('plannr-test-move-delay-ms', String(D));
  window.__cp = 0;
  const real = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...a) => { if (ms === D) window.__cp++; return real(fn, ms, ...a); };
}, DELAY);
// Starts the move from `button` and returns once the page is inside pause n (clicking the backup's
// confirmation on the way), or with the pause it reached.
async function startMoveUntilPause(p, button, n) {
  await armPauses(p);
  await L.shareAnswered(p);
  await p.fill('#movePass', PASS);
  await p.fill('#movePass2', PASS);
  await p.click(button);
  const t0 = Date.now();
  let reached = 0;
  while (Date.now() - t0 < 240000) {
    reached = await p.evaluate(() => window.__cp).catch(() => -1);
    if (reached >= n) break;
    const ok = await p.$('.pl-confirm-backdrop:not([hidden]) [data-plc="ok"]').catch(() => null);
    if (ok) await ok.click().catch(() => {});
    await wait(150);
  }
  return reached;
}
// The pauses come at: 1 before-space, 2 before-backup, 3 before-snapshot, 4 before-write,
// 5 after-write, 6 before-check (core/storage-move.js moveToFile).
const AFTER_WRITE = 5;

(async () => {
  console.log(`E6 on ${SERIAL} (plannr-test): ${label}`);
  adb('uninstall', PKG);
  check('install the old build', /Success/.test(adb('install', oldApk)));
  let p = await appPage();
  await boot(p);
  await p.evaluate(async ([src, data]) => { const { db } = await import('/db.js'); new Function('return ' + src)()(db, data); }, [F.seedInto.toString(), F.DATA]);
  await wait(2500);
  p = await appPage();
  await boot(p);
  const ledgers = (await api(p, 'GET', '/api/ledgers')).json;
  const mains = (ledgers.ledgers || ledgers).filter((l) => l.code !== 'CUSTOM');
  for (let i = 0; i < 200; i++) {
    const l = pick(mains);
    const subs = l.subLedgers || [];
    const body = { amountRupees: (Math.round(rnd() * 250000) / 100 + 50).toFixed(2), txDate: day(i), byType: 'user', byUserId: pick([1, 2]), ledgerCode: l.code, contractScope: 'extra', reason: 'Way back entry #' + i };
    if (subs.length && rnd() < 0.7) body.subledgerCode = pick(subs).code;
    await api(p, 'POST', '/api/cash-out', body);
  }
  await wait(2500);
  sh(`am force-stop ${PKG}`);
  check('install -r the new build', /Success/.test(adb('install', '-r', newApk)));

  // ---- 1. the move ----
  let st;
  ({ p, st } = await openBackupPage());
  check('on localStorage after the update', st && st.use === 'localstorage');
  const base = await dump(p);
  out.rows = rowsOf(base);
  await moveFromPage(p);
  st = await L.storageNow(p);
  check('moved: on the file', st && st.use === 'native');
  const onFile = await dump(p);
  check('moved: every row', comparable(onFile) === comparable(base));

  // ---- 2. the way back ----
  await p.click('#moveBackBtn');
  await confirmUntilReload(p);
  st = await L.storageNow(p);
  check('moved back: on localStorage', st && st.use === 'localstorage', JSON.stringify(st && { use: st.use }));
  const back = await dump(p);
  check('moved back: every row', comparable(back) === comparable(onFile));
  const m1 = marker();
  check('moved back: the marker says localstorage-v1, with the time', m1 && m1.storage === 'localstorage-v1' && !!m1.movedBackAt, JSON.stringify(m1 && { storage: m1.storage, movedBackAt: m1.movedBackAt }));
  const f1 = files();
  check('moved back: the database file is kept', /plannrSQLite\.db/.test(f1), f1);
  const stateText = await p.evaluate(() => document.getElementById('moveStateText').textContent);
  check('moved back: the page says so', /moved back to the old storage on .*The database file is kept/.test(stateText), stateText);
  const save = await api(p, 'POST', '/api/cash-in', { amountRupees: '77.00', txDate: '2026-11-20', byType: 'relative', byLabel: 'E6', reason: 'saved after moving back' });
  check('moved back: a save goes to localStorage', save.status === 201);
  const fileBytesBack = files();
  // The WebView writes localStorage to disk a few seconds late (E3); let that save reach the disk
  // before the kill below, which is about the next save only.
  await wait(8000);
  // A save, then the app killed at once: on localStorage the WebView may not have written it to disk
  // yet (recorded, not judged: it depends on timing).
  const quick = async (reason) => {
    const r = await api(p, 'POST', '/api/cash-in', { amountRupees: '1.00', txDate: '2026-11-20', byType: 'relative', byLabel: 'E6', reason });
    sh(`am force-stop ${PKG}`);
    ({ p, st } = await openBackupPage());
    return { saved: r.status === 201, kept: JSON.stringify((await api(p, 'GET', '/api/cash-in')).json).includes(reason) };
  };
  out.killAfterSaveLocal = await quick('killed right after saving, on localStorage');
  console.log('  (recorded) a save on localStorage, then killed at once:', JSON.stringify(out.killAfterSaveLocal));
  const afterSave = await dump(p);

  // ---- 3. the move again ----
  await moveFromPage(p);
  st = await L.storageNow(p);
  check('moved again: on the file', st && st.use === 'native');
  const again = await dump(p);
  check('moved again: every row', comparable(again) === comparable(afterSave));
  check('moved again: with the save made after moving back', again.tables.cash_in.some((r) => r.reason === 'saved after moving back'));
  const m2 = marker();
  check('moved again: marker native-v1, old copy kept', m2 && m2.storage === 'native-v1' && m2.oldCopy && m2.oldCopy.kept === true);
  out.filesBeforeAgain = fileBytesBack;
  const k = await quick('killed right after saving, on the file');
  out.killAfterSaveFile = k;
  check('on the file, a save survives the app being killed at once', k.saved && k.kept, JSON.stringify(k));
  const again2 = await dump(p);

  // ---- 4. deleting the old copy ----
  await p.click('#deleteOldCopyBtn');
  await wait(1500);
  const refused = await p.evaluate(() => document.getElementById('moveMsg').textContent);
  check('delete refused until an encrypted backup is saved after the move', /Save an encrypted backup first/.test(refused), refused);
  check('…and the old copy is still there', (await kvvfsKeys(p)) > 0);
  const enc = await api(p, 'POST', '/api/backup/export-encrypted', { passphrase: PASS });
  check('an encrypted backup of the file', enc.status === 200, String(enc.status));
  // The page records the backup's time once its file is saved (saveFile -> mark-exported); the same here.
  const marked = await api(p, 'POST', '/api/backup/mark-exported');
  check('…recorded as saved', marked.status === 200, String(marked.status));
  await wait(1100); // the backup's time must be later than the move's, to the second
  // (added) 4a. it asks first, and "Cancel" keeps the old copy.
  await p.click('#deleteOldCopyBtn');
  const asked = await p.waitForSelector('.pl-confirm-backdrop:not([hidden]) [data-plc="cancel"]', { timeout: 30000 }).then(() => true, () => false);
  const question = asked ? await p.evaluate(() => (document.querySelector('.pl-confirm-backdrop:not([hidden])') || {}).textContent || '') : '';
  check('(added) deleting the old copy asks first ("cannot be undone")', asked && /cannot be undone/.test(question), question.replace(/\s+/g, ' ').trim().slice(0, 200), added);
  if (asked) await p.click('.pl-confirm-backdrop [data-plc="cancel"]');
  await p.waitForFunction(() => /old copy is kept/.test(document.getElementById('moveMsg').textContent), null, { timeout: 30000 }).catch(() => null);
  const keptMsg = await p.evaluate(() => document.getElementById('moveMsg').textContent);
  const mk = marker();
  check('(added) "Cancel" keeps the old copy (the page says so; the copy and the marker unchanged)', /The old copy is kept/.test(keptMsg) && (await kvvfsKeys(p)) > 0 && mk && mk.oldCopy && mk.oldCopy.kept === true, keptMsg, added);
  await p.click('#deleteOldCopyBtn');
  await p.waitForSelector('.pl-confirm-backdrop:not([hidden]) [data-plc="ok"]', { timeout: 30000 });
  await p.click('.pl-confirm-backdrop [data-plc="ok"]');
  await p.waitForFunction(() => /deleted/.test(document.getElementById('moveMsg').textContent), null, { timeout: 60000 }).catch(() => {});
  const delMsg = await p.evaluate(() => document.getElementById('moveMsg').textContent);
  check('the old copy is deleted', /The old copy was deleted/.test(delMsg), delMsg);
  check('no localStorage copy left', (await kvvfsKeys(p)) === 0);
  const m3 = marker();
  check('the marker records it', m3 && m3.storage === 'native-v1' && m3.oldCopy && m3.oldCopy.kept === false && !!m3.oldCopy.deletedAt, JSON.stringify(m3 && m3.oldCopy));
  const storage = (await api(p, 'GET', '/api/storage')).json;
  check('the Google backup estimate is now the file alone', storage.kind === 'file' && storage.backupBytes === storage.databaseBytes, JSON.stringify({ databaseBytes: storage.databaseBytes, backupBytes: storage.backupBytes }));
  ({ p, st } = await openBackupPage());
  check('reopened: on the file', st && st.use === 'native');
  const last = await dump(p);
  check('reopened: every row', comparable(last) === comparable(again2));
  const texts = await p.evaluate(() => [document.getElementById('storageText').textContent, document.getElementById('oldCopyText').textContent]);
  check('the meter and the panel no longer count an old copy', !/old copy/.test(texts[0]) && /The old copy was deleted on/.test(texts[1]), texts.join(' / '));

  // ---- 5. (added) back once more, then a move that rolls back and a move killed half-way ----
  await p.click('#moveBackBtn');
  await confirmUntilReload(p);
  st = await L.storageNow(p);
  const back2 = await dump(p);
  check('(added) moved back again (after the old copy was deleted): on localStorage, every row', st && st.use === 'localstorage' && comparable(back2) === comparable(last), JSON.stringify(st && { use: st.use }), added);

  // Rollback: the new file is spoiled between writing it and checking it.
  ({ p, st } = await openBackupPage());
  const beforeRollback = await dump(p);
  const reached = await startMoveUntilPause(p, '#moveBtn', AFTER_WRITE);
  const candidateBefore = files();
  runAs("printf 'this is not a database, spoiled by E6' > databases/plannr-movingSQLite.db");
  out.rollback = { reachedPause: reached, filesWhenSpoiled: candidateBefore };
  await p.waitForFunction(() => document.getElementById('moveOverlay').hidden && document.getElementById('moveMsg').textContent.trim(), null, { timeout: 180000 }).catch(() => null);
  const rbMsg = await p.evaluate(() => document.getElementById('moveMsg').textContent);
  out.rollback.message = rbMsg;
  check('(added) rollback: a new file that fails its check stops the move ("still in the old storage, unchanged")',
    reached === AFTER_WRITE && /plannr-movingSQLite\.db/.test(candidateBefore) && /still in the old storage, unchanged/.test(rbMsg), `pause ${reached}; ${rbMsg}`, added);
  await p.evaluate(() => localStorage.removeItem('plannr-test-move-delay-ms'));
  const filesAfterRb = files();
  const mrb = marker();
  check('(added) rollback: the spoiled new file is removed and the marker still says localstorage-v1',
    !/plannr-movingSQLite\.db/.test(filesAfterRb) && mrb && mrb.storage === 'localstorage-v1', `${filesAfterRb} / marker ${mrb && mrb.storage}`, added);
  ({ p, st } = await openBackupPage());
  const afterRb = await dump(p);
  check('(added) rollback: reopened on localStorage with every row as before the move', st && st.use === 'localstorage' && comparable(afterRb) === comparable(beforeRollback), JSON.stringify(st && { use: st.use }), added);
  const rbSave = await api(p, 'POST', '/api/cash-in', { amountRupees: '5.00', txDate: '2026-12-19', byType: 'relative', byLabel: 'E6', reason: 'saved after the rollback' });
  check('(added) rollback: a save goes through on localStorage', rbSave.status === 201, '', added);
  await wait(8000); // let that save reach the disk before the kill below

  // Resume after a kill: force-stopped inside the move, after the new file is written.
  ({ p, st } = await openBackupPage());
  const beforeKill = await dump(p);
  const prompt0 = await p.evaluate(() => !document.getElementById('moveInterrupted').hidden);
  const killAt = await startMoveUntilPause(p, prompt0 ? '#moveContinueBtn' : '#moveBtn', AFTER_WRITE);
  const filesAtKill = files();
  sh(`am force-stop ${PKG}`);
  out.resume = { startedWith: prompt0 ? 'Continue' : 'Move', killedInPause: killAt, filesAtKill };
  check('(added) resume: the app was killed inside the move, after the new file was written', killAt === AFTER_WRITE && /plannr-movingSQLite\.db/.test(filesAtKill), `pause ${killAt}; ${filesAtKill}`, added);
  await wait(1500);
  ({ p, st } = await openBackupPage());
  await p.evaluate(() => localStorage.removeItem('plannr-test-move-delay-ms'));
  const afterKill = await dump(p);
  const filesReopen = files();
  check('(added) resume: reopened on localStorage with every row, the half-made file cleared',
    st && st.use === 'localstorage' && comparable(afterKill) === comparable(beforeKill) && !/plannr-movingSQLite\.db/.test(filesReopen), `${JSON.stringify(st && { use: st.use })} ${filesReopen}`, added);
  const prompt = await p.evaluate(() => !document.getElementById('moveInterrupted').hidden);
  check('(added) resume: the page offers "Continue"', prompt, '', added);
  if (prompt) {
    await L.shareAnswered(p);
    await p.fill('#movePass', PASS);
    await p.fill('#movePass2', PASS);
    await p.click('#moveContinueBtn');
    await confirmUntilReload(p);
  }
  st = await L.storageNow(p);
  const resumed = prompt ? await dump(p) : null;
  const mr = marker();
  check('(added) resume: "Continue" finishes the move: on the file, every row, marker native-v1, no half-made file',
    !!resumed && st && st.use === 'native' && comparable(resumed) === comparable(beforeKill) && mr && mr.storage === 'native-v1' && !/plannr-movingSQLite\.db/.test(files()),
    JSON.stringify(st && { use: st.use, rows: resumed && rowsOf(resumed) }), added);
  const endSave = await api(p, 'POST', '/api/cash-in', { amountRupees: '6.00', txDate: '2026-12-19', byType: 'relative', byLabel: 'E6', reason: 'saved after Continue' });
  check('(added) resume: a save goes through on the file, and the save made after the rollback is there',
    endSave.status === 201 && !!resumed && resumed.tables.cash_in.some((r) => r.reason === 'saved after the rollback'), '', added);

  const sum = report.summary();
  out.checks = report.results;
  out.summary = sum;
  out.finishedAt = new Date().toISOString();
  const rec = L.writeRecord(args.out, label, out);
  console.log(sum.text);
  console.log(sum.failed ? `${sum.failed} CHECK(S) FAILED` : 'ALL CHECKS PASSED');
  console.log(`  record: ${rec}`);
  await L.done();
  process.exit(sum.failed ? 1 : 0);
})().catch(async (e) => {
  console.error('FAILED:', e && e.stack || e);
  out.error = String(e && e.stack || e);
  out.checks = report.results;
  out.summary = report.summary();
  console.log(out.summary.text);
  try { L.writeRecord(args.out, label, out); } catch { /* the console has it */ }
  await L.done();
  process.exit(1);
});
