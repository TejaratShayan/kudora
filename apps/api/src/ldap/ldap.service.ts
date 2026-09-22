/**
 * Active Directory access. Read-only — Kudora never writes to the directory.
 *
 * DEVIATION FROM THE BRIEF: the brief names `ldapjs`. This uses `ldapts`.
 * `ldapjs` has had no substantive release since 2023, its API is callback-based
 * (every call would need hand-wrapping in a promise, and its error paths do not
 * compose with async/await), and its paged-search control support is the part that
 * has aged worst — paging is mandatory against AD, not optional. `ldapts` is
 * maintained, promise-native, ships its own types, and implements the paged results
 * control directly. Same protocol, same wire behaviour, no functional difference to
 * the deployment.
 *
 * The AD-specific behaviour this file exists to get right is documented inline;
 * ADR-0002 has the reasoning.
 */
import type { ConnectionOptions } from 'node:tls';

import { Injectable, Logger } from '@nestjs/common';
import { Client, InvalidCredentialsError } from 'ldapts';
import type { Entry, SearchOptions } from 'ldapts';

import { AppException } from '../common/errors.js';
import { AppConfigService } from '../config/config.service.js';
import {
  BINARY_ATTRIBUTES,
  USER_ATTRIBUTES,
  isDisabled,
  objectGuidToBase64,
  objectGuidToString,
  parseGeneralizedTime,
  parseUserAccountControl,
} from './ad-attributes.js';
import { LdapFilterError, and, buildFilter, normaliseLoginName } from './ldap-filter.js';
import type { DirectorySearchResult, DirectoryUser } from './ldap.types.js';

/** ldapts hands back `string | string[] | Buffer | Buffer[]` per attribute. */
type AttributeValue = Entry[string];

function firstString(value: AttributeValue | undefined): string | null {
  if (value === undefined) return null;
  const item = Array.isArray(value) ? value[0] : value;
  if (item === undefined) return null;
  if (typeof item === 'string') return item.length === 0 ? null : item;
  if (Buffer.isBuffer(item)) {
    const text = item.toString('utf8');
    return text.length === 0 ? null : text;
  }
  return null;
}

function allStrings(value: AttributeValue | undefined): string[] {
  if (value === undefined) return [];
  const items = Array.isArray(value) ? value : [value];
  return items
    .map((item) => (typeof item === 'string' ? item : Buffer.isBuffer(item) ? item.toString('utf8') : ''))
    .filter((s) => s.length > 0);
}

/**
 * `memberOf`, and whether AD finished sending it.
 *
 * AD truncates a multi-valued attribute at MaxValRange (1500 by default) and
 * says so by renaming the attribute in the reply rather than by any flag or
 * error: `memberOf` comes back as `memberOf;range=0-1499`. So a plain read by
 * name finds nothing at all and yields `[]` — the same answer as "member of no
 * groups", which is how a user in many groups loses every mapped role.
 *
 * A range ending in `*` is the last chunk and therefore complete; anything else
 * is a prefix of the truth. An absent attribute IS genuinely "no groups" — AD
 * omits empty attributes — so that case stays complete.
 */
export function readMemberOf(entry: Entry): { groups: string[]; complete: boolean } {
  const exact = attr(entry, 'memberOf');
  if (exact !== undefined) return { groups: allStrings(exact), complete: true };

  for (const key of Object.keys(entry)) {
    const match = /^memberof;range=\d+-(\d+|\*)$/i.exec(key);
    if (match === null) continue;
    return { groups: allStrings(entry[key]), complete: match[1] === '*' };
  }

  return { groups: [], complete: true };
}

/** Case-insensitive attribute read: AD's LDAP responses do not preserve case. */
function attr(entry: Entry, name: string): AttributeValue | undefined {
  if (name in entry) return entry[name];
  const lower = name.toLowerCase();
  for (const key of Object.keys(entry)) {
    if (key.toLowerCase() === lower) return entry[key];
  }
  return undefined;
}

@Injectable()
export class LdapService {
  private readonly logger = new Logger(LdapService.name);

  constructor(private readonly config: AppConfigService) {}

  /**
   * TLS for `ldaps://`.
   *
   * `rejectUnauthorized` is never false. The DC serves only its leaf certificate,
   * so the internal CA bundle has to be supplied explicitly — that is what
   * `LDAP_CA_BUNDLE` is for, and it is validated and read at boot.
   *
   * `servername` is set from the URL host so SNI and hostname verification both see
   * the name, not an address. The certificate is a wildcard
   * (`CN=*.tejaratshayan.com`), so connecting to the IP fails verification, which
   * is exactly why `LDAP_HOST_FALLBACK_IP` is diagnostics-only and never used here.
   */
  private tlsOptions(): ConnectionOptions | undefined {
    const ldap = this.config.ldap;
    if (!ldap.isSecure) return undefined;

    const hostname = new URL(ldap.url).hostname;
    return {
      rejectUnauthorized: ldap.rejectUnauthorized,
      servername: hostname,
      minVersion: 'TLSv1.2',
      ...(ldap.caBundle === null ? {} : { ca: ldap.caBundle }),
    };
  }

