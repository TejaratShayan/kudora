/**
 * `GET /me` — everything the app shell needs to render its first frame.
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 *
 * The web client has called `/me` since it was written and nothing served it.
 * `/auth/me` exists and returns the user ALONE, which is a different question:
 * this one answers "who am I, what can I spend, which period is open, how many
 * notifications are waiting, and what are the rules today". Without it the shell
 * has no wallet to show and no bounds for the compose box, so the deployment
 * answered its very first authenticated request with 404.
 *
 * ── One request, not five ────────────────────────────────────────────────────
 *
 * It is a bundle rather than five endpoints because the shell needs all of it
 * before it can draw anything, and five round trips on a cold load is five
 * chances to render a header with no balance in it.
 *
 * ── The settings are the EFFECTIVE ones ──────────────────────────────────────
 *
 * Read from the Setting table, never from the shared constants. The constants
 * bootstrap the table on first run and are wrong the moment an administrator
 * changes a rule — a compose box validating against them would refuse a send
 * the server would have accepted, or accept one it refuses.
 */
import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RECOGNITION_RULES, ANTI_TRADING_DEFAULTS } from '@kudora/shared';

import { CurrentUser } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Principal } from '../auth/principal.service.js';

const USER_SELECT = {
  id: true,
  samAccountName: true,
  displayName: true,
  avatarUrl: true,
  hasDirectoryPhoto: true,
  title: true,
  email: true,
  roles: true,
  managerId: true,
  joinedAt: true,
  joinedAtOverride: true,
  birthday: true,
  birthdayOverride: true,
  locale: true,
  timezone: true,
  hideFromLeaderboard: true,
  isActive: true,
  dept: { select: { id: true, slug: true, name: true } },
} as const;

@ApiTags('profiles')
@Controller()
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  @Get('me')
  @ApiOperation({
    summary: 'The signed-in user, their wallet, the open period and the effective rules',
    description:
      'The app shell reads this once on load. `/auth/me` is a different, narrower endpoint that answers identity only.',
  })
  async me(@CurrentUser() principal: Principal) {
    const period = await this.prisma.db.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      orderBy: { opensAt: 'desc' },
    });

    const [user, wallet, unreadNotifications, settings] = await Promise.all([
      this.prisma.db.user.findUniqueOrThrow({
        where: { id: principal.user.id },
        select: USER_SELECT,
      }),
      /*
       * findFirst, not upsert. A GET must not write: the wallet is created when
       * the period grant runs or on the first coin movement, and somebody who
       * loads the app before either has simply not been granted yet. Inventing
       * a row here would put an empty wallet in the ledger's way.
       */
      period === null
        ? null
        : this.prisma.db.wallet.findUnique({
            where: { userId_periodId: { userId: principal.user.id, periodId: period.id } },
          }),
      this.prisma.db.notification.count({
        where: { userId: principal.user.id, readAt: null },
      }),
      this.effectiveSettings(),
    ]);

    const grantedThisPeriod =
      period === null || wallet === null
        ? 0
        : ((
            await this.prisma.db.ledgerEntry.aggregate({
              where: {
                userId: principal.user.id,
                type: { in: ['MONTHLY_GRANT', 'ADMIN_ADJUST'] },
                refType: 'AllowancePeriod',
                refId: period.id,
              },
              _sum: { delta: true },
            })
          )._sum.delta ?? 0);

    return {
      user: {
        id: user.id,
        samAccountName: user.samAccountName,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        hasDirectoryPhoto: user.hasDirectoryPhoto,
        title: user.title,
        department: user.dept,
        email: user.email,
        // The principal's roles, not the column: PrincipalService resolves group
        // mappings and overrides, and the raw column is only half the answer.
        roles: principal.user.roles,
        managerId: user.managerId,
        // The override wins where an administrator has corrected the directory —
        // the same precedence the profile and celebrations screens use.
        joinedAt: user.joinedAtOverride ?? user.joinedAt,
        birthday: user.birthdayOverride ?? user.birthday,
        locale: user.locale,
        timezone: user.timezone,
        hideFromLeaderboard: user.hideFromLeaderboard,
        isActive: user.isActive,
      },
      wallet:
        wallet === null
          ? null
          : {
              ...wallet,
              /*
               * What this person was GRANTED for the period, which the card
               * needs and could not previously get.
               *
               * BalanceCard derived "given this month" as
               * `max(period.defaultAmount, givingBalance) - givingBalance`,
               * using the period default as a stand-in for the personal
               * allowance. For anybody on a role or department rule the
               * allowance is higher than the default, the max picks the current
               * balance, and the subtraction is zero — so the figure read 0 for
               * every administrator and every team lead, always.
               *
               * The ledger already knows the real number. ADMIN_ADJUST is summed
               * with it because a corrected allowance is part of what was
               * granted, not a separate event.
               */
              granted: grantedThisPeriod,
            },
      period,
      unreadNotifications,
      settings,
    };
  }

  /**
   * The rules as they are RIGHT NOW, with the shared constants as fallbacks for
   * a key the Setting table has not been seeded with yet.
   */
  private async effectiveSettings() {
    const [minAmount, maxAmount, messageMinLength, messageMaxLength, maxTags, pairSpendableCapPerSeason] =
      await Promise.all([
        this.settings.getInt('recognition.minAmount', RECOGNITION_RULES.minAmount),
        this.settings.getInt('recognition.maxAmount', RECOGNITION_RULES.maxAmount),
        this.settings.getInt('recognition.messageMinLength', RECOGNITION_RULES.messageMinLength),
        this.settings.getInt('recognition.messageMaxLength', RECOGNITION_RULES.messageMaxLength),
        this.settings.getInt('recognition.maxTags', RECOGNITION_RULES.maxTags),
        this.settings.getInt(
          'antiTrading.pairSpendableCapPerSeason',
          ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
        ),
      ]);

    return {
      minAmount,
      maxAmount,
      messageMinLength,
      messageMaxLength,
      /*
       * Constants, because neither has a Setting key. `minTags` is a product
       * decision rather than a dial — a recognition with no label cannot be
       * categorised — and `coinDenomination` is in the client's type but read by
       * nothing in the UI. Served so the contract is satisfied; give it a
       * registry key on the day something actually reads it.
       */
      minTags: RECOGNITION_RULES.minTags,
      maxTags,
      coinDenomination: 25,
      pairSpendableCapPerSeason,
    };
  }
}
