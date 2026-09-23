/**
 * `/users`, `/tags` and `/leaderboard` — the reads every employee makes.
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 *
 * These four endpoints were called by the web app and served by nobody. The mock
 * client implemented them, so every screen that used them worked perfectly in
 * development and would have 404'd the moment `VITE_API_MODE=http` was set: the
 * recipient picker on the Give page, its label chips, "people you thanked
 * recently", and the whole Leaderboards screen — which appears in three of the
 * four panels.
 *
 * That is the same failure the forbidden-word list and the cheer button had:
 * a feature finished on one side of the wire and absent on the other. The fix
 * is the missing side, not a note in the README.
 */
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Principal } from '../auth/principal.service.js';
import { countedRecognitions, creditedTo } from '../recognitions/earned-total.js';
import { AppConfigService } from '../config/config.service.js';
import { toLeaderboardRange } from '@kudora/shared';

/**
 * The public shape of a person. Deliberately narrow: a display name, a face, a
 * job title and a team. No email, no manager, no identifiers anybody could use
 * to correlate this with the directory.
 */
const USER_SUMMARY = {
  id: true,
  samAccountName: true,
  displayName: true,
  avatarUrl: true,
  hasDirectoryPhoto: true,
  title: true,
  dept: { select: { id: true, slug: true, name: true } },
} as const;

interface UserRow {
  id: string;
  samAccountName: string;
  displayName: string;
  avatarUrl: string | null;
  hasDirectoryPhoto: boolean;
  title: string | null;
  dept: { id: string; slug: string; name: Prisma.JsonValue } | null;
}

function toSummary(row: UserRow) {
  return {
    id: row.id,
    samAccountName: row.samAccountName,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    hasDirectoryPhoto: row.hasDirectoryPhoto,
    title: row.title,
    department: row.dept,
  };
}

/**
 * People, and only people.
 *
 * `isServiceAccount` is excluded everywhere in this file. Of 140 enabled
 * directory entries only 72 are humans (ADR-0002); a picker that offers
 * HealthMailbox as a recognition recipient is not a search, it is a trap.
 *
 * `suspendedAt` is the administrator's own switch, separate from the directory's
 * `isActive` because sync overwrites that one on every run. Both are checked
 * together everywhere, which is the entire reason this constant exists rather
 * than each query spelling the condition out and one of them forgetting.
 */
const PEOPLE_ONLY = { isActive: true, isServiceAccount: false, suspendedAt: null } as const;

@ApiTags('directory')
@Controller()
export class PeopleController {
  constructor(
    private readonly prisma: PrismaService,
    /* For the Jalali month and year bounds — see `countedRecognitions`. */
    private readonly config: AppConfigService,
  ) {}

  /**
   * The company directory, and the recipient picker, and the colleague search —
   * one endpoint, because they are one question asked with different limits.
   *
   * Ordering is deliberate: an exact `sAMAccountName` match first (somebody who
   * typed a username means that person), then name matches, then everyone else
   * alphabetically. Without the first rule, searching "a.rezaei" ranks by
   * collation and puts the person you named third.
   */
  @Get('users')
  @ApiOperation({
    summary: 'Search or list colleagues',
    description:
      'Service accounts and deactivated people are never returned. With no query it lists everybody, which is what the directory screen uses.',
  })
  async list(
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('department') department?: string,
  ) {
    const term = (q ?? '').trim();
    const take = Math.min(Math.max(Number(limit) || 200, 1), 500);

    const rows = await this.prisma.db.user.findMany({
      where: {
        ...PEOPLE_ONLY,
        ...(department === undefined || department === '' ? {} : { dept: { slug: department } }),
        ...(term === ''
          ? {}
          : {
              OR: [
                { displayName: { contains: term, mode: 'insensitive' } },
                { samAccountName: { contains: term, mode: 'insensitive' } },
                { title: { contains: term, mode: 'insensitive' } },
              ],
            }),
      },
      select: USER_SUMMARY,
      orderBy: [{ displayName: 'asc' }],
      take,
    });

    if (term === '') return rows.map(toSummary);

    const lower = term.toLowerCase();
    const score = (row: UserRow): number => {
      if (row.samAccountName.toLowerCase() === lower) return 0;
      if (row.displayName.toLowerCase().startsWith(lower)) return 1;
      if (row.displayName.toLowerCase().includes(lower)) return 2;
      return 3;
    };
    return [...rows].sort((a, b) => score(a) - score(b) || a.displayName.localeCompare(b.displayName)).map(toSummary);
  }

