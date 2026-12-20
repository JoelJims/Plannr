// scripts/emulator/lib.js: the emulator-only guard, the PASS/FAIL report and the arguments of the
// storage-move emulator tests E1 and E6 (docs/EMULATOR-TESTS.md). These run without a device.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseDevices, emulatorOnlyProblem, makeReport, parseArgs, findAdb } = require('../scripts/emulator/lib.js');

const ok = { devices: [{ serial: 'emulator-5554', state: 'device' }], avd: 'plannr-test', qemu: '1' };

test('emulator lib: parseDevices reads `adb devices`, CRLF and the header line included', () => {
  const out = 'List of devices attached\r\nemulator-5554\tdevice\r\nR58M1234ABC\tunauthorized\r\n\r\n';
  assert.deepEqual(parseDevices(out), [
    { serial: 'emulator-5554', state: 'device' },
    { serial: 'R58M1234ABC', state: 'unauthorized' },
  ]);
  assert.deepEqual(parseDevices('List of devices attached\n\n'), []);
});

test('emulator lib: the guard accepts exactly one plannr-test emulator', () => {
  assert.equal(emulatorOnlyProblem(ok), null);
  assert.equal(emulatorOnlyProblem({ ...ok, qemu: '1\r' }), null);
});

test('emulator lib: the guard refuses no device, two devices, a phone, an offline emulator', () => {
  assert.match(emulatorOnlyProblem({ ...ok, devices: [] }), /no device/);
  assert.match(emulatorOnlyProblem({ ...ok, devices: [ok.devices[0], { serial: 'R58M1234ABC', state: 'device' }] }), /exactly one/);
  assert.match(emulatorOnlyProblem({ ...ok, devices: [{ serial: 'R58M1234ABC', state: 'device' }] }), /not an emulator/);
  assert.match(emulatorOnlyProblem({ ...ok, devices: [{ serial: '192.168.1.20:5555', state: 'device' }] }), /not an emulator/);
  assert.match(emulatorOnlyProblem({ ...ok, devices: [{ serial: 'emulator-5554', state: 'offline' }] }), /offline/);
});

test('emulator lib: the guard refuses another AVD and a device that does not say it is an emulator', () => {
  assert.match(emulatorOnlyProblem({ ...ok, avd: 'Pixel_9' }), /"Pixel_9", not plannr-test/);
  assert.match(emulatorOnlyProblem({ ...ok, avd: '' }), /not plannr-test/);
  assert.match(emulatorOnlyProblem({ ...ok, qemu: '' }), /ro\.kernel\.qemu/);
  assert.match(emulatorOnlyProblem({ ...ok, qemu: '0' }), /ro\.kernel\.qemu/);
});

test('emulator lib: the report prints PASS/FAIL per check and a total', () => {
  const lines = [];
  const r = makeReport({ log: (l) => lines.push(l) });
  r.check('first', true);
  r.check('second', false, 'why');
  r.check('third (new)', true, '', { added: true });
  assert.deepEqual(lines, ['  PASS first', '  FAIL second — why', '  PASS third (new)']);
  const s = r.summary();
  assert.equal(s.passed, 2);
  assert.equal(s.failed, 1);
  assert.equal(s.total, 3);
  assert.equal(s.added, 1);
  assert.equal(s.text, 'TOTAL: 2 of 3 checks passed, 1 FAILED (2 from November 2026, 1 added 2026-12-19)');
  const all = makeReport({ log: () => {} });
  all.check('a', 1);
  assert.equal(all.summary().text, 'TOTAL: 1 of 1 checks passed (1 from November 2026, 0 added 2026-12-19)');
  assert.deepEqual(all.results, [{ name: 'a', ok: true, detail: '', added: false }]);
});

test('emulator lib: parseArgs needs --old and --new APKs that exist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-emu-args-'));
  try {
    const a = path.join(dir, 'old.apk');
    const b = path.join(dir, 'new.apk');
    fs.writeFileSync(a, 'x');
    fs.writeFileSync(b, 'y');
    const got = parseArgs(['--old', a, '--new', b, '--label', 'run1', '--entries', '300'], { entries: 1000 });
    assert.equal(got.old, a);
    assert.equal(got.new, b);
    assert.equal(got.label, 'run1');
    assert.equal(got.entries, 300);
    assert.equal(parseArgs(['--old', a, '--new', b], { entries: 1000 }).entries, 1000);
    assert.match(parseArgs(['--old', a, '--new', b], {}).label, /^\d{8}-\d{6}$/);
    assert.throws(() => parseArgs(['--old', a], {}), /--new/);
    assert.throws(() => parseArgs(['--new', b], {}), /--old/);
    assert.throws(() => parseArgs(['--old', path.join(dir, 'missing.apk'), '--new', b], {}), /not found/);
    assert.throws(() => parseArgs(['--old', a, '--new', b, '--entries', 'many'], { entries: 1000 }), /--entries/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('emulator lib: findAdb prefers ADB, then the SDK folders', () => {
  assert.equal(findAdb({ ADB: 'C:/x/adb.exe' }, () => true), 'C:/x/adb.exe');
  const sdk = findAdb({ ANDROID_HOME: 'D:/sdk' }, (p) => p.replace(/\\/g, '/').startsWith('D:/sdk'));
  assert.equal(sdk.replace(/\\/g, '/'), 'D:/sdk/platform-tools/' + (process.platform === 'win32' ? 'adb.exe' : 'adb'));
  assert.equal(findAdb({}, () => false), 'adb');
});
