/**
 * The nightly full-directory sync (§3.4).
 *
 * Pulls every enabled directory entry with a paged search, keeps only the entries
 * that are real people, provisions joiners with a prorated allowance, refreshes
 * everyone else, and soft-deactivates leavers.
 *
 * The two things this job must never do are delete history and mass-deactivate on a
 * bad read. Both are addressed explicitly below.
 */
import { Injectable, Logger } from '@nestjs/common';

import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { UserProvisioningService } from '../directory/user-provisioning.service.js';
import { classifyEntry, emptyTally } from '../ldap/ad-classify.js';
import { LdapService } from '../ldap/ldap.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RoleResolverService } from '../auth/role-resolver.service.js';
import { SETTING_KEYS, SettingsService } from '../settings/settings.service.js';
import type { ClassificationTally } from '../ldap/ad-classify.js';
import type { DirectoryUser } from '../ldap/ldap.types.js';

export interface SyncSummary {
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly durationMs: number;
  readonly rawEntries: number;
  readonly referralsIgnored: number;
  readonly classification: ClassificationTally;
  readonly employees: number;
  readonly created: number;
  readonly reactivated: number;
  readonly updated: number;
  readonly deactivated: number;
  readonly managerLinks: number;
  readonly roleChanges: number;
  readonly unmappedDepartments: readonly string[];
  readonly aborted: string | null;
}

/**
 * The directory must return at least this fraction of the currently-active local
 * headcount before the sync is willing to deactivate anyone.
 *
 * A partial read — an interrupted page, an OU permission change, an admin editing
 * LDAP_SYNC_FILTER — looks exactly like "everyone left the company". The failure
 * mode without this check is deactivating the entire company at 02:00 and revoking
 * every session. Skipping a night of leaver processing costs nothing by comparison.
 */
const DEFAULT_LEAVER_SAFETY_FLOOR = 0.8;

export const LDAP_SYNC_LOCK = 'directory:nightly-sync';

