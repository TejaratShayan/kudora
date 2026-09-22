/**
 * The shape of a directory entry after AD's quirks have been decoded away.
 *
 * Everything downstream — auth, role mapping, the nightly sync — consumes this,
 * never a raw ldapts `Entry`. That keeps `objectGUID` byte handling, generalized
 * time parsing and the `userAccountControl` bit test in exactly one place.
 */
export interface DirectoryUser {
  /** `objectGUID`, base64. The only stable identity (see ADR-0002). */
  readonly objectGuid: string;
  /** Human-readable GUID, for logs and the admin UI. Never a key. */
  readonly objectGuidDisplay: string | null;
  /** The login attribute. Mutable — changes on rename. */
  readonly samAccountName: string;
  readonly userPrincipalName: string | null;
  /** Current DN. Mutable — changes when the account moves OU. */
  readonly distinguishedName: string;
  readonly displayName: string;
  readonly givenName: string | null;
  readonly surname: string | null;
  /** 1 of 72 real employees has no `mail`. Nullable on purpose. */
  readonly email: string | null;
  readonly title: string | null;
  /** Verbatim AD `department`. 17 distinct strings for 11 real departments. */
  readonly departmentRaw: string | null;
  /** `manager` as a DN. Resolved to a local user id in a second sync pass. */
  readonly managerDn: string | null;
  /** Group DNs, the input to role mapping. Possibly PARTIAL — see the flag below. */
  readonly memberOf: readonly string[];
  /**
   * False when AD returned `memberOf` as a RANGE it did not finish.
   *
   * Active Directory caps a multi-valued attribute at MaxValRange (1500 by
   * default) and signals the truncation by RENAMING the attribute in the reply:
   * `memberOf;range=0-1499`. A client that asks for `memberOf` by name finds no
   * such key and reads an empty list — which is indistinguishable from "belongs
   * to no groups", and role resolution revokes every group-derived role on that
   * basis. An admin in enough groups is quietly demoted at the next login.
   *
   * We do not chase the remaining ranges. This flag says only "the answer is
   * incomplete", which is the fact role resolution actually needs: an incomplete
   * membership read must not be used to REVOKE anything.
   */
  readonly memberOfComplete: boolean;
  /**
   * `ts-BirthDate`, the directory's own. A calendar day, `YYYY-MM-DD`, or null
   * where HR has not filled it in — 20 of 87 at last count.
   */
  readonly birthDate: string | null;
  /**
   * `ts-EmploymentStartDate`. The day somebody STARTED, which is not the day
   * their account was created — `whenCreated` was standing in for this and is
   * wrong by however long IT took.
   */
  readonly employmentStartDate: string | null;
  /** `ts-EmployeeID`. The payroll number, useful for reconciling with HR. */
  readonly employeeId: string | null;
  /**
   * `ts-EmploymentStatus`: Active, Inactive, or Medical Leave on this directory.
   * Recorded, and deliberately NOT wired to account deactivation — see the note
   * in user-provisioning.
   */
  readonly employmentStatus: string | null;
  readonly userAccountControl: number | null;
  readonly isDisabled: boolean;
  /** `whenCreated`. Drives the prorated joiner allowance. */
  readonly createdAt: Date | null;
  readonly preferredLanguage: string | null;
}

export interface DirectorySearchResult {
  readonly users: readonly DirectoryUser[];
  /**
   * Referrals the DC returned to other partitions (ForestDnsZones, DomainDnsZones,
   * Configuration). Counted so the log shows they were seen and NOT chased —
   * following them wanders into partitions with no user objects and, on a
   * misconfigured forest, into an infinite loop.
   */
  readonly referralsIgnored: number;
  /** Entries the DC returned before classification, for sanity-checking a sync. */
  readonly rawEntryCount: number;
}
