// The storage-move emulator tests E1 and E6 (scripts/emulator, docs/EMULATOR-TESTS.md) need the
// plannr-test emulator to run; these checks need none. They hold the scripts to what makes them safe
// and comparable with the runs of 2026-11-20/21: the emulator-only guard comes before any adb call,
// a missing argument stops before the guard, a missing adb is refused, nothing names a phone or a
// path on one PC, and every check of the November runs is still there under its own name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// The check names of the November runs (E1 on 53db636: 15 checks; E6 on 53db636: 27 checks), as
// they were printed then. A name may carry the APK's file name after it.
const NOVEMBER = {
  'scripts/emulator/e1-update-move.js': [
    'install the old build (', 'test data added', 'install -r the new build (',
    'the update keeps the app on localStorage, with the storage plugins seen',
    'the update kept every row (an update, not a reinstall)', 'no database file and no marker yet',
    'after the reload the app is on the file', 'the marker says native-v1, with the old copy kept',
    'the database file is there, the candidate is gone', 'every table matches what was there before the move',
    'a save goes through on the file', 'localStorage (the old copy) was not written by that save',
    '/api/storage reports the file', 'the meter shows the file and the Google backup estimate',
    'the panel says where the data is, and that the old copy is kept',
  ],
  'scripts/emulator/e6-way-back.js': [
    'install the old build', 'install -r the new build', 'on localStorage after the update',
    'moved: on the file', 'moved: every row', 'moved back: on localStorage', 'moved back: every row',
    'moved back: the marker says localstorage-v1, with the time', 'moved back: the database file is kept',
    'moved back: the page says so', 'moved back: a save goes to localStorage', 'moved again: on the file',
    'moved again: every row', 'moved again: with the save made after moving back',
    'moved again: marker native-v1, old copy kept', 'on the file, a save survives the app being killed at once',
    'delete refused until an encrypted backup is saved after the move', '…and the old copy is still there',
    'an encrypted backup of the file', '…recorded as saved', 'the old copy is deleted', 'no localStorage copy left',
    'the marker records it', 'the Google backup estimate is now the file alone', 'reopened: on the file',
    'reopened: every row', 'the meter and the panel no longer count an old copy',
  ],
};

function run(script, args, env = {}) {
  return spawnSync(process.execPath, [path.join(ROOT, script), ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000 });
}

for (const [script, names] of Object.entries(NOVEMBER)) {
  const base = path.basename(script);

  test(`${base}: it exists and parses`, () => {
    assert.ok(fs.existsSync(path.join(ROOT, script)), `${script} is missing`);
    const r = spawnSync(process.execPath, ['--check', path.join(ROOT, script)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });

  test(`${base}: the emulator-only guard runs before any adb call, the page or a file on the device`, () => {
    const src = read(script);
    const guard = src.indexOf('L.connect()');
    assert.ok(guard > 0, 'no L.connect() call');
    for (const use of ["adb('", 'appPage(', 'runAs(', 'pullAppFile(', 'sh(`']) {
      const first = src.indexOf(use, src.indexOf('(async () => {'));
      if (first >= 0) assert.ok(first > guard, `${use} before the guard`);
    }
    assert.doesNotMatch(src, /['"]-d['"]/, 'adb -d (a USB device) is never used');
    assert.doesNotMatch(src, /[A-Z]:[\\/]/, 'no path on one PC');
  });

  test(`${base}: every November check is still there under its own name`, () => {
    const src = read(script);
    for (const n of names) assert.ok(src.includes(`check('${n}`) || src.includes(`check(\`${n}`), `missing: ${n}`);
  });

  test(`${base}: a missing argument stops with the usage, before the guard (exit 2)`, () => {
    const r = run(script, []);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /--old <apk> is needed/);
    assert.match(r.stderr, /usage: npm run emu:/);
  });

  test(`${base}: no adb, no run: REFUSED (exit 3)`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-emu-noadb-'));
    try {
      const apk = path.join(dir, 'x.apk');
      fs.writeFileSync(apk, 'not an apk');
      const r = run(script, ['--old', apk, '--new', apk, '--out', dir], { ADB: path.join(dir, 'no-such-adb.exe') });
      assert.equal(r.status, 3, r.stdout + r.stderr);
      assert.match(r.stderr, /^REFUSED: adb could not run/m);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('emulator tests: npm run emu:e1 / emu:e6 run the committed scripts', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const [name, file] of [['emu:e1', 'scripts/emulator/e1-update-move.js'], ['emu:e6', 'scripts/emulator/e6-way-back.js']]) {
    const cmd = pkg.scripts[name];
    assert.ok(cmd, `package.json has no "${name}"`);
    assert.match(cmd, new RegExp(`^node (--[\\w=-]+ )*${file.replace(/[./]/g, '\\$&')}$`));
  }
});

test('emulator tests: docs/EMULATOR-TESTS.md says how to run them, emulator only, and what was not recovered', () => {
  const doc = read('docs/EMULATOR-TESTS.md');
  assert.match(doc, /npm run emu:e1 -- --old /);
  assert.match(doc, /npm run emu:e6 -- --old /);
  assert.match(doc, /plannr-test/);
  assert.match(doc, /never .*phone/i);
  assert.match(doc, /REFUSED/);
  assert.match(doc, /## What could not be recovered/);
  assert.match(read('docs/PHONE-TEST-CHECKLIST.md'), /EMULATOR-TESTS\.md/);
});
