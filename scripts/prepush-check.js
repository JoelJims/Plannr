#!/usr/bin/env node
// Pre-push check: looks at what a push would add (`git diff <base>...HEAD`) and refuses it when it
// adds a protected file (the live database, a keystore, a .env file), a password value, a private
// key, an access token, a personal email address, a change to the app's identity or signing
// (appId, androidScheme, hostname, signing settings), or a dependency change this run has not
// approved (below).
//
// Usage: node scripts/prepush-check.js [base-ref] [--approve name@version,name@version]
//        (base-ref default: origin/main; the list can also come from PREPUSH_APPROVED_BUMPS)
// Exit 0 = nothing found; exit 1 = refused, with one line per problem.
//
// Approved-bumps mode (the owner's decision of 2026-12-19): any change to what the app depends on,
// in package.json or package-lock.json (at the top or in desktop/), is refused unless this run lists
// it by exact name@version; name@none approves a removal. A package.json range passes when it names
// the approved version (^8.7.1 for @capacitor/core@8.7.1). A version other than the approved one, a
// package that is not in the list and a new package are refused. The list holds for one run only.
'use strict';
const { execFileSync } = require('node:child_process');

const PROTECTED_FILE = /(^|\/)data\/plannr\.db|\.(jks|keystore|p12|pem|plbk)$|(^|\/)\.env|keystore\.properties$/i;
const PASSWORD = /(storePassword|keyPassword)\s*(=|:)\s*["']?[A-Za-z0-9]/;
const PRIVATE_KEY = /BEGIN [A-Z ]*PRIVATE KEY/;
const TOKEN = /(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CONFIG_FILES = new Set(['android/app/build.gradle', 'capacitor.config.json', 'android/app/src/main/AndroidManifest.xml']);
const EMAIL_SKIPPED_FILES = new Set(['package-lock.json', 'desktop/package-lock.json']);
const CONFIG_KEYS =/applicationId|appId|androidScheme|hostname|signingConfig|storeFile|keyAlias/i;
const DEP_FILES = new Set(['package.json', 'package-lock.json', 'desktop/package.json', 'desktop/package-lock.json']);
const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const EXACT = /^(\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?|none)$/;

// Addresses that are never personal: the commit co-author line, and the reserved example domains
// (RFC 2606 / RFC 6761) only: anything under the .example top-level domain, and example.com,
// example.net and example.org with their subdomains. Nothing else, and never a domain that only
// starts or ends with those letters (example.com.evil.io, evil-example.com).
const ALLOWED_ADDRESSES = new Set(['noreply@anthropic.com']);
const ALLOWED_DOMAIN = /(^|\.)example$|(^|\.)example\.(com|net|org)$/;

function isAllowedEmail(address) {
  const a = address.toLowerCase();
  if (ALLOWED_ADDRESSES.has(a)) return true;
  return ALLOWED_DOMAIN.test(a.slice(a.lastIndexOf('@') + 1));
}

// A unified diff → one entry per file: its path and its added and removed lines (hunk content only,
// never the "+++"/"---" header lines).
function parseDiff(text) {
  const files = [];
  let cur = null, inHunk = false;
  for (const line of text.split(/\r?\n/)) {
    const head = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (head) { cur = { file: head[2], added: [], removed: [] }; files.push(cur); inHunk = false; continue; }
    if (!cur) continue;
    if (line.startsWith('@@')) { inHunk = true; continue; }
    if (!inHunk) continue;
    if (line.startsWith('+')) cur.added.push(line.slice(1));
    else if (line.startsWith('-')) cur.removed.push(line.slice(1));
  }
  return files;
}

function checkDiff(text) {
  const problems = [];
  const files = parseDiff(text);
  for (const f of files) {
    if (PROTECTED_FILE.test(f.file)) problems.push(`protected or secret file: ${f.file}`);
    if (CONFIG_FILES.has(f.file) && [...f.added, ...f.removed].some((l) => CONFIG_KEYS.test(l))) {
      problems.push(`appId/scheme/hostname/signing changed in ${f.file}`);
    }
  }
  const added = files.flatMap((f) => f.added);
  if (added.some((l) => PASSWORD.test(l))) problems.push('password value added');
  if (added.some((l) => PRIVATE_KEY.test(l))) problems.push('private key added');
  if (added.some((l) => TOKEN.test(l))) problems.push('access token added');
  // The email rule only (every other rule above still scans them) skips the two npm lockfiles: their
  // added text is public registry metadata, e.g. a deprecation notice naming a maintainer's address.
  const emailLines = files.filter((f) => !EMAIL_SKIPPED_FILES.has(f.file)).flatMap((f) => f.added);
  const emails = [...new Set(emailLines.flatMap((l) => l.match(EMAIL) || []))].filter((e) => !isAllowedEmail(e)).sort();
  if (emails.length) problems.push(`email addresses added: ${emails.join(' ')}`);
  return problems;
}

// ---- Dependencies --------------------------------------------------------------------------------

// One dependency file's entries: key -> { name, version, section }. A lockfile's packages by path
// (node_modules/a/node_modules/b; the root entry left out, package.json says the same); a
// package.json's dependency sections by section and name. null if the text is not JSON.
function depEntries(file, text) {
  const m = new Map();
  if (text == null) return m;
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (file.endsWith('package-lock.json')) {
    for (const [k, v] of Object.entries((j && j.packages) || {})) {
      if (!k) continue;
      const i = k.lastIndexOf('node_modules/');
      m.set(k, { name: i < 0 ? k : k.slice(i + 'node_modules/'.length), version: String(v && v.version) });
    }
  } else {
    for (const section of DEP_SECTIONS) {
      for (const [name, range] of Object.entries((j && j[section]) || {})) m.set(`${section}:${name}`, { name, version: String(range), section });
    }
  }
  return m;
}

// files: [{ file, before, after }] (the text at the merge base and at HEAD; null when absent).
// approved: the exact name@version list of this run. Returns one line per refused change.
function checkDependencies(files, approved) {
  const ok = new Set(approved);
  const problems = [];
  for (const { file, before, after } of files) {
    if (!DEP_FILES.has(file)) continue;
    const a = depEntries(file, before);
    const b = depEntries(file, after);
    if (!a || !b) { problems.push(`dependency file could not be read: ${file}`); continue; }
    const lockfile = file.endsWith('package-lock.json');
    const where = (k, e) => `${file} ${lockfile ? k : e.section}`;
    // A lockfile names the exact version; a package.json range must name it (^8.7.1, ~8.7.1, 8.7.1).
    const isApproved = (name, version) => (lockfile
      ? ok.has(`${name}@${version}`)
      : version.split(/[\s|^~<>=]+/).some((v) => v && v !== 'none' && ok.has(`${name}@${v}`)));
    for (const [k, e] of b) {
      const old = a.get(k);
      if (!old) {
        if (!isApproved(e.name, e.version)) problems.push(`new package not approved: ${e.name}@${e.version} (${where(k, e)})`);
      } else if (old.version !== e.version && !isApproved(e.name, e.version)) {
        problems.push(`dependency change not approved: ${e.name} ${old.version} -> ${e.version} (${where(k, e)})`);
      }
    }
    for (const [k, e] of a) {
      if (!b.has(k) && !ok.has(`${e.name}@none`)) problems.push(`package removed, not approved: ${e.name}@${e.version} (${where(k, e)})`);
    }
  }
  return problems;
}

// argv: [node, script, base?, --approve list?]; env.PREPUSH_APPROVED_BUMPS adds to the list.
// Throws on a list entry that is not an exact name@version (or name@none).
function parseArgs(argv, env = process.env) {
  let base = 'origin/main';
  const list = [];
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--approve') {
      const v = rest[++i];
      if (v === undefined || v.startsWith('--')) throw new Error('--approve needs a list: name@version,name@version');
      list.push(...v.split(/[\s,]+/));
    } else if (rest[i].startsWith('--approve=')) {
      list.push(...rest[i].slice('--approve='.length).split(/[\s,]+/));
    } else {
      base = rest[i];
    }
  }
  if (env && env.PREPUSH_APPROVED_BUMPS) list.push(...env.PREPUSH_APPROVED_BUMPS.split(/[\s,]+/));
  const approved = new Set();
  for (const x of list.filter(Boolean)) {
    const at = x.lastIndexOf('@');
    if (at <= 0) throw new Error(`approve as name@version, not "${x}"`);
    if (!EXACT.test(x.slice(at + 1))) throw new Error(`approve an exact version (or none), not a range: "${x}"`);
    approved.add(x);
  }
  return { base, approved };
}

