// The pre-push check (scripts/prepush-check.js): what it refuses in a diff, and what it lets through.
// Secret-looking strings are built from pieces here, so this file itself passes the check.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkDiff, parseDiff } = require('../scripts/prepush-check.js');

const AT = '@';
// A one-file diff that adds `added` lines (and removes `removed` lines) in `file`.
function diff(file, added, removed = []) {
  return [
    `diff --git a/${file} b/${file}`,
    'index 1111111..2222222 100644',
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${removed.length} +1,${added.length} @@`,
    ...removed.map((l) => `-${l}`),
    ...added.map((l) => `+${l}`),
  ].join('\n');
}
const emailProblem = (address) => checkDiff(diff('docs/a.md', [`mail ${address} here`])).find((p) => p.startsWith('email'));

test('prepush-check: a clean diff passes', () => {
  assert.deepEqual(checkDiff(diff('core/a.js', ['const x = 1;'], ['const x = 0;'])), []);
});

test('prepush-check: parseDiff reads files and hunk lines, never the +++/--- headers', () => {
  const files = parseDiff(diff('a.js', ['new'], ['old']) + '\n' + diff('b.js', ['two']));
  assert.deepEqual(files, [
    { file: 'a.js', added: ['new'], removed: ['old'] },
    { file: 'b.js', added: ['two'], removed: [] },
  ]);
});

test('prepush-check: a real-looking email address is flagged', () => {
  assert.match(emailProblem(`someone${AT}gmail.com`), /someone@gmail\.com/);
  assert.match(emailProblem(`first.last${AT}company.co.uk`), /first\.last@company\.co\.uk/);
});

test('prepush-check: example.com, example.org, example.net and the co-author address pass', () => {
  for (const a of [`a${AT}example.com`, `b${AT}Example.ORG`, `c${AT}example.net`, `noreply${AT}anthropic.com`]) {
    assert.equal(emailProblem(a), undefined, a);
  }
});

test('prepush-check: a domain that only starts with example.com is still flagged', () => {
  assert.match(emailProblem(`x${AT}example.com.evil.io`), /x@example\.com\.evil\.io/);
});

test('prepush-check: reserved example domains pass (RFC 2606 / 6761: *.example, example.com/.net/.org and their subdomains)', () => {
  for (const a of [`plannr${AT}evil.example`, `x${AT}test.example`, `a${AT}sub.example.com`, `b${AT}deep.sub.example.net`,
    `c${AT}mail.Example.Org`]) {
    assert.equal(emailProblem(a), undefined, a);
  }
});

test('prepush-check: other domains stay flagged, even ones that only look like the reserved ones', () => {
  for (const a of [`someone${AT}gmail.com`, `x${AT}example.com.evil.io`, `y${AT}evil-example.com`, `z${AT}notexample.org`,
    `w${AT}example.evil`, `v${AT}example.co`]) {
    assert.match(emailProblem(a) || '', new RegExp(a.replace(/[.]/g, '\\.')), a);
  }
});

test('prepush-check: an email address on a removed line is not flagged', () => {
  assert.deepEqual(checkDiff(diff('docs/a.md', ['nothing'], [`someone${AT}gmail.com`])), []);
});

test('prepush-check: password values, private keys and tokens are flagged', () => {
  assert.deepEqual(checkDiff(diff('a.properties', ['store' + 'Password=abc123'])), ['password value added']);
  assert.deepEqual(checkDiff(diff('k.txt', ['-----BEGIN RSA ' + 'PRIVATE KEY-----'])), ['private key added']);
  assert.deepEqual(checkDiff(diff('t.txt', ['token ghp_' + 'a'.repeat(30)])), ['access token added']);
});

test('prepush-check: protected files are flagged', () => {
  for (const f of ['data/plannr.db', 'android/release.jks', '.env', 'android/keystore.properties', 'b.plbk']) {
    assert.deepEqual(checkDiff(diff(f, ['x'])), [`protected or secret file: ${f}`], f);
  }
});

test('prepush-check: an appId/scheme/signing change in the app config is flagged, elsewhere it is not', () => {
  assert.deepEqual(checkDiff(diff('capacitor.config.json', ['  "appId": "com.other.app",'], ['  "appId": "com.plannr.app",'])),
    ['appId/scheme/hostname/signing changed in capacitor.config.json']);
  assert.deepEqual(checkDiff(diff('docs/a.md', ['the appId is com.plannr.app'])), []);
});

test('prepush-check: the command line checks <base>...HEAD in a git repository', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plannr-prepush-'));
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', `user.email=t${AT}example.com`,
      '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    fs.writeFileSync(path.join(dir, 'a.md'), 'start\n');
    git('add', '.'); git('commit', '-qm', 'base'); git('tag', 'base');
    const run = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'prepush-check.js'), 'base'],
      { cwd: dir, encoding: 'utf8' });

    fs.writeFileSync(path.join(dir, 'a.md'), 'start\nclean line\n');
    git('commit', '-qam', 'clean');
    let r = run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /PRE-PUSH CHECK PASS/);

    fs.writeFileSync(path.join(dir, 'a.md'), `start\nclean line\nsomeone${AT}gmail.com\n`);
    git('commit', '-qam', 'email');
    r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /PRE-PUSH CHECK FAIL: email addresses added: someone@gmail\.com/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('prepush-check: an email address inside the root or desktop/ package-lock.json passes (public registry text)', () => {
  const notice = `"deprecated": "Old versions are not supported ... contacting i${AT}izs.me",`;
  for (const f of ['package-lock.json', 'desktop/package-lock.json']) {
    assert.deepEqual(checkDiff(diff(f, [notice])), [], f);
  }
});

test('prepush-check: every other rule still scans the lockfiles', () => {
  for (const f of ['package-lock.json', 'desktop/package-lock.json']) {
    assert.deepEqual(checkDiff(diff(f, ['"x": "-----BEGIN ' + 'PRIVATE KEY-----"'])), ['private key added'], f);
    assert.deepEqual(checkDiff(diff(f, [`"x": "ghp_${'b'.repeat(30)}"`])), ['access token added'], f);
    assert.deepEqual(checkDiff(diff(f, ['"x": "key' + 'Password: hunter2"'])), ['password value added'], f);
  }
});

test('prepush-check: an email address in any other file is still flagged, other lockfiles included', () => {
  for (const f of ['package.json', 'docs/a.md', 'android/package-lock.json', 'x/desktop/package-lock.json', 'package-lock.json.bak']) {
    assert.match(emailProblem2(f, `someone${AT}gmail.com`) || '', /someone@gmail\.com/, f);
  }
});
function emailProblem2(file, address) {
  return checkDiff(diff(file, [`mail ${address} here`])).find((p) => p.startsWith('email'));
}
