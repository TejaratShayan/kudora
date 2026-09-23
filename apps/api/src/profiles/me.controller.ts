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
import { Controller, Get, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RECOGNITION_RULES, ANTI_TRADING_DEFAULTS, CURRENT_RELEASE, toJalali } from '@kudora/shared';

import { CurrentUser } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AppConfigService } from '../config/config.service.js';
import { earnedThisSeason, jalaliYearBounds } from '../recognitions/earned-total.js';
import type { Principal } from '../auth/principal.service.js';

const USER_SELECT = {
  id: true,
  samAccountName: true,
  displayName: true,
  avatarUrl: true,
  seenReleaseVersion: true,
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
    /* For the Jalali year bound on `spentThisYear`. */
    private readonly config: AppConfigService,
  ) {}

  /**
   * "I have read the release notes."
   *
   * A PATCH on the person rather than a dismissal stored in the browser: once
   * has to mean once per person, across their phone, a cleared cache and the
   * shared café machine.
   *
   * Idempotent and unconditional — writing the same release twice is a no-op,
   * and there is nothing to guard against a second dismissal of the same dialog.
   */
  @Patch('me/release-notes')
  @ApiOperation({ summary: 'Mark the current release notes as read' })
  async seenRelease(@CurrentUser() principal: Principal) {
    await this.prisma.db.user.update({
      where: { id: principal.user.id },
      data: { seenReleaseVersion: CURRENT_RELEASE },
    });
    return { release: CURRENT_RELEASE };
  }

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

    const [user, wallet, unreadNotifications, settings, earnedSeason, spentYear] = await Promise.all([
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
      /*
       * What the LEADERBOARD says this person has earned, on the bundle the
       * sidebar reads.
       *
       * The card's big figure is `earnedBalance`, which is a spendable balance
       * and cannot equal a season total: a celebration grant adds to it without
       * being a recognition, redeeming a reward takes from it, and the rollover
       * carries it into the next month. People compared it with their row on the
       * board anyway — it was labelled "earned" and sat one click away — and
       * reported the difference as a bug three times.
       *
       * So the card now shows both, and this is the one the board ranks on,
       * measured by the same function the board itself calls.
       */
      earnedThisSeason(this.prisma, principal.user.id),
      this.spentThisYear(principal.user.id),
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
              /**
               * Recognitions received this season, credited exactly as the
               * leaderboard credits them. NOT a wallet column and not spendable:
               * it is the figure beside the balance, so the two numbers somebody
               * compares are on the same card.
               */
              earnedThisSeason: earnedSeason,
              /**
               * Rewards requested this JALALI year, excluding the ones that were
               * rejected or withdrawn. See `spentThisYear` below for why this
               * moved off the client.
               */
              spentThisYear: spentYear,
            },
      period,
      unreadNotifications,
      settings,
      /*
       * Whether to open the "what's new" dialog, decided HERE rather than by
       * the client comparing strings.
       *
       * The server knows the release it is serving and what this person has been
       * shown; the client would have to be told both and then get the comparison
       * right. One boolean is also one thing to change when the rule changes —
       * showing notes only to people who existed before the release, say.
       */
      showReleaseNotes: user.seenReleaseVersion !== CURRENT_RELEASE,
      release: CURRENT_RELEASE,
    };
  }

  /**
   * The rules as they are RIGHT NOW, with the shared constants as fallbacks for
   * a key the Setting table has not been seeded with yet.
   */
  /**
   * What somebody spent on rewards this year — a figure the rewards page had
   * been computing on the client, and getting wrong twice over.
   *
   * It summed whatever `/redemptions/mine` returned, which is the latest FIFTY
   * requests with no date bound at all. So under a heading that said "this
   * year" it showed all-time spending, and for anybody past fifty requests it
   * silently stopped counting the oldest ones — an all-time figure that was not
   * even all of time.
   *
   * The year is JALALI, starting at Nowruz, like the leaderboard's year tab and
   * every other period in the product. Rejected and withdrawn requests are
   * excluded because their coins came back; everything else — waiting,
   * approved, fulfilled — is money that has left.
   */
  private async spentThisYear(userId: string): Promise<number> {
    const { opensAt, closesAt } = jalaliYearBounds(
      toJalali(new Date()).year,
      this.config.company.timezone,
    );
    const spent = await this.prisma.db.redemption.aggregate({
      where: {
        userId,
        status: { notIn: ['REJECTED', 'CANCELLED'] },
        createdAt: { gte: opensAt, lt: closesAt },
      },
      _sum: { cost: true },
    });
    return spent._sum.cost ?? 0;
  }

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