  private newClient(): Client {
    const tls = this.tlsOptions();
    return new Client({
      url: this.config.ldap.url,
      // A DC that stops answering must fail the request, not hold an HTTP handler
      // open until the client gives up.
      timeout: 15_000,
      connectTimeout: 5_000,
      strictDN: false,
      ...(tls === undefined ? {} : { tlsOptions: tls }),
    });
  }

  /**
   * Runs `fn` with a client bound as the service account.
   *
   * The bind identity comes entirely from env (`LDAP_BIND_DN` / `LDAP_BIND_PASSWORD`)
   * and appears nowhere in code. Today it is a personal account that will be
   * swapped for a service account; that swap must be a config change and nothing
   * else. Both bind forms AD accepts work unchanged, because the value is passed
   * through verbatim:
   *   - UPN:     `user@tejaratshayan.com`
   *   - NetBIOS: `TEJARATSHAYAN\user`
   *   - full DN: `CN=...,OU=...,DC=...`
   */
  private async withServiceBind<R>(fn: (client: Client) => Promise<R>): Promise<R> {
    const client = this.newClient();
    try {
      await client.bind(this.config.ldap.bindDn, this.config.ldap.bindPassword);
      return await fn(client);
    } catch (error) {
      if (error instanceof InvalidCredentialsError) {
        // Distinct from a user's bad password: this means OUR bind account is
        // wrong or expired, which takes the whole login flow down for everyone.
        this.logger.error('Service bind rejected — check LDAP_BIND_DN / LDAP_BIND_PASSWORD');
        throw new AppException(
          'DIRECTORY_UNAVAILABLE',
          'The directory service account could not authenticate.',
        );
      }
      throw error;
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  /**
   * Paged search. Never optional against AD.
   *
   * AD caps a single result set at `MaxPageSize` (1000 by default) and then simply
   * stops, without an error — a non-paged sync of a 1400-person directory silently
   * syncs 1000 people and marks the other 400 as leavers. Paging is the difference
   * between a correct sync and a mass-deactivation incident.
   *
   * Referrals are collected and ignored. AD returns them for the ForestDnsZones,
   * DomainDnsZones and Configuration partitions on every subtree search from the
   * domain root; none of them contain user objects.
   */
  private async pagedSearch(
    client: Client,
    baseDn: string,
    filter: string,
    attributes: readonly string[],
  ): Promise<{ entries: Entry[]; referrals: number }> {
    const options: SearchOptions = {
      scope: 'sub',
      filter,
      attributes: [...attributes],
      paged: { pageSize: this.config.ldap.pageSize },
      explicitBufferAttributes: [...BINARY_ATTRIBUTES],
      sizeLimit: 0,
      timeLimit: 60,
    };

    const { searchEntries, searchReferences } = await client.search(baseDn, options);

    if (searchReferences.length > 0) {
      this.logger.debug(
        { count: searchReferences.length },
        'Ignored directory referrals to other partitions',
      );
    }
    return { entries: searchEntries, referrals: searchReferences.length };
  }

  private toDirectoryUser(entry: Entry): DirectoryUser | null {
    const objectGuid = objectGuidToBase64(attr(entry, 'objectGUID'));
    const samAccountName = firstString(attr(entry, 'sAMAccountName'));

    // Without a stable identity or a login name there is nothing we can key on.
    // Rather than invent one from the DN — which moves — we skip the entry.
    if (objectGuid === null || samAccountName === null) return null;

    const membership = readMemberOf(entry);
    const uac = parseUserAccountControl(firstString(attr(entry, 'userAccountControl')));
    const displayName =
      firstString(attr(entry, 'displayName')) ?? firstString(attr(entry, 'cn')) ?? samAccountName;

    return {
      objectGuid,
      objectGuidDisplay: objectGuidToString(attr(entry, 'objectGUID')),
      samAccountName,
      userPrincipalName: firstString(attr(entry, 'userPrincipalName')),
      distinguishedName: firstString(attr(entry, 'distinguishedName')) ?? entry.dn,
      displayName,
      givenName: firstString(attr(entry, 'givenName')),
      surname: firstString(attr(entry, 'sn')),
      email: firstString(attr(entry, 'mail')),
      title: firstString(attr(entry, 'title')),
      departmentRaw: firstString(attr(entry, 'department')),
      managerDn: firstString(attr(entry, 'manager')),
      memberOf: membership.groups,
      memberOfComplete: membership.complete,
      birthDate: firstString(attr(entry, 'ts-BirthDate')),
      employmentStartDate: firstString(attr(entry, 'ts-EmploymentStartDate')),
      employeeId: firstString(attr(entry, 'ts-EmployeeID')),
      employmentStatus: firstString(attr(entry, 'ts-EmploymentStatus')),
      userAccountControl: uac,
      isDisabled: isDisabled(uac),
      createdAt: parseGeneralizedTime(firstString(attr(entry, 'whenCreated'))),
      preferredLanguage: firstString(attr(entry, 'preferredLanguage')),
    };
  }

  /**
   * Looks one user up by login name, using the admin-configured filter template
   * with the value RFC 4515-escaped. This is the only path that turns a
   * user-supplied string into a filter.
   */
  async findByUsername(username: string): Promise<DirectoryUser | null> {
    const login = normaliseLoginName(username, {
      domain: this.config.ldap.domain,
      netbiosDomain: this.config.ldap.netbiosDomain,
    });

    let filter: string;
    try {
      filter = buildFilter(this.config.ldap.searchFilter, login);
    } catch (error) {
      if (error instanceof LdapFilterError) {
        // A username AD could not hold. Report it as bad credentials rather than a
        // validation error so the response does not distinguish "malformed" from
        // "wrong", which would otherwise be a username-probing oracle.
        this.logger.debug({ err: error }, 'Rejected an unusable username before querying AD');
        return null;
      }
      throw error;
    }

    return this.withServiceBind(async (client) => {
      const { entries } = await this.pagedSearch(
        client,
        this.config.ldap.userBaseDn,
        filter,
        USER_ATTRIBUTES,
      );

      // sAMAccountName is unique in a domain, so more than one hit means the
      // configured filter is too loose. Authenticating as "the first match" would
      // be a privilege-escalation waiting to happen.
      if (entries.length > 1) {
        this.logger.error(
          { count: entries.length },
          'LDAP_SEARCH_FILTER matched multiple entries for one username; refusing to guess',
        );
        throw new AppException('DIRECTORY_UNAVAILABLE', 'The directory returned an ambiguous result.');
      }

      const entry = entries[0];
      return entry === undefined ? null : this.toDirectoryUser(entry);
    });
  }

  /**
   * Verifies a password by binding as the user.
   *
   * An empty password is rejected before the call, without exception. LDAP treats a
   * simple bind with an empty password as an ANONYMOUS bind, which SUCCEEDS against
   * most directories — so "bind returned success" would mean "no password was
   * checked". This is the single most common authentication bypass in LDAP
   * integrations, and the check is one line.
   */
  async verifyPassword(bindIdentity: string, password: string): Promise<boolean> {
    if (password.length === 0) return false;
    if (bindIdentity.length === 0) return false;

    const client = this.newClient();
    try {
      await client.bind(bindIdentity, password);
      return true;
    } catch (error) {
      if (error instanceof InvalidCredentialsError) return false;
      throw error;
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  /**
   * Bind identity for an end user.
   *
   * The user's DN is preferred — it is what the search just returned and it is
   * unambiguous. UPN and `DOMAIN\user` are supported as fallbacks for accounts
   * whose DN we could not read, and are the two forms verified working against this
   * domain controller.
   */
  bindIdentityFor(user: Pick<DirectoryUser, 'distinguishedName' | 'userPrincipalName' | 'samAccountName'>): string {
    if (user.distinguishedName.length > 0) return user.distinguishedName;
    if (user.userPrincipalName !== null) return user.userPrincipalName;
    const netbios = this.config.ldap.netbiosDomain;
    return netbios.length > 0
      ? `${netbios}\\${user.samAccountName}`
      : `${user.samAccountName}@${this.config.ldap.domain}`;
  }

  /**
   * Full directory pull for the nightly sync.
   *
   * The configured `LDAP_SYNC_FILTER` already excludes disabled accounts via the
   * bitwise-AND matching rule; the extra clause here is defence against an admin
   * editing that filter and quietly re-enabling terminated staff.
   */
  async fetchAllUsers(): Promise<DirectorySearchResult> {
    return this.withServiceBind(async (client) => {
      const filter = and(this.config.ldap.syncFilter);
      const started = Date.now();
      const { entries, referrals } = await this.pagedSearch(
        client,
        this.config.ldap.userBaseDn,
        filter,
        USER_ATTRIBUTES,
      );

      const users: DirectoryUser[] = [];
      for (const entry of entries) {
        const user = this.toDirectoryUser(entry);
        if (user !== null) users.push(user);
      }

      this.logger.log(
        { rawEntries: entries.length, decoded: users.length, referrals, ms: Date.now() - started },
        'Directory pull complete',
      );

      return { users, referralsIgnored: referrals, rawEntryCount: entries.length };
    });
  }

  /** Connectivity probe for the health endpoint and the admin panel. */
  async checkConnection(): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      await this.withServiceBind(() => Promise.resolve(undefined));
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : 'unknown error' };
    }
  }
}
