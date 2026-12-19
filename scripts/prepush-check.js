#!/usr/bin/env node
// Pre-push check: looks at what a push would add (`git diff <base>...HEAD`) and refuses it when it
// adds a protected file (the live database, a keystore, a .env file), a password value, a private
// key, an access token, a personal email address, or a change to the app's identity or signing
// (appId, androidScheme, hostname, signing settings).
//
// Usage: node scripts/prepush-check.js [base-ref]     (default: origin/main)
// Exit 0 = nothing found; exit 1 = refused, with one line per problem.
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

function main(argv) {
  const base = argv[2] || 'origin/main';
  const diff = execFileSync('git', ['diff', '--no-color', '--no-ext-diff', `${base}...HEAD`], {
    encoding: 'utf8', maxBuffer: 512 * 1024 * 1024,
  });
  const problems = checkDiff(diff);
  for (const p of problems) console.error(`PRE-PUSH CHECK FAIL: ${p}`);
  if (!problems.length) console.log(`PRE-PUSH CHECK PASS (${parseDiff(diff).length} files against ${base})`);
  return problems.length ? 1 : 0;
}

module.exports = { checkDiff, parseDiff, isAllowedEmail };

if (require.main === module) process.exit(main(process.argv));
