#!/usr/bin/env node
// npm run release:android — build an Android release APK that can be installed OVER the old app.
// Phase 2, Step 7. The full checklist (back up the phone first, install, check the data) is in
// docs/RELEASE.md; this script does the build part, in this order:
//   1. runs every test: `npm test` and every `npm run test:*` UI suite except test:slow — stops at
//      the first failure, before anything is changed;
//   2. bumps versionCode (+1) and versionName in android/app/build.gradle (Android only installs an
//      update with a higher versionCode);
//   3. runs `npm run android:sync` (copies public/ into the Android project);
//   4. builds the release APK with Gradle (signed with the release key if keystore.properties is
//      present; the key never leaves the machine and is never printed).
// If the sync or the build fails, build.gradle is put back as it was.
//
// Usage:  npm run release:android                          versionCode +1; versionName 1.0 -> 1.0.0
//                                                          (the first public release), then
//                                                          1.0.0 -> 1.0.1, 1.0.1 -> 1.0.2, ...
//         npm run release:android -- --version-name 1.1.0  choose the versionName
//         npm run release:android -- --keep-version-name   versionCode +1; keep the versionName that
//                                                          build.gradle already has (the first public
//                                                          release: 1.0.0)
//         npm run release:android -- --dry-run             show what would happen; change nothing
// Without keystore.properties it stops before doing anything: an unsigned APK cannot be installed
// over the app on the phone (add --allow-unsigned to build one anyway, e.g. to test the build).
// The key itself lives outside the project (SETUP.md section 2); keystore.properties' storeFile line
// points to it with a path relative to the project root, so the key folder must be on the same drive
// as the project. If no key file is there, it also stops before doing anything. From
// keystore.properties it reads only that storeFile line (and checks the file is not saved with a
// UTF-8 byte-order mark or as UTF-16, which Gradle cannot read, and that it has no password lines).
// Passwords: keystore.properties holds only storeFile and keyAlias. The store and key passwords come
// from PLANNR_STORE_PASSWORD and PLANNR_KEY_PASSWORD; if either is not set and a terminal is attached,
// the script asks for it without echo. They reach Gradle only through its process environment: never
// in argv, never written to disk, never printed. A keystore.properties that still has password lines
// stops the release before anything runs (the owner removes the lines; see docs/RELEASE.md).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = __dirname;
const GRADLE_FILE = path.join(ROOT, 'android', 'app', 'build.gradle');
const APK = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'Plannr.apk');

// Every test command, in the order the full suite runs them.
function testCommands(pkg) {
  const ui = Object.keys(pkg.scripts).filter((k) => k.startsWith('test:') && k !== 'test:slow');
  return [['npm', ['test']], ...ui.map((k) => ['npm', ['run', '-s', k]])];
}

// Version names are MAJOR.MINOR.PATCH (docs/release-plan.md section 2). The first public release is
// 1.0.0 (owner decision, 2026-11-22), so a two-part name gets its patch number: "1.0" -> "1.0.0".
// A three-part name bumps the patch number: "1.0.0" -> "1.0.1", "1.2.9" -> "1.2.10".
// Anything else must be given with --version-name.
function nextVersionName(name) {
  if (/^\d+\.\d+$/.test(name)) return `${name}.0`;
  const m = /^(\d+\.\d+\.)(\d+)$/.exec(name);
  if (!m) throw new Error(`cannot bump versionName "${name}" automatically; pass --version-name`);
  return m[1] + (Number(m[2]) + 1);
}

