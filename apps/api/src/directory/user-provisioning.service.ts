/**
 * Creating and updating local users from directory entries.
 *
 * Shared by the login path (a person who authenticates must exist locally before
 * they can be given a wallet) and by the nightly sync. One implementation, so a
 * joiner provisioned by logging in at 09:00 and one provisioned by the 02:00 sync
 * are identical rows.
 *
 * IDENTITY MATCHING, in order:
 *   1. `ldapUid` — the base64 `objectGUID`. The only stable key.
 *   2. `samAccountName`, case-insensitively — the re-key path. The seed writes
 *      placeholder `seed-guid-*` values, and a directory that has been migrated or
 *      restored from backup can hand out fresh GUIDs; without this, the first real
 *      sync would create 72 duplicate people and orphan every recognition ever sent.
 *      AD is case-insensitive on login names and returns them in mixed case
 *      ("A.Alizadeh"), while the seed stored them lower-cased.
 *   3. Create.
 *
 * Nothing here ever deletes. Leavers are soft-deactivated so their history stays
 * intact and attributed — the recognition someone wrote about a colleague who has
 * since left is still that colleague's recognition.
 */
import { Injectable, Logger } from '@nestjs/common';

import { proratedAllowance } from '../common/time/company-time.js';
import { AppConfigService } from '../config/config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { DepartmentResolverService } from './department-resolver.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Role } from '../generated/prisma/enums.js';
import type { DirectoryUser } from '../ldap/ldap.types.js';

export interface ProvisionResult {
  readonly userId: string;
  readonly created: boolean;
  /** A returning employee: the account existed and was inactive. */
  readonly reactivated: boolean;
  readonly departmentUnmapped: boolean;
  /** Kudos granted for the current period, prorated. Null when no period is open. */
  readonly proratedGrant: number | null;
}

@Injectable()
export class UserProvisioningService {
  private readonly logger = new Logger(UserProvisioningService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly settings: SettingsService,
    private readonly departments: DepartmentResolverService,
  ) {}

  /**
   * Creates or updates the local row for one directory user.
   *
   * `roles` is applied only when supplied — the sync and the login path resolve it,
   * but a partial refresh should not blank out someone's roles by omission.
   */
  async provision(
    directoryUser: DirectoryUser,
    options: { roles?: readonly Role[] } = {},
  ): Promise<ProvisionResult> {
    const department = await this.departments.resolve(directoryUser.departmentRaw);

    const existing = await this.findExisting(directoryUser);

    const common = {
      ldapUid: directoryUser.objectGuid,
      samAccountName: directoryUser.samAccountName,
      userPrincipalName: directoryUser.userPrincipalName,
      distinguishedName: directoryUser.distinguishedName,
      email: directoryUser.email,
      displayName: directoryUser.displayName,
      title: directoryUser.title,
      departmentRaw: department.departmentRaw,
      departmentId: department.departmentId,
      managerDn: directoryUser.managerDn,
      lastSyncedAt: new Date(),
      /**
       * `avatarUrl` and `avatarSource` are ABSENT ON PURPOSE, and this comment is
       * the guard.
       *
       * Sync must never overwrite a picture somebody chose. That held before feature
       * 2 only because this object happened not to mention avatars — accidental
       * correctness, which regresses the first time anyone adds AD photo sync and
       * reasonably assumes the directory is authoritative. `avatarSource = UPLOAD`
       * is the flag that says otherwise, and
       * `test/profiles/avatar-sync.test.ts` fails if this object ever grows an
       * avatar field. Add one only behind an `avatarSource !== 'UPLOAD'` check.
       */
      ...(options.roles === undefined ? {} : { roles: [...options.roles] }),
    };

    if (existing !== null) {
      const reactivated = !existing.isActive;
      await this.prisma.db.user.update({
        where: { id: existing.id },
        data: {
          ...common,
          // A directory entry we can see is, by definition, not a leaver.
          isActive: true,
        },
      });
      if (reactivated) {
        this.logger.log(
          { userId: existing.id, samAccountName: directoryUser.samAccountName },
          'Reactivated a returning employee',
        );
      }
      return {
        userId: existing.id,
        created: false,
        reactivated,
        departmentUnmapped: department.unmapped,
        proratedGrant: null,
      };
    }

    // `whenCreated` is the AD account creation date, which is the closest thing the
    // directory has to a start date. Falling back to "now" for an entry without one
    // makes them a joiner today, which is the conservative reading.
    const joinedAt = directoryUser.createdAt ?? new Date();

    const created = await this.prisma.db.user.create({
      data: {
        ...common,
        joinedAt,
        isActive: true,
        locale: directoryUser.preferredLanguage === 'fa' ? 'fa' : this.config.company.defaultLocale,
        timezone: this.config.company.timezone,
        hasDirectoryPhoto: false,
        ...(options.roles === undefined ? {} : { roles: [...options.roles] }),
      },
      select: { id: true, departmentId: true, roles: true },
    });

    const grant = await this.grantProratedAllowance({
      userId: created.id,
      joinedAt,
      departmentId: created.departmentId,
      roles: created.roles,
    });

    this.logger.log(
      { userId: created.id, samAccountName: directoryUser.samAccountName, grant },
      'Provisioned a new employee',
    );

    return {
      userId: created.id,
      created: true,
      reactivated: false,
      departmentUnmapped: department.unmapped,
      proratedGrant: grant,
    };
  }