  /**
   * People this person has thanked lately, newest first.
   *
   * Not "most thanked": the picker is a shortcut for the colleague you are
   * working with this week, and a frequency ranking would keep offering somebody
   * from a project that finished in spring.
   */
  @Get('users/recent-recipients')
  @ApiOperation({ summary: 'Colleagues I recently recognised' })
  async recentRecipients(@CurrentUser() principal: Principal) {
    const recent = await this.prisma.db.recognition.findMany({
      where: { senderId: principal.user.id, receiver: PEOPLE_ONLY },
      select: { receiver: { select: USER_SUMMARY } },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });

    const seen = new Set<string>();
    const out: ReturnType<typeof toSummary>[] = [];
    for (const row of recent) {
      if (seen.has(row.receiver.id)) continue;
      seen.add(row.receiver.id);
      out.push(toSummary(row.receiver));
      if (out.length === 8) break;
    }
    return out;
  }

  /**
   * The labels the composer offers.
   *
   * Active only, and available to every authenticated person — the admin
   * equivalent at `/admin/tags` returns retired ones too and is SUPER_ADMIN. An
   * employee needs the list to send anything at all, so gating it behind an
   * admin role made the compose box unusable in production while working
   * perfectly against the mock.
   */
  @Get('tags')
  @ApiOperation({ summary: 'Active recognition labels' })
  async tags() {
    return this.prisma.db.tag.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
    });
  }

  /**
   * Leaderboards.
   *
   * Computed live rather than read from a snapshot table: at 72 people this is
   * one grouped scan, and a materialised board that can disagree with the ledger
   * is a support conversation nobody wants. `LEADERBOARD_REBUILD_CRON` exists in
   * the configuration for the day that stops being true.
   *
   * People who opted out are absent entirely, not greyed out. `hideFromLeaderboard`
   * is a request not to be ranked publicly, and rendering somebody as a blank row
   * still tells the room they are in last place.
   */
  @Get('leaderboard')
  @ApiOperation({
    summary: 'Most appreciated and most generous',
    description:
      'Computed from the ledger at request time. Opted-out people and service accounts are absent, not hidden. `range` is `month`, `year` or `season` — the first two are JALALI, matching the allowance period, and an unrecognised value falls back to the season rather than being refused.',
  })
  async leaderboard(
    @Query('department') department?: string,
    @Query('range') range?: string,
  ) {
    const users = await this.prisma.db.user.findMany({
      where: { ...PEOPLE_ONLY, hideFromLeaderboard: false,
        ...(department === undefined || department === '' ? {} : { dept: { slug: department } }) },
      select: USER_SUMMARY,
    });
    if (users.length === 0) return [];

    const ids = users.map((u) => u.id);

    /*
     * The same exclusions and the same arithmetic the profile and the balances
     * card use — see `earned-total.ts`, which exists so the three figures people
     * compare cannot drift apart again. Only the WINDOW differs, and only here:
     * this is the one surface that offers a choice of one.
     *
     * An unrecognised `range` becomes the season rather than a 400. A board is a
     * read somebody arrives at from a link, and a stale bookmark should show the
     * default board, not an error page.
     */
    const counted = await countedRecognitions(this.prisma, {
      range: toLeaderboardRange(range),
      timeZone: this.config.company.timezone,
    });

    // One pass over the season's recognitions rather than a query per person.
    const recognitions = await this.prisma.db.recognition.findMany({
      where: {
        OR: [{ senderId: { in: ids } }, { receiverId: { in: ids } }],
        /*
         * EVERY recognition, private ones included. Asked for directly, and it
         * reverses what this query did for its whole life.
         *
         * The case for excluding them was that a rank moving on a private
         * message tells the room the message exists. The case against — and the
         * one that won — is that a private recognition PAYS: "private" is about
         * who can read the story, not about whether the coins are real. A board
         * that leaves them out ranks people by how public their colleagues chose
         * to be, and understates anyone whose team writes quietly.
         *
         * What it costs is real and small: the board shows TOTALS, never
         * messages or senders, so what an observer can infer is that somebody
         * was appreciated — which is the thing the board exists to say. Somebody
         * watching one person's number across two page loads could deduce that a
         * recognition happened, and nothing about it.
         *
         * This is also what makes the figure comparable to the wallet again,
         * which is where the question started.
         *
         * Withdrawn ones are NOT included, which this query was alone in getting
         * wrong: it carried no `deletedAt` filter at all, so a moderated
         * recognition would have kept its coins on the board after leaving every
         * other surface. `countedRecognitions` carries both rules now.
         */
        ...counted,
      },
      select: {
        senderId: true,
        receiverId: true,
        amount: true,
        /*
         * The tag multiplier's top-up, which this board was leaving out.
         *
         * The wallet is credited `amount + bonusAmount` (capped), and the board
         * summed `amount` alone — so somebody thanked with a ×1.25 label counted
         * the same as somebody thanked without one, and their leaderboard total
         * read lower than their own balance. That is the reported gap: 730 in
         * the card, 620 on the board.
         *
         * Counting the bonus is the point of having multipliers. A board that
         * ignores them says the label made no difference.
         */
        bonusAmount: true,
        /*
         * And what the pair cap took back out again.
         *
         * `amount + bonusAmount` is what the recognition was WORTH; it is not what
         * the receiver got once the per-colleague cap bit. Summing it put the board
         * back out of step with the balances card, in the opposite direction from
         * the gap above — the board now reading HIGHER than the wallet it is meant
         * to rank. Subtracting the forfeit is exactly `spendableAmount`, computed
         * from columns that are correct for rows written before that column existed.
         */
        forfeitedAmount: true,
        tags: { select: { tag: { select: { slug: true } } } },
      },
    });

    const earned = new Map<string, number>();
    const given = new Map<string, number>();
    const tagCounts = new Map<string, Map<string, number>>();

    for (const r of recognitions) {
      /*
       * Received counts the bonus; GIVEN does not.
       *
       * Not an inconsistency — the two measure different sides of the same
       * transaction. The receiver was appreciated to the tune of the full
       * credited value, multiplier included. The sender paid the face value and
       * the company pool paid the rest, so crediting them with the top-up would
       * rank them for generosity they did not fund.
       */
      earned.set(r.receiverId, (earned.get(r.receiverId) ?? 0) + creditedTo(r));
      given.set(r.senderId, (given.get(r.senderId) ?? 0) + r.amount);
      const mix = tagCounts.get(r.receiverId) ?? new Map<string, number>();
      for (const t of r.tags) mix.set(t.tag.slug, (mix.get(t.tag.slug) ?? 0) + 1);
      tagCounts.set(r.receiverId, mix);
    }

    return users
      .map((user) => {
        const counts = tagCounts.get(user.id) ?? new Map<string, number>();
        const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
        const tagMix: Record<string, number> = {};
        for (const [slug, n] of counts) tagMix[slug] = total === 0 ? 0 : n / total;
        return {
          user: toSummary(user),
          earned: earned.get(user.id) ?? 0,
          given: given.get(user.id) ?? 0,
          tagMix,
        };
      })
      .sort((a, b) => b.earned - a.earned || a.user.displayName.localeCompare(b.user.displayName))
      .map((row, index) => ({
        rank: index + 1,
        ...row,
        /**
         * Zero, honestly. Movement needs a previous snapshot to compare against
         * and there is no snapshot table yet — inventing a number here would put
         * a green arrow beside a rank that has never been measured twice.
         */
        delta: 0,
      }));
  }
}