// Returns { text, from: {code, name}, to: {code, name} } with exactly one versionCode and one
// versionName line rewritten. Throws if either is missing or appears more than once.
// keepVersionName (--keep-version-name) raises only versionCode: for a release whose versionName is
// already set in build.gradle, such as the first public 1.0.0 (the owner's decision of 2026-12-15).
function bumpVersions(gradleText, { versionName, keepVersionName = false } = {}) {
  if (keepVersionName && versionName) throw new Error('give either --keep-version-name or --version-name, not both');
  // [ \t] rather than \s, so a match never spans lines and a CRLF line keeps its \r.
  const codeRe = /^([ \t]*versionCode[ \t]+)(\d+)([ \t]*\r?)$/m;
  const nameRe = /^([ \t]*versionName[ \t]+)"([^"]+)"([ \t]*\r?)$/m;
  for (const [re, label] of [[codeRe, 'versionCode'], [nameRe, 'versionName']]) {
    const all = gradleText.match(new RegExp(re.source, 'gm')) || [];
    if (all.length !== 1) throw new Error(`expected exactly one ${label} line in build.gradle, found ${all.length}`);
  }
  const code = Number(codeRe.exec(gradleText)[2]);
  const name = nameRe.exec(gradleText)[2];
  const to = { code: code + 1, name: keepVersionName ? name : versionName || nextVersionName(name) };
  if (!keepVersionName && to.name === name) throw new Error(`versionName is already "${name}"`);
  const text = gradleText.replace(codeRe, `$1${to.code}$3`).replace(nameRe, `$1"${to.name}"$3`);
  return { text, from: { code, name }, to };
}

// The storeFile value from the text of keystore.properties, or null if there is none. An old copy of
// that file may still hold passwords, so this reads ONLY the storeFile key: no other line or value is
// returned, kept or printed. It follows Java's Properties rules that this file can use (Gradle reads it with
// Properties.load): comment lines start with # or !, the key ends at "=", ":" or a space, a
// backslash escapes the next character, and the last storeFile line wins. Not handled: a value
// split over several lines with a trailing backslash.
function readStoreFile(propertiesText) {
  let value = null;
  for (const raw of String(propertiesText).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^[ \t\f]+/, '');
    if (line.startsWith('#') || line.startsWith('!')) continue;
    const m = /^storeFile(?:[ \t\f]*[=:]|[ \t\f])[ \t\f]*(.*)$/.exec(line);
    if (!m) continue;
    const unescaped = m[1].replace(/\\u([0-9a-fA-F]{4})|\\(.)/g, (_, hex, c) =>
      hex ? String.fromCharCode(parseInt(hex, 16)) : ({ t: '\t', n: '\n', r: '\r', f: '\f' }[c] ?? c));
    value = unescaped.trim() || null;
  }
  return value;
}

// The release passwords never live in a file: build.gradle reads them from these two environment
// variables, which this script sets for the Gradle run only.
const PASSWORD_ENV = { store: 'PLANNR_STORE_PASSWORD', key: 'PLANNR_KEY_PASSWORD' };
const PASSWORD_KEYS = ['storePassword', 'keyPassword'];

// The NAMES of the password lines keystore.properties still has (storePassword, keyPassword), in file
// order, so the script can tell the owner to remove them. Never a value: only the key name of each
// line is looked at. Same Properties rules as readStoreFile (comments start with # or !, the key ends
// at "=", ":" or a space).
function passwordLinesIn(propertiesText) {
  const found = [];
  for (const raw of String(propertiesText).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^[ \t\f]+/, '');
    if (line.startsWith('#') || line.startsWith('!')) continue;
    const m = /^([A-Za-z]+)(?:[ \t\f]*[=:]|[ \t\f]|$)/.exec(line);
    if (m && PASSWORD_KEYS.includes(m[1]) && !found.includes(m[1])) found.push(m[1]);
  }
  return found;
}

// passwordLinesIn for the project's keystore.properties ([] if there is none).
function passwordLines(root) {
  const propsFile = path.join(root, 'keystore.properties');
  if (!fs.existsSync(propsFile)) return [];
  return passwordLinesIn(fs.readFileSync(propsFile).toString('latin1'));
}