  private async findExisting(
    directoryUser: DirectoryUser,
  ): Promise<{ id: string; isActive: boolean } | null> {
    const byGuid = await this.prisma.db.user.findUnique({
      where: { ldapUid: directoryUser.objectGuid },
      select: { id: true, isActive: true },
    });
    if (byGuid !== null) return byGuid;

    const byName = await this.prisma.db.user.findFirst({
      where: { samAccountName: { equals: directoryUser.samAccountName, mode: 'insensitive' } },
      select: { id: true, isActive: true, ldapUid: true },
    });
    if (byName !== null) {
      this.logger.log(
        { userId: byName.id, from: byName.ldapUid, to: directoryUser.objectGuid },
        'Adopted a directory objectGUID for an existing account',
      );
      return { id: byName.id, isActive: byName.isActive };
    }

    return null;
  }

  /**
   * A joiner's allowance for the month they arrive in.
   *
   * Someone who starts on the 20th does not get a full month's giving budget — they
   * get the days they were here for. Without this a joiner arriving on the 31st has
   * the same allowance as a colleague who was here all month, which distorts the
   * "most generous" leaderboard for a month and is visibly unfair in the other
   * direction when the period closes and their unused coins expire.
   *
   * Idempotent by construction: `LedgerEntry` has a unique constraint on
   * `(userId, type, refType, refId)`, so a retried sync collides in the database
   * rather than minting a second grant.
   */
  async grantProratedAllowance(input: {
    userId: string;
    joinedAt: Date;
    departmentId: string | null;
    roles: readonly Role[];
  }): Promise<number | null> {
    const period = await this.prisma.db.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      select: { id: true, year: true, month: true },
    });
    if (period === null) {
      this.logger.warn({ userId: input.userId }, 'No open allowance period; joiner grant deferred');
      return null;
    }

    const fullAmount = await this.settings.allowanceFor({
      // A rejoiner can already carry a per-user override, and it is the most
      // specific tier — so it has to be consulted here too, not only on the
      // monthly grant.
      userId: input.userId,
      departmentId: input.departmentId,
      roles: input.roles,
    });

    const amount = proratedAllowance({
      fullAmount,
      joinedAt: input.joinedAt,
      periodYear: period.year,
      periodMonth: period.month,
      timeZone: this.config.company.timezone,
    });

    if (amount <= 0) return 0;

    await this.prisma.db.$transaction(async (tx) => {
      await tx.wallet.upsert({
        where: { userId_periodId: { userId: input.userId, periodId: period.id } },
        update: {},
        create: { userId: input.userId, periodId: period.id },
      });

      // Lock before reading the balance: the grant is written as
      // `balanceAfter = current + amount`, and that arithmetic has to be done
      // against a balance nobody else can move underneath it.
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "Wallet"
        WHERE "userId" = ${input.userId}::uuid AND "periodId" = ${period.id}::uuid
        FOR UPDATE
      `);

      const already = await tx.ledgerEntry.findFirst({
        where: {
          userId: input.userId,
          type: 'MONTHLY_GRANT',
          refType: 'AllowancePeriod',
          refId: period.id,
        },
        select: { id: true },
      });
      if (already !== null) return;

      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: input.userId, periodId: period.id } },
        select: { givingBalance: true },
      });

      await tx.ledgerEntry.create({
        data: {
          userId: input.userId,
          wallet: 'GIVING',
          type: 'MONTHLY_GRANT',
          delta: amount,
          balanceAfter: wallet.givingBalance + amount,
          refType: 'AllowancePeriod',
          refId: period.id,
          periodId: period.id,
          reason: 'Prorated allowance for a new joiner',
        },
      });

      await tx.wallet.update({
        where: { userId_periodId: { userId: input.userId, periodId: period.id } },
        data: { givingBalance: { increment: amount }, version: { increment: 1 } },
      });
    });

    return amount;
  }

  /**
   * Soft-deactivates leavers.
   *
   * Nothing is deleted and nothing is reassigned: the recognitions they sent and
   * received stay exactly where they are, attributed to them, and continue to appear
   * on the wall and in historical leaderboards. A recognition is a record of
   * something a person did for another person; that does not stop being true when
   * one of them changes employer.
   *
   * Their sessions are revoked in the same breath — an account that is no longer in
   * the directory must not keep spending an earned balance on a live access token.
   */
  async deactivate(userIds: readonly string[]): Promise<number> {
    if (userIds.length === 0) return 0;

    const result = await this.prisma.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: { in: [...userIds] }, isActive: true },
        data: { isActive: false, lastSyncedAt: new Date() },
      });
      await tx.refreshToken.updateMany({
        where: { userId: { in: [...userIds] }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return updated.count;
    });

    this.logger.log({ count: result }, 'Deactivated leavers');
    return result;
  }

  /** Second sync pass: `manager` is a DN, and the manager may be synced after us. */
  async resolveManagerLinks(): Promise<number> {
    const pending = await this.prisma.db.user.findMany({
      where: { managerDn: { not: null }, isActive: true },
      select: { id: true, managerDn: true, managerId: true },
    });
    if (pending.length === 0) return 0;

    const dns = [...new Set(pending.map((u) => u.managerDn).filter((dn): dn is string => dn !== null))];
    const managers = await this.prisma.db.user.findMany({
      where: { distinguishedName: { in: dns } },
      select: { id: true, distinguishedName: true },
    });
    const byDn = new Map(managers.map((m) => [m.distinguishedName.toLowerCase(), m.id]));

    let linked = 0;
    for (const user of pending) {
      const managerId = user.managerDn === null ? undefined : byDn.get(user.managerDn.toLowerCase());
      // A manager outside the synced set (a service account, or someone who has
      // left) leaves the link null rather than pointing at a stranger.
      const next = managerId ?? null;
      if (next === user.managerId) continue;
      // Self-management is possible in AD data and would break the reports tree.
      if (next === user.id) continue;
      await this.prisma.db.user.update({ where: { id: user.id }, data: { managerId: next } });
      linked++;
    }
    return linked;
  }
}
