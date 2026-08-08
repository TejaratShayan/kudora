#!/usr/bin/env node
/**
 * Secret-leak guard for Kudora. Zero dependencies, safe to run in CI.
 *
 *   node scripts/check-secrets.mjs
 *
 * WHY THIS EXISTS
 * `.env` holds a REAL Active Directory credential for tejaratshayan.com. A single
 * mistake — a `git add -f`, a reordered .gitignore rule, a value pasted into a
 * fixture or a README while debugging — publishes a domain account. The .gitignore
 * is correct today; this script is what notices when it stops being.
 *
 * It checks four things:
 *
 *   1. `.env` is genuinely ignored by git, and `.env.example` genuinely is not.
 *   2. No value from `.env` appears verbatim in any file git would commit.
 *      This is the check that actually matters: it compares against the real
 *      secrets rather than guessing at patterns.
 *   3. No committable file contains private key material or other high-signal
 *      credential shapes.
 *   4. No committable file performs an LDAP bind over cleartext `ldap://` while
 *      carrying a bind password — the mistake that leaks the AD credential onto
 *      the wire rather than into the repo.
 *
 * Exit code 0 = clean, 1 = findings. Run it before every push, and in CI.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
let warnings = 0;
const fail = (msg, detail) => {
  console.error(`  ✗ ${msg}${detail ? `\n      ${detail}` : ''}`);
  failures++;
};
const warn = (msg, detail) => {
  console.warn(`  ! ${msg}${detail ? `\n      ${detail}` : ''}`);
  warnings++;
};
const ok = (msg) => console.log(`  ✓ ${msg}`);

const git = (args) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return e.status === 1 ? (e.stdout ?? '') : null;
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// 1. .gitignore precedence
//
// The rules interact: `.env` then `.env.*` then `!.env.example`. Negation only
// works because it comes last, and only because no parent directory is excluded.
// Assert the OUTCOME with git itself rather than re-reading the patterns.
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n1. .gitignore precedence');

const isIgnored = (path) => {
  if (!existsSync(resolve(ROOT, path))) return null;
  try {
    execFileSync('git', ['check-ignore', '-q', '--', path], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const envIgnored = isIgnored('.env');
if (envIgnored === null) warn('.env not present — skipping ignore check');
else if (envIgnored) ok('.env is ignored by git');
else fail('.env is NOT ignored by git', 'It holds a real Active Directory password. Do not commit.');

const exampleIgnored = isIgnored('.env.example');
if (exampleIgnored === true) {
  fail('.env.example IS ignored by git', 'The `!.env.example` negation is no longer winning over `.env.*`.');
} else if (exampleIgnored === false) {
  ok('.env.example is committable (negation still wins)');
}

// Any other dotenv-shaped file that would be committed is suspicious.
const tracked = (git(['ls-files']) ?? '').split('\n').filter(Boolean);
const untracked = (git(['ls-files', '--others', '--exclude-standard']) ?? '').split('\n').filter(Boolean);
const committable = [...new Set([...tracked, ...untracked])];

for (const f of committable) {
  const base = f.split('/').pop();
  if (/^\.env($|\.)/.test(base) && base !== '.env.example') {
    fail(`${f} would be committed`, 'Only .env.example may ever be committed.');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Literal values from .env appearing in committable files
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n2. .env values leaking into committable files');

/** Values that are templates, not secrets — matching them would be all noise. */
const PLACEHOLDER = /^(change-me|dev-only|your-|xxx|todo|none|null|true|false|\d+)/i;
const SECRETISH_KEY = /(PASSWORD|SECRET|TOKEN|_KEY$|APIKEY|CREDENTIAL|PRIVATE)/i;

/**
 * A value is only worth hunting for if it could not plausibly be ordinary text.
 * `POSTGRES_PASSWORD=kudora` is the project's own name: it appears in every
 * package.json and every migration, and reporting it drowns the real finding.
 * Require either reasonable length or more than one character class.
 */
const distinctive = (v) => {
  const classes =
    Number(/[a-z]/.test(v)) + Number(/[A-Z]/.test(v)) + Number(/\d/.test(v)) + Number(/[^A-Za-z0-9]/.test(v));
  return v.length >= 16 || (v.length >= 8 && classes >= 3);
};

