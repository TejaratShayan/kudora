#!/usr/bin/env node
/**
 * Regenerates the offline OpenLDAP bootstrap from the REAL Active Directory.
 *
 *   node infra/ldap/export-from-ad.mjs            # write bootstrap LDIF
 *   node infra/ldap/export-from-ad.mjs --dry-run  # print the roster summary only
 *
 * Reads connection settings from the repo-root .env. Requires the `ldapsearch`
 * binary (openldap-clients) and network reach to the domain controller.
 *
 * WHY THIS EXISTS
 * The offline container must mirror production *shape* — real departments, real
 * reporting lines, real name lengths (long Persian names break layouts that pass
 * with "Jane Doe") — so that UI and sync bugs surface locally rather than in prod.
 *
 * WHAT IT DELIBERATELY DOES NOT COPY
 *   - passwords: unreadable, and we would not want them. Everyone gets DEV_PASSWORD.
 *   - AD-only attributes (sAMAccountName, userAccountControl, objectGUID): OpenLDAP
 *     has no equivalent. sAMAccountName is mapped onto `uid`. This is exactly why
 *     auth and sync changes must still be verified against real AD before merge.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const OUT = join(HERE, 'bootstrap');
const DRY_RUN = process.argv.includes('--dry-run');

/** Local-only password for every seeded account. Never a real credential. */
const DEV_PASSWORD = 'kudora123';

/** Offline directory root. Kept distinct from the real domain to make it obvious
 *  which one you are pointed at when debugging. */
const BASE_DN = 'dc=kudora,dc=local';
const PEOPLE_DN = `ou=people,${BASE_DN}`;
const GROUPS_DN = `ou=groups,${BASE_DN}`;

// ── env ──────────────────────────────────────────────────────────────────────
function loadEnv() {
  const path = join(ROOT, '.env');
  if (!existsSync(path)) throw new Error(`.env not found at ${path}`);
  const env = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

// ── LDIF parsing ─────────────────────────────────────────────────────────────
/**
 * Unfolds RFC 2849 continuation lines (a line beginning with a single space is a
 * continuation of the previous one) and decodes base64 `::` values. Getting this
 * wrong silently truncates every DN longer than 76 characters, which is most of
 * them here.
 */
function parseLdif(text) {
  const unfolded = text.replace(/\n /g, '');
  const entries = [];
  let current = null;

  for (const raw of unfolded.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim() || line.startsWith('#')) {
      if (line.startsWith('#')) continue;
      if (current) { entries.push(current); current = null; }
      continue;
    }
    const m = /^([A-Za-z][\w-]*)(::?)\s?(.*)$/.exec(line);
    if (!m) continue;
    const [, key, sep, rawVal] = m;
    const value = sep === '::' ? Buffer.from(rawVal, 'base64').toString('utf8') : rawVal;
    if (key.toLowerCase() === 'dn') {
      if (current) entries.push(current);
      current = { dn: value };
    } else if (current) {
      (current[key] ??= []).push(value);
    }
  }
  if (current) entries.push(current);
  return entries;
}

const one = (entry, key) => {
  const hit = Object.keys(entry).find((k) => k.toLowerCase() === key.toLowerCase());
  return hit && hit !== 'dn' ? entry[hit][0] : undefined;
};
const many = (entry, key) => {
  const hit = Object.keys(entry).find((k) => k.toLowerCase() === key.toLowerCase());
  return hit && hit !== 'dn' ? entry[hit] : [];
};

// ── fetch ────────────────────────────────────────────────────────────────────
/**
 * SECURITY (fixed 2026-08-08, finding C1):
 *
 * This function previously connected with `ldap://<LDAP_HOST_FALLBACK_IP>` — a
 * SIMPLE BIND OVER CLEARTEXT. It sent a real Active Directory domain password
 * across the LAN in the clear on every run, while every other artefact in this
 * repo (README, ADR-0002, .env, the API boot guard) insisted on ldaps://.
 *
 * It now uses LDAP_URL and verifies against LDAP_CA_BUNDLE like everything else,
 * and refuses to run over cleartext rather than silently downgrading.
 *
 * LDAP_HOST_FALLBACK_IP is DIAGNOSTICS ONLY and must never be a connection target:
 * the DC certificate is CN=*.tejaratshayan.com, so connecting by IP fails hostname
 * verification — which is precisely why the original code "had to" drop to ldap://.
 */
