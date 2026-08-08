/**
 * `/celebrations` — what the wall shows (feature 8).
 *
 * The read side of feature 7. It announces nothing that was not already paid for and
 * creates nothing: `CelebrationsService.runFor` moves the coins, this returns names.
 *
 * Open to every authenticated employee, because the whole point is that colleagues
 * see it. The privacy control is `showBirthday`, applied in the service — not a role
 * check here.
 */
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AppConfigService } from '../config/config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CelebrationsService } from './celebrations.service.js';

/** A colleague as a card needs them. Deliberately narrow — this is a public list. */
interface Celebrant {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  title: string | null;
}

interface CelebrationDay {
  /** Calendar date in company time, `YYYY-MM-DD`. Never a UTC instant. */
  date: string;
  birthdays: Celebrant[];
  anniversaries: Array<{ user: Celebrant; years: number }>;
}

@ApiTags('celebrations')
@Controller('celebrations')
export class CelebrationsController {
  constructor(
    private readonly celebrations: CelebrationsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Today's celebrations, and the next few days",
    description:
      'Dates are calendar dates in company time. People who opted out of having their birthday shown are absent entirely, including from their own view; their grant is still paid. Anniversaries are a work fact and are not opt-outable.',
  })
  async list(@Query('days') daysRaw?: string): Promise<{
    timezone: string;
    today: CelebrationDay;
    upcoming: CelebrationDay[];
  }> {
    // Clamped rather than validated-and-rejected: `?days=400` is a client bug, and
    // returning a sensible week beats a 400 on a rail that is decoration if it
    // fails. The cap is what stops it becoming 400 scans of the user table.
    const parsed = Number(daysRaw);
    const days = Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 14) : 7;

    const now = new Date();
    const raw = await this.celebrations.upcomingFrom(now, days);

    // One lookup for every name across the whole window, rather than one per day.
    const ids = new Set<string>();
    for (const day of raw) {
      for (const b of day.birthdays) ids.add(b.userId);
      for (const a of day.anniversaries) ids.add(a.userId);
    }

    const users = await this.prisma.db.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, displayName: true, avatarUrl: true, title: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));

    const shape = (day: (typeof raw)[number]): CelebrationDay => ({
      date: day.date,
      birthdays: day.birthdays
        .map((b) => byId.get(b.userId))
        .filter((u): u is Celebrant => u !== undefined),
      anniversaries: day.anniversaries.flatMap((a) => {
        const user = byId.get(a.userId);
        return user === undefined ? [] : [{ user, years: a.years }];
      }),
    });

    const [today, ...rest] = raw;

    return {
      // The client formats dates; it cannot do that correctly without knowing which
      // zone "today" was decided in.
      timezone: this.config.company.timezone,
      today: today === undefined ? { date: '', birthdays: [], anniversaries: [] } : shape(today),
      // Days with nothing on them are dropped: the rail lists occasions, not dates.
      upcoming: rest
        .map(shape)
        .filter((d) => d.birthdays.length > 0 || d.anniversaries.length > 0),
    };
  }
}