// Where the passwords will come from: { source: 'environment' | 'prompt' | null, missing, problem? }.
// Both variables set (and not empty): the environment. Otherwise, in a terminal: a hidden prompt for
// the missing ones. With no terminal (e.g. CI or a piped run): stop, naming the variables.
function passwordPlan({ env, interactive }) {
  const missing = Object.values(PASSWORD_ENV).filter((name) => !env[name]);
  if (!missing.length) return { source: 'environment', missing };
  if (interactive) return { source: 'prompt', missing };
  const which = missing.join(' and ');
  return {
    source: null,
    missing,
    problem: `${which} ${missing.length > 1 ? 'are' : 'is'} not set, and there is no terminal to ask in. Set ${missing.length > 1 ? 'them' : 'it'} in this shell for this run only, or run npm run release:android in a terminal so it can ask (without echo). The passwords are never read from a file. See SETUP.md section 2.`,
  };
}

// The Gradle release build: the command, its arguments and its environment. The passwords go into
// the child's environment only, never into the arguments (other programs on the PC can read a
// process's command line). passwords is null for an unsigned build (--allow-unsigned).
function gradleInvocation(platform, passwords, baseEnv) {
  const env = { ...baseEnv };
  if (passwords) {
    env[PASSWORD_ENV.store] = passwords.store;
    env[PASSWORD_ENV.key] = passwords.key;
  }
  return { cmd: platform === 'win32' ? 'gradlew.bat' : './gradlew', args: ['assembleRelease'], env };
}

// Asks for one value in the terminal without echoing it. Ctrl+C cancels (nothing has changed yet).
function readHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const finish = () => { stdin.removeListener('data', onData); stdin.setRawMode(false); stdin.pause(); stdout.write('\n'); };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { finish(); resolve(value); return; }
        if (ch === '\u0003') { finish(); reject(new Error('cancelled at the password prompt. Nothing was changed.')); return; }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    }
    stdin.on('data', onData);
  });
}

// Why a release must not go ahead, or null. The facts are passed in, so this can be tested without
// the real files:
//   signed        keystore.properties exists in the project root;
//   storeFile     its storeFile value (readStoreFile), or null;
//   keyPath       storeFile resolved against the project root;
//   keyFound      a file exists at keyPath;
//   bom           keystore.properties starts with a UTF-8 byte-order mark;
//   utf16         keystore.properties is saved as UTF-16 (it starts with FF FE or FE FF);
//   allowUnsigned --allow-unsigned was given.
// An unsigned release APK cannot update the installed app, and a keystore.properties that points to
// a missing key makes the Gradle build fail after the version bump.
//   passwordLines the names of the password lines keystore.properties still has (passwordLines).
function signingProblem({ signed, allowUnsigned, storeFile, keyPath, keyFound, bom, utf16, passwordLines: pwLines }) {
  if (!signed) {
    if (allowUnsigned) return null;
    return 'keystore.properties not found in the project root, so the APK would be UNSIGNED and could not be installed over the app on the phone. See SETUP.md section 2. (--allow-unsigned builds one anyway.)';
  }
  // From here on keystore.properties exists, so Gradle WILL try to sign: --allow-unsigned cannot help.
  // Windows PowerShell 5.1's plain > and Out-File write UTF-16. Read as Latin-1 (as Gradle does), every
  // character comes with a NUL byte, so no entry is found, storeFile included.
  if (utf16) return 'keystore.properties is saved as UTF-16 (what Windows PowerShell 5.1\'s > and plain Out-File write), so Gradle cannot read it: it reads this file as Latin-1 and finds none of its entries. Save it as UTF-8 without a byte-order mark, or ASCII (in Notepad: Save as, Encoding "UTF-8"). See SETUP.md section 2.';
  // Gradle reads the file as Latin-1, so a byte-order mark becomes part of the first entry's name and
  // that entry is lost (a storeFile line at the top then looks missing). The BOM is not stripped
  // here: Gradle would still fail, so the owner has to save the file without it.
  if (bom) return 'keystore.properties starts with a UTF-8 byte-order mark (BOM), so Gradle cannot read its first entry: it reads this file as Latin-1 and takes the BOM as part of that entry\'s name. Save it without one (in Notepad: Save as, Encoding "UTF-8", not "UTF-8 with BOM"). See SETUP.md section 2.';
  // A stop, not a warning: the build no longer reads these lines, so they only keep the passwords in a
  // plain file next to the project (the risk this change removes), and a warning would scroll away
  // under the test output. Removing two lines takes a minute; the release runs rarely.
  if (pwLines && pwLines.length) return `keystore.properties still has password lines (${pwLines.join(', ')}). The build no longer reads passwords from any file: it takes them from ${PASSWORD_ENV.store} and ${PASSWORD_ENV.key}, or asks for them without echo. Remove those lines from keystore.properties (keep storeFile and keyAlias; the passwords belong in your password manager), then run this again. See SETUP.md section 2.`;
  if (!storeFile) return 'keystore.properties has no storeFile line, so Gradle cannot find the release key. See SETUP.md section 2.';
  // A drive letter with no slash after it ("C:Keys\...") is not absolute, but it is not relative to
  // the project root either, so it is refused too.
  if (path.win32.isAbsolute(storeFile) || path.posix.isAbsolute(storeFile) || /^[A-Za-z]:/.test(storeFile)) {
    return 'The storeFile line in keystore.properties must be a path relative to the project root, with no drive letter (android/app/build.gradle joins it to the project root, so an absolute path never reaches the key). A relative path cannot change drive, so the key folder must be on the same drive as the project: on a PC with only C:, keep the key in C:\\Keys\\plannr\\ and the project under C:\\. See SETUP.md section 2.';
  }
  if (!keyFound) return `The release key is missing: keystore.properties points to ${keyPath} (its storeFile line, relative to the project root), but there is no file there. Put the key back there or correct the storeFile line. See SETUP.md section 2.`;
  return null;
}