/** Anything the template already publishes is a documented default, not a secret. */
const templateValues = new Set();
if (existsSync(resolve(ROOT, '.env.example'))) {
  for (const line of readFileSync(resolve(ROOT, '.env.example'), 'utf8').split('\n')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m) templateValues.add(m[2].trim().replace(/^["']|["']$/g, ''));
  }
}

const secrets = new Map(); // value -> key
const skipped = [];
if (existsSync(resolve(ROOT, '.env'))) {
  for (const line of readFileSync(resolve(ROOT, '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1];
    const value = m[2].trim().replace(/^["']|["']$/g, '');
    if (!SECRETISH_KEY.test(key)) continue;
    if (value.length < 6) continue;
    if (PLACEHOLDER.test(value)) continue;
    if (templateValues.has(value)) {
      skipped.push(`${key} (same as .env.example — a documented default, not a secret)`);
      continue;
    }
    if (!distinctive(value)) {
      skipped.push(`${key} (too generic to search for without false positives)`);
      continue;
    }
    secrets.set(value, key);
  }
}
for (const s of skipped) console.log(`  · skipping ${s}`);

if (secrets.size === 0) {
  warn('no non-placeholder secrets found in .env — nothing to compare against');
} else {
  let leaked = 0;
  for (const file of committable) {
    const abs = resolve(ROOT, file);
    if (!existsSync(abs)) continue;
    let text;
    try {
      const buf = readFileSync(abs);
      if (buf.includes(0)) continue; // binary
      text = buf.toString('utf8');
    } catch {
      continue;
    }
    for (const [value, key] of secrets) {
      if (!text.includes(value)) continue;
      const lineNo = text.slice(0, text.indexOf(value)).split('\n').length;
      fail(`${file}:${lineNo} contains the value of ${key} from .env`, 'Redact it. If it has already been pushed, rotate the credential first.');
      leaked++;
    }
  }
  if (leaked === 0) ok(`${secrets.size} secret value(s) from .env appear in no committable file`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. High-signal credential shapes in committable files
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n3. credential material in committable files');

const PATTERNS = [
  { re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, why: 'private key material' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, why: 'AWS access key id' },
  { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}/, why: 'Slack token' },
  { re: /\bgh[pousr]_[0-9A-Za-z]{30,}/, why: 'GitHub token' },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, why: 'JWT' },
];

/** Documentation is allowed to describe these shapes in prose. */
const DOC = /\.(md|mdx)$/;

let credHits = 0;
for (const file of committable) {
  const abs = resolve(ROOT, file);
  if (!existsSync(abs)) continue;
  if (/^infra\/ldap\/ca\//.test(file)) continue; // CA certs are public and deliberately committed
  let text;
  try {
    const buf = readFileSync(abs);
    if (buf.includes(0)) continue;
    text = buf.toString('utf8');
  } catch {
    continue;
  }
  const lines = text.split('\n');
  for (const [i, line] of lines.entries()) {
    for (const { re, why } of PATTERNS) {
      if (!re.test(line)) continue;
      if (DOC.test(file)) warn(`${file}:${i + 1} looks like ${why} (in prose — verify)`);
      else fail(`${file}:${i + 1} looks like ${why}`);
      credHits++;
    }
  }
}
if (credHits === 0) ok('no private keys or provider tokens in committable files');

// ─────────────────────────────────────────────────────────────────────────────
// 4. Cleartext LDAP bind — the credential leaves on the wire, not in the repo
//
// Kudora binds with a real AD account. Any code that builds an `ldap://` URL in
// the same file as a bind password is sending that password in plaintext, which
// no amount of .gitignore hygiene protects against.
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n4. cleartext LDAP binds');

let ldapHits = 0;
for (const file of committable) {
  if (!/\.(mjs|cjs|js|ts|tsx)$/.test(file)) continue;
  const abs = resolve(ROOT, file);
  if (!existsSync(abs)) continue;
  const text = readFileSync(abs, 'utf8');
  if (!/BIND_PASSWORD|bindPassword|bindCredentials/.test(text)) continue;

  const lines = text.split('\n');
  for (const [i, line] of lines.entries()) {
    if (line.trim().startsWith('*') || line.trim().startsWith('//')) continue; // prose
    if (!/['"`]ldap:\/\/|ldap:\/\/\$\{/.test(line)) continue;
    fail(
      `${file}:${i + 1} builds a cleartext ldap:// URL in a file that carries a bind password`,
      'Use ldaps:// with the CA bundle. A simple bind over ldap:// puts the AD password on the wire in plaintext.',
    );
    ldapHits++;
  }
}
if (ldapHits === 0) ok('no cleartext ldap:// bind found');

// ─────────────────────────────────────────────────────────────────────────────
console.log('');
if (failures > 0) {
  console.error(`${failures} secret-hygiene problem(s) found${warnings ? `, ${warnings} warning(s)` : ''}.\n`);
  process.exit(1);
}
console.log(`Secret scan clean${warnings ? ` (${warnings} warning(s))` : ''} — ${committable.length} committable files checked.\n`);