@Injectable()
export class LdapSyncService {
  private readonly logger = new Logger(LdapSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ldap: LdapService,
    private readonly provisioning: UserProvisioningService,
    private readonly roles: RoleResolverService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Runs the sync under a Postgres advisory lock, so two API replicas both firing
   * their repeatable job cannot both grant the same joiner an allowance. Returns
   * null when another replica already holds it.
   */
  async run(trigger: 'cron' | 'manual', actorId: string | null = null): Promise<SyncSummary | null> {
    return this.prisma.withAdvisoryLock(LDAP_SYNC_LOCK, () => this.execute(trigger, actorId));
  }

  private async execute(trigger: string, actorId: string | null): Promise<SyncSummary> {
    const startedAt = new Date();
    await this.audit.record({
      action: AUDIT_ACTIONS.directorySyncStarted,
      entityType: 'DirectorySync',
      actorId,
      after: { trigger },
    });

    const pull = await this.ldap.fetchAllUsers();

    // ── Classification ──────────────────────────────────────────────────────
    // 140 enabled person objects, 72 people. The rest are service accounts,
    // guests, Exchange HealthMailboxes and disabled-OU entries, and giving any of
    // them a wallet would corrupt both the ledger and every per-head-count metric.
    const tally = emptyTally();
    const employees: DirectoryUser[] = [];
    for (const user of pull.users) {
      const kind = classifyEntry({
        dn: user.distinguishedName,
        samAccountName: user.samAccountName,
        givenName: user.givenName,
        sn: user.surname,
      });
      tally[kind] += 1;
      if (kind === 'employee' && !user.isDisabled) employees.push(user);
    }

    const summaryBase = {
      startedAt,
      rawEntries: pull.rawEntryCount,
      referralsIgnored: pull.referralsIgnored,
      classification: tally,
      employees: employees.length,
    };

    if (employees.length === 0) {
      return this.abort(summaryBase, 'directory returned no employees', actorId);
    }

    // ── Provisioning ────────────────────────────────────────────────────────
    const seenUserIds = new Set<string>();
    const unmappedDepartments = new Set<string>();
    let created = 0;
    let reactivated = 0;
    let updated = 0;
    let roleChanges = 0;
    /** Entries the directory gave us that we could not write down. */
    let failures = 0;

    for (const directoryUser of employees) {
      try {
        const result = await this.provisioning.provision(directoryUser);
        seenUserIds.add(result.userId);

        if (result.created) created++;
        else if (result.reactivated) reactivated++;
        else updated++;

        if (result.departmentUnmapped && directoryUser.departmentRaw !== null) {
          unmappedDepartments.add(directoryUser.departmentRaw);
        }

        const persisted = await this.prisma.db.user.findUniqueOrThrow({
          where: { id: result.userId },
          select: { roles: true },
        });
        const effective = await this.roles.effectiveRoles({
          userId: result.userId,
          persistedRoles: persisted.roles,
          directoryGroupDns: directoryUser.memberOf,
          directoryGroupsComplete: directoryUser.memberOfComplete,
        });
        const changed = await this.roles.persistRoles(result.userId, effective);
        if (changed.changed) {
          roleChanges++;
          await this.audit.record({
            action: AUDIT_ACTIONS.rolesChanged,
            entityType: 'User',
            entityId: result.userId,
            actorId,
            before: { roles: changed.before },
            after: { roles: effective, source: 'nightly_sync' },
          });
        }

        if (result.created) {
          await this.audit.record({
            action: AUDIT_ACTIONS.userJoined,
            entityType: 'User',
            entityId: result.userId,
            actorId,
            after: { proratedGrant: result.proratedGrant, source: 'nightly_sync' },
          });
        }
      } catch (error) {
        // One malformed entry must not abort the run for the other 71 people.
        //
        // But a failure here is NOT the same as "this person is not in the
        // directory", and counting it that way is what deactivated the entire
        // company on 2026-08-30: a schema migration had not been applied, every
        // `user.update` threw, nothing reached `seenUserIds`, and the leaver pass
        // then read 69 present employees as 69 leavers. Every failure is counted
        // and the leaver pass below refuses to run if there were any.
        failures++;
        this.logger.error(
          { err: error, samAccountName: directoryUser.samAccountName },
          'Failed to provision a directory user; continuing',
        );
      }
    }

    const managerLinks = await this.provisioning.resolveManagerLinks();

    // ── Leavers ─────────────────────────────────────────────────────────────
    const activeLocal = await this.prisma.db.user.findMany({
      where: { isActive: true },
      select: { id: true, samAccountName: true },
    });
    const missing = activeLocal.filter((u) => !seenUserIds.has(u.id));

    const floor = await this.settings.getNumber(
      SETTING_KEYS.syncLeaverSafetyFloor,
      DEFAULT_LEAVER_SAFETY_FLOOR,
    );

    /*
     * The ratio is computed on people we SUCCESSFULLY ACCOUNTED FOR, not on
     * people the directory mentioned.
     *
     * It used to be `employees.length / activeLocal.length`, which asks "did the
     * directory return enough people". That is not the question deactivation
     * turns on. The question is "did we manage to record enough of them", and
     * the two came apart catastrophically: a directory that answered perfectly
     * and a database that rejected every write scored 69/69 = 1.0 and sailed
     * over the floor, while `seenUserIds` was empty and all 69 were deactivated
     * as leavers. Everybody was locked out of the product by a sync whose own
     * summary said `aborted: null`.
     */
    const ratio = activeLocal.length === 0 ? 1 : seenUserIds.size / activeLocal.length;

    let deactivated = 0;
    /*
     * Why the SUMMARY carries this and not just the log.
     *
     * On 2026-08-30 the run that deactivated the whole company finished with
     * `aborted: null` and "Directory sync complete". Anyone reading the summary
     * — including the change log screen — was told it was a clean run. A refusal
     * to deactivate is a partial run, and the record has to say so.
     */
    let leaverPassSkipped: string | null = null;

    if (failures > 0) {
      /*
       * ANY failure stops the leaver pass outright, ahead of the ratio.
       *
       * A person we could not write down is UNKNOWN, never GONE, and the two
       * must not share a code path. This is deliberately absolute rather than
       * proportional: one unexplained failure means the run does not understand
       * the directory well enough to take anybody's access away, and the cost of
       * waiting a day to deactivate a real leaver is nothing beside the cost of
       * deactivating someone who is still here.
       */
      this.logger.error(
        { failures, employees: employees.length, seen: seenUserIds.size },
        'Some directory users could not be provisioned; refusing to deactivate anyone this run',
      );
      await this.audit.record({
        action: AUDIT_ACTIONS.directorySyncAborted,
        entityType: 'DirectorySync',
        actorId,
        after: {
          reason: 'provisioning_failures',
          failures,
          employees: employees.length,
          seen: seenUserIds.size,
        },
      });
      leaverPassSkipped = 'provisioning_failures';
    } else if (ratio < floor) {
      this.logger.error(
        { seen: seenUserIds.size, activeLocal: activeLocal.length, ratio, floor },
        'Accounted for far fewer people than we have active; refusing to deactivate anyone',
      );
      await this.audit.record({
        action: AUDIT_ACTIONS.directorySyncAborted,
        entityType: 'DirectorySync',
        actorId,
        after: {
          reason: 'leaver_safety_floor',
          ratio,
          floor,
          seen: seenUserIds.size,
          employees: employees.length,
        },
      });
      leaverPassSkipped = 'leaver_safety_floor';
    } else if (missing.length > 0) {
      deactivated = await this.provisioning.deactivate(missing.map((u) => u.id));
      for (const user of missing) {
        await this.audit.record({
          action: AUDIT_ACTIONS.userDeactivated,
          entityType: 'User',
          entityId: user.id,
          actorId,
          after: { samAccountName: user.samAccountName, reason: 'absent_from_directory' },
        });
      }
    }

    const finishedAt = new Date();
    const summary: SyncSummary = {
      ...summaryBase,
      finishedAt,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      created,
      reactivated,
      updated,
      deactivated,
      managerLinks,
      roleChanges,
      unmappedDepartments: [...unmappedDepartments],
      aborted: leaverPassSkipped,
    };

    this.logger.log(summary, 'Directory sync complete');
    await this.audit.record({
      action: AUDIT_ACTIONS.directorySyncFinished,
      entityType: 'DirectorySync',
      actorId,
      after: summary,
    });

    return summary;
  }

  private async abort(
    base: Pick<
      SyncSummary,
      'startedAt' | 'rawEntries' | 'referralsIgnored' | 'classification' | 'employees'
    >,
    reason: string,
    actorId: string | null,
  ): Promise<SyncSummary> {
    this.logger.error({ reason, ...base }, 'Directory sync aborted');
    await this.audit.record({
      action: AUDIT_ACTIONS.directorySyncAborted,
      entityType: 'DirectorySync',
      actorId,
      after: { reason, rawEntries: base.rawEntries },
    });

    const finishedAt = new Date();
    return {
      ...base,
      finishedAt,
      durationMs: finishedAt.getTime() - base.startedAt.getTime(),
      created: 0,
      reactivated: 0,
      updated: 0,
      deactivated: 0,
      managerLinks: 0,
      roleChanges: 0,
      unmappedDepartments: [],
      aborted: reason,
    };
  }
}