// Where keystore.properties says the key is, and whether it is there. Reads only the storeFile line
// (and whether the file starts with a byte-order mark: UTF-8's, or UTF-16's).
// root is the project root: storeFile is resolved against it, never against the current folder,
// because android/app/build.gradle does the same (new File(projectRootDir, storeFile)).
function signingFacts(root) {
  const propsFile = path.join(root, 'keystore.properties');
  const signed = fs.existsSync(propsFile);
  const bytes = signed ? fs.readFileSync(propsFile) : Buffer.alloc(0);
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf; // the UTF-8 byte-order mark
  // The UTF-16 byte-order marks: FF FE (little-endian, what Windows PowerShell 5.1 writes) or FE FF.
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  // latin1: the encoding Java's Properties.load uses for this file.
  const storeFile = signed ? readStoreFile(bytes.toString('latin1')) : null;
  const keyPath = storeFile ? path.resolve(root, storeFile) : null;
  const keyFound = keyPath ? Boolean(fs.statSync(keyPath, { throwIfNoEntry: false })?.isFile()) : false;
  return { signed, storeFile, keyPath, keyFound, bom, utf16 };
}

// The "Signing:" line printed before anything runs. problem is signingProblem's answer. The line
// names the key only when the release can go ahead; otherwise the reason is printed right after it.
function signingLine({ signed, keyPath }, problem) {
  if (!signed) return 'Signing: keystore.properties NOT found.';
  if (problem) return 'Signing: NOT ready. keystore.properties is there, but the release key cannot be used (reason below).';
  return `Signing: release key at ${keyPath} (keystore.properties found).`;
}

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  return r.status === 0;
}