function main(argv, env = process.env) {
  let args;
  try { args = parseArgs(argv, env); } catch (e) { console.error(`PRE-PUSH CHECK FAIL: ${e.message}`); return 1; }
  const { base, approved } = args;
  const git = (a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const diff = git(['diff', '--no-color', '--no-ext-diff', `${base}...HEAD`]);
  const problems = checkDiff(diff);
  const depFiles = parseDiff(diff).map((f) => f.file).filter((f) => DEP_FILES.has(f));
  if (depFiles.length) {
    const mergeBase = git(['merge-base', base, 'HEAD']).trim();
    const show = (rev, f) => { try { return git(['show', `${rev}:${f}`]); } catch { return null; } };
    problems.push(...checkDependencies(depFiles.map((f) => ({ file: f, before: show(mergeBase, f), after: show('HEAD', f) })), approved));
  }
  for (const p of problems) console.error(`PRE-PUSH CHECK FAIL: ${p}`);
  if (!problems.length) {
    const list = approved.size ? `; approved for this run: ${[...approved].join(' ')}` : '';
    console.log(`PRE-PUSH CHECK PASS (${parseDiff(diff).length} files against ${base})${list}`);
  }
  return problems.length ? 1 : 0;
}

module.exports = { checkDiff, parseDiff, isAllowedEmail, checkDependencies, parseArgs };

if (require.main === module) process.exit(main(process.argv));
