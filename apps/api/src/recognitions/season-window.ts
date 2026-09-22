import type { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The window every "this season" figure is measured over.
 *
 * ── Why this is a shared function and not two queries ────────────────────────
 *
 * There were two screens promising a season and neither applying one. The
 * leaderboard is headed "This season" and summed every recognition ever sent;
 * the profile says "Received this season" under a number that was also all-time.
 * Reported as a bug from the other direction — a wallet and a board that
 * disagreed — because a person's own profile figure and their row on the board
 * are the two numbers somebody naturally compares.
 *
 * Written once so they cannot drift apart again. Two independent date bounds is
 * the same class of fault as two independent visibility rules, and this codebase
 * has now paid for that twice.
 *
 * ── No season means no bound ─────────────────────────────────────────────────
 *
 * A deployment that has not created a Season gets the all-time figures it
 * already had, on both surfaces, rather than a guess at when a season would
 * have started. The headings overstate in that case, which is a copy problem
 * rather than a maths one, and inventing a window would be a maths one.
 */
export async function seasonWindow(
  prisma: PrismaService,
): Promise<Prisma.RecognitionWhereInput> {
  const season = await prisma.db.season.findFirst({
    where: { isActive: true },
    select: { startsAt: true, endsAt: true },
  });

  if (season === null) return {};
  return { createdAt: { gte: season.startsAt, lt: season.endsAt } };
}