async function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const i = argv.indexOf('--version-name');
  const versionName = i >= 0 ? argv[i + 1] : undefined;
  if (i >= 0 && !versionName) throw new Error('--version-name needs a value, e.g. --version-name 1.1.0');

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const original = fs.readFileSync(GRADLE_FILE, 'utf8');
  const bump = bumpVersions(original, { versionName, keepVersionName: argv.includes('--keep-version-name') });
  const facts = signingFacts(ROOT);
  const { signed } = facts;
  const tests = testCommands(pkg);

  console.log(`Plannr Android release: versionCode ${bump.from.code} -> ${bump.to.code}, versionName ${bump.from.name} -> ${bump.to.name}`);
  const problem = signingProblem({ ...facts, passwordLines: signed ? passwordLines(ROOT) : [], allowUnsigned: argv.includes('--allow-unsigned') });
  console.log(signingLine(facts, problem));
  // Only a signed build needs the passwords. A dry run never asks; it says where they would come from.
  const plan = signed && !problem ? passwordPlan({ env: process.env, interactive: Boolean(process.stdin.isTTY) }) : null;
  if (plan) {
    const names = `${PASSWORD_ENV.store}, ${PASSWORD_ENV.key}`;
    if (plan.source === 'environment') console.log(`Passwords: from the environment (${names}).`);
    else console.log(`Passwords: ${plan.missing.join(' and ')} not set; the real run asks for ${plan.missing.length > 1 ? 'them' : 'it'} without echo in a terminal, and stops if there is no terminal.`);
  }
  // A dry run exits 0 either way: it only reports. The real-project dry run in
  // test/release-script.test.js runs in every checkout, with or without keystore.properties and a key.
  if (dryRun) {
    if (problem) {
      // The real run stops here, so no step after this point is listed.
      console.log(`Would stop: ${problem}`);
      console.log('\nDry run: the release would stop here, before the tests. Nothing after this would run: no tests, no version bump, no sync, no build.');
    } else {
      console.log('\nDry run — would run, in order:');
      for (const [c, a] of tests) console.log(`  ${c} ${a.join(' ')}`);
      console.log('  (write the new versions to android/app/build.gradle)');
      console.log('  npm run android:sync');
      console.log(`  android/${process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'} assembleRelease`);
    }
    console.log('Nothing was changed.');
    return 0;
  }
  if (problem) { console.error(`\n${problem}\nNothing was changed.`); return 1; }
  if (plan && plan.problem) { console.error(`\n${plan.problem}\nNothing was changed.`); return 1; }
  // Asked for before the tests, so the rest of the run needs nobody at the keyboard. Kept in memory
  // only, and handed to Gradle through its environment.
  let passwords = null;
  if (plan) {
    const value = async (name) => process.env[name] || readHidden(`${name === PASSWORD_ENV.store ? 'Key store' : 'Key'} password (not shown): `);
    passwords = { store: await value(PASSWORD_ENV.store), key: await value(PASSWORD_ENV.key) };
    if (!passwords.store || !passwords.key) { console.error('\nAn empty password was given. Nothing was changed.'); return 1; }
  }

  console.log('\n== 1/4 Tests ==');
  for (const [c, a] of tests) {
    if (!run(c, a)) { console.error(`\nTests failed (${c} ${a.join(' ')}). Nothing was changed; no release built.`); return 1; }
  }

  console.log('\n== 2/4 Version bump ==');
  fs.writeFileSync(GRADLE_FILE, bump.text);
  console.log(`android/app/build.gradle: versionCode ${bump.to.code}, versionName "${bump.to.name}"`);
  const restore = (why) => { fs.writeFileSync(GRADLE_FILE, original); console.error(`\n${why} build.gradle was put back to versionCode ${bump.from.code}.`); return 1; };

  console.log('\n== 3/4 android:sync ==');
  if (!run('npm', ['run', 'android:sync'])) return restore('android:sync failed.');

  console.log('\n== 4/4 Release build ==');
  const gradle = gradleInvocation(process.platform, passwords, process.env);
  if (!run(gradle.cmd, gradle.args, { cwd: path.join(ROOT, 'android'), env: gradle.env })) return restore('The Gradle release build failed.');

  console.log(`\nDone: ${path.relative(ROOT, APK)} (versionCode ${bump.to.code}, versionName ${bump.to.name}${signed ? ', signed' : ', UNSIGNED'}).`);
  console.log('Next: commit the version bump, then follow docs/RELEASE.md (export a backup on the phone BEFORE installing).');
  return 0;
}

module.exports = { bumpVersions, nextVersionName, testCommands, signingProblem, readStoreFile, signingFacts,
  passwordLinesIn, passwordLines, passwordPlan, gradleInvocation };
if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code),
    (e) => { console.error(`release:android: ${e.message}`); process.exit(1); });
}