function fetchUsers(env) {
  const url = env.LDAP_URL;
  if (!url) throw new Error('LDAP_URL is not set in .env');

  if (!url.startsWith('ldaps://')) {
    throw new Error(
      `Refusing to bind over cleartext: LDAP_URL is "${url}".\n` +
        'This tool sends a real AD bind password. Use ldaps:// with LDAP_CA_BUNDLE.',
    );
  }

  const caBundle = env.LDAP_CA_BUNDLE
    ? resolve(ROOT, env.LDAP_CA_BUNDLE.replace(/^\.\//, ''))
    : null;
  if (!caBundle || !existsSync(caBundle)) {
    throw new Error(
      `LDAP_CA_BUNDLE not found (${env.LDAP_CA_BUNDLE ?? 'unset'}).\n` +
        'The DC serves only its leaf certificate, so the internal CA chain is required.',
    );
  }

  const enabledOnly = '(!(userAccountControl:1.2.840.113556.1.4.803:=2))';
  const filter = `(&(objectCategory=person)(objectClass=user)${enabledOnly})`;

  const args = [
    '-x', '-LLL',
    '-H', url,
    '-D', env.LDAP_BIND_DN,
    '-b', env.LDAP_BASE_DN,
    '-o', 'ldif-wrap=no', // ask the server not to fold; we unfold anyway
    filter,
    'sAMAccountName', 'cn', 'sn', 'givenName', 'displayName', 'mail',
    'title', 'department', 'manager', 'thumbnailPhoto',
  ];

  // The password goes in a 0600 temp file read via -y, never in argv: anything
  // passed as `-w <password>` is visible to every other user on the host in `ps`.
  const pwFile = join(tmpdir(), `kudora-ldap-${randomBytes(9).toString('hex')}`);
  writeFileSync(pwFile, env.LDAP_BIND_PASSWORD ?? '', { mode: 0o600 });

  try {
    const stdout = execFileSync('ldapsearch', [...args, '-y', pwFile], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
      env: {
        ...process.env,
        // Strict verification against the internal CA. Never LDAPTLS_REQCERT=never.
        LDAPTLS_CACERT: caBundle,
        LDAPTLS_REQCERT: 'hard',
      },
    });
    return parseLdif(stdout);
  } finally {
    rmSync(pwFile, { force: true });
  }
}

// ── filtering ────────────────────────────────────────────────────────────────
/**
 * Non-human accounts that live in human OUs and DO carry a givenName, so the
 * structural filters below miss them. Matched case-insensitively on uid.
 */
const SERVICE_ACCOUNT_UIDS = new Set(
  ['infra', 'ise', 'adfs', 'taskbot', 'task_bot', 'operations', 'simorgh',
   'administrator', 'guest', 'krbtgt', 'ldap', 'devtsh', 'matt'],
);

function classify(entry) {
  const dn = entry.dn || '';
  const uid = (one(entry, 'sAMAccountName') || '').trim();

  if (!uid) return 'no-uid';
  if (/CN=Microsoft Exchange System Objects/i.test(dn)) return 'exchange-system';
  if (/^HealthMailbox/i.test(uid)) return 'exchange-system';
  if (/OU=Extra-Users/i.test(dn)) return 'service-account';
  if (/OU=Disabled-Users/i.test(dn)) return 'disabled-ou';
  if (/OU=Guests/i.test(dn)) return 'guest';
  if (SERVICE_ACCOUNT_UIDS.has(uid.toLowerCase())) return 'service-account';
  if (!/OU=Clients-Users/i.test(dn)) return 'out-of-scope';
  // A person the directory does not model as a person.
  if (!one(entry, 'givenName') || !one(entry, 'sn')) return 'incomplete-person';
  return 'employee';
}

/** AD department strings are inconsistent; fold them to a canonical label. */
const DEPARTMENT_CANON = new Map([
  ['development', 'Development'],
  ['business & support', 'Business & Support'],
  ['bussiness & support', 'Business & Support'],
  ['business', 'Business & Support'],
  ['product', 'Product'],
  ['product design', 'Product'],
  ['security & ai', 'Security & AI'],
  ['security', 'Security & AI'],
  ['ai', 'Security & AI'],
  ['infrastructure & devops', 'Infrastructure & DevOps'],
  ['infrastructure', 'Infrastructure & DevOps'],
  ['logistics', 'Logistics'],
  ['human resource', 'Human Resources'],
  ['financial', 'Finance'],
  ['office', 'Office'],
  ['management', 'Management'],
  ['project management', 'Project Management'],
]);

const canonDepartment = (raw) => {
  if (!raw) return null;
  return DEPARTMENT_CANON.get(raw.trim().toLowerCase()) ?? raw.trim();
};

const slugify = (s) =>
  s.normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ── LDIF emission ────────────────────────────────────────────────────────────
const attr = (key, value) => {
  const str = String(value);
  const needsB64 = /^[\s:<]/.test(str) || /[^\x20-\x7e]/.test(str) || str.endsWith(' ');
  return needsB64
    ? `${key}:: ${Buffer.from(str, 'utf8').toString('base64')}`
    : `${key}: ${str}`;
};

function build(entries) {
  const stats = {};
  const employees = [];

  for (const e of entries) {
    const kind = classify(e);
    stats[kind] = (stats[kind] ?? 0) + 1;
    if (kind !== 'employee') continue;

    const uid = one(e, 'sAMAccountName').toLowerCase();
    employees.push({
      uid,
      adDn: e.dn,
      dn: `uid=${uid},${PEOPLE_DN}`,
      cn: one(e, 'cn') ?? one(e, 'displayName') ?? uid,
      sn: one(e, 'sn'),
      givenName: one(e, 'givenName'),
      displayName: one(e, 'displayName') ?? one(e, 'cn') ?? uid,
      mail: one(e, 'mail') ?? null,
      title: one(e, 'title') ?? null,
      departmentRaw: one(e, 'department') ?? null,
      department: canonDepartment(one(e, 'department')),
      managerAdDn: one(e, 'manager') ?? null,
      hasPhoto: many(e, 'thumbnailPhoto').length > 0,
    });
  }

  // Resolve manager AD-DN -> local uid. Managers outside the employee set (service
  // accounts, leavers) are dropped rather than left dangling.
  const byAdDn = new Map(employees.map((u) => [u.adDn.toLowerCase(), u]));
  let unresolved = 0;
  for (const u of employees) {
    const target = u.managerAdDn ? byAdDn.get(u.managerAdDn.toLowerCase()) : null;
    if (u.managerAdDn && !target) unresolved++;
    u.managerUid = target && target.uid !== u.uid ? target.uid : null;
  }

  employees.sort((a, b) => a.uid.localeCompare(b.uid));
  return { employees, stats, unresolved };
}

function renderStructure(_departments) {
  const lines = [
    `dn: ${PEOPLE_DN}`, 'objectClass: organizationalUnit', 'ou: people', '',
    `dn: ${GROUPS_DN}`, 'objectClass: organizationalUnit', 'ou: groups', '',
  ];
  return lines.join('\n');
}

function renderUsers(employees) {
  return employees.map((u) => {
    const lines = [
      `dn: ${u.dn}`,
      'objectClass: inetOrgPerson',
      'objectClass: organizationalPerson',
      'objectClass: person',
      'objectClass: top',
      attr('uid', u.uid),
      attr('cn', u.cn),
      attr('sn', u.sn),
      attr('givenName', u.givenName),
      attr('displayName', u.displayName),
    ];
    if (u.mail) lines.push(attr('mail', u.mail));
    if (u.title) lines.push(attr('title', u.title));
    if (u.department) lines.push(attr('departmentNumber', u.department));
    if (u.departmentRaw && u.departmentRaw !== u.department) {
      // Keep the messy original so the canonicalisation path is exercised locally.
      lines.push(attr('ou', u.departmentRaw));
    }
    if (u.managerUid) lines.push(attr('manager', `uid=${u.managerUid},${PEOPLE_DN}`));
    lines.push(attr('preferredLanguage', 'fa'));
    lines.push(attr('userPassword', DEV_PASSWORD));
    return lines.join('\n');
  }).join('\n\n') + '\n';
}

function renderGroups(employees) {
  const managerUids = new Set(employees.map((u) => u.managerUid).filter(Boolean));
  const groups = [
    ['kudora-employees', 'EMPLOYEE', employees],
    ['kudora-team-leads', 'TEAM_LEAD', employees.filter((u) => managerUids.has(u.uid))],
    ['kudora-hr-admins', 'HR_ADMIN', employees.filter((u) => u.department === 'Human Resources')],
    ['kudora-super-admins', 'SUPER_ADMIN', employees.filter((u) => u.uid === 'a.alizadeh')],
  ];

  const blocks = [];
  for (const [cn, role, members] of groups) {
    // groupOfNames requires >= 1 member; skip empty groups rather than emit invalid LDIF.
    if (members.length === 0) continue;
    const lines = [
      `dn: cn=${cn},${GROUPS_DN}`,
      'objectClass: groupOfNames',
      'objectClass: top',
      attr('cn', cn),
      attr('description', `Kudora role: ${role}`),
      ...members.map((m) => attr('member', m.dn)),
    ];
    blocks.push(lines.join('\n'));
  }

  // One group per department, for testing department-scoped features offline.
  const depts = new Map();
  for (const u of employees) {
    if (!u.department) continue;
    if (!depts.has(u.department)) depts.set(u.department, []);
    depts.get(u.department).push(u);
  }
  for (const [dept, members] of [...depts].sort()) {
    const lines = [
      `dn: cn=dept-${slugify(dept)},${GROUPS_DN}`,
      'objectClass: groupOfNames',
      'objectClass: top',
      attr('cn', `dept-${slugify(dept)}`),
      attr('description', `Department: ${dept}`),
      ...members.map((m) => attr('member', m.dn)),
    ];
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

// ── main ─────────────────────────────────────────────────────────────────────
const env = loadEnv();
const entries = fetchUsers(env);
const { employees, stats, unresolved } = build(entries);

console.log(`Fetched ${entries.length} enabled directory entries.`);
console.log('Classification:');
for (const [k, v] of Object.entries(stats).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(v).padStart(4)}  ${k}`);
}

const withMail = employees.filter((u) => u.mail).length;
const withTitle = employees.filter((u) => u.title).length;
const withDept = employees.filter((u) => u.department).length;
const withMgr = employees.filter((u) => u.managerUid).length;
const withPhoto = employees.filter((u) => u.hasPhoto).length;
const depts = new Set(employees.map((u) => u.department).filter(Boolean));

console.log(`\nEmployees kept: ${employees.length}`);
console.log(`  mail       ${withMail}/${employees.length}`);
console.log(`  title      ${withTitle}/${employees.length}`);
console.log(`  department ${withDept}/${employees.length}  (${depts.size} canonical)`);
console.log(`  manager    ${withMgr}/${employees.length}  (${unresolved} pointed outside the set)`);
console.log(`  photo      ${withPhoto}/${employees.length}`);
console.log(`\nDepartments: ${[...depts].sort().join(', ')}`);

if (DRY_RUN) {
  console.log('\n--dry-run: no files written.');
  process.exit(0);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, '01-structure.ldif'), renderStructure(depts));
writeFileSync(join(OUT, '02-users.ldif'), renderUsers(employees));
writeFileSync(join(OUT, '03-groups.ldif'), renderGroups(employees));
console.log(`\nWrote bootstrap LDIF to ${OUT}`);
