/**
 * Reading the audit trail.
 *
 * ── Why this file exists ─────────────────────────────────────────────────────
 *
 * `AuditLog` has been written to since the first commit — every login, every
 * role change, every allowance edit, every payout, every suspension. Nothing has
 * ever read it. A trail nobody can read is a table that costs writes and answers
 * no questions, which is the same shape of bug as the notification rows nothing
 * displayed and the override columns nothing wrote.
 *
 * ── Who may read it ──────────────────────────────────────────────────────────
 *
 * SUPER_ADMIN only, and that is not caution for its own sake. The rows carry IP
 * addresses, user agents, and the usernames typed at failed sign-ins — including
 * usernames that belong to nobody, which is exactly the interesting case and
 * also exactly the case that must not be browsable by everyone with an admin
 * badge. HR_ADMIN can see who is suspended; it cannot see who tried to sign in
 * as somebody else at 03:00.
 *
 * Sensitive values are already truncated by the writers rather than here — the
 * bank change records the last four digits in both directions, so the trail
 * never held the full account number to begin with. Redacting on read would have
 * left the real number sitting in the table.
 *
 * ── Paging ───────────────────────────────────────────────────────────────────
 *
 * Keyset, on the primary key, descending. `AuditLog.id` is a uuidv7, which is
 * byte-ordered by time, so the primary key IS the chronological index: newest
 * first is a backwards scan of an index that already exists, and paging never
 * gets slower as the table grows. OFFSET paging over the fastest-growing table
 * in the product would degrade exactly when somebody needs it during an
 * incident, and a second index on `createdAt` would be a duplicate of the
 * primary key paid for on every failed login.
 *
 * That property is load-bearing, so `audit-read.test.ts` asserts the returned
 * order matches `createdAt` — swapping the default to a v4 uuid would otherwise
 * scramble the trail silently.
 */
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AUDIT_ACTION_LIST } from './audit.service.js';
import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Roles } from '../auth/auth.decorators.js';

/** Rows per page. Enough to fill a screen twice; small enough to stay cheap. */
const PAGE = 50;
const MAX_PAGE = 200;

const ACTOR_SELECT = { id: true, displayName: true, avatarUrl: true } as const;

const ROW_SELECT = {
  id: true,
  action: true,
  entityType: true,
  entityId: true,
  actorId: true,
  onBehalfOfId: true,
  before: true,
  after: true,
  ip: true,
  userAgent: true,
  createdAt: true,
  actor: { select: ACTOR_SELECT },
} as const;

/**
 * Entity types whose rows carry a stable human-readable handle, and which column
 * holds it.
 *
 * An audit line reading "suspended 019287d3-…" is technically complete and
 * practically useless. Names are resolved in one batched query per type present
 * on the page — at most five small `IN` lookups for fifty rows — rather than a
 * join per row or a name column duplicated into the log at write time. A name
 * copied into the log would also freeze at the value it had that day, which is
 * arguably more correct for an audit trail but reads as a bug when somebody's
 * display name has since been fixed.
 *
 * `slug` rather than the localised `name`/`title` JSON on purpose: a trail read
 * during an incident should not change wording with the reader's language.
 */
const LABELLED = ['User', 'Vendor', 'Reward', 'Tag', 'Survey'] as const;
type Labelled = (typeof LABELLED)[number];

function isLabelled(type: string): type is Labelled {
  return (LABELLED as readonly string[]).includes(type);
}

/** Every action the code can write, grouped by the prefix it already carries. */
const KNOWN_ACTIONS = AUDIT_ACTION_LIST;

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

@ApiTags('admin')
@Controller('admin/audit')
@Roles('SUPER_ADMIN')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The filter vocabulary, from the constant rather than from the table.
   *
   * `SELECT DISTINCT action` would be a full scan of the largest table to
   * populate a dropdown, and it would also omit any action that has never
   * happened yet — so the filter for "payout rejected" would not exist until the
   * first rejection, which is the day you want it.
   */
  @Get('actions')
  @ApiOperation({ summary: 'Every action the system can record, for the filter' })
  actions() {
    const groups = new Map<string, string[]>();
    for (const action of KNOWN_ACTIONS) {
      const group = action.split('.')[0] ?? 'other';
      groups.set(group, [...(groups.get(group) ?? []), action]);
    }
    return [...groups.entries()]
      .map(([group, actions]) => ({ group, actions: [...actions].sort() }))
      .sort((a, b) => a.group.localeCompare(b.group));
  }

  /**
   * The trail, newest first.
   *
   * `action` accepts an exact action or a prefix ending in a dot — `admin.` is
   * "everything an administrator did", `auth.` is the sign-in story. Both map
   * onto the `[action, createdAt]` index; a free-text contains search would not,
   * and would invite `%` patterns that scan the table.
   */
  @Get()
  @ApiOperation({
    summary: 'The change log',
    description:
      'Newest first, keyset-paged. Filter by action or action prefix, by actor, by entity, and by date range.',
  })
  async list(
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    const take = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);

    if (actorId !== undefined && actorId !== '' && !isUuid(actorId)) {
      throw new AppException('VALIDATION_FAILED', 'actorId must be a uuid.');
    }
    if (cursor !== undefined && cursor !== '' && !isUuid(cursor)) {
      throw new AppException('VALIDATION_FAILED', 'cursor must be a uuid.');
    }

    const createdAt = dateRange(from, to);

    const rows = await this.prisma.db.auditLog.findMany({
      where: {
        ...(action === undefined || action === ''
          ? {}
          : action.endsWith('.')
            ? { action: { startsWith: action } }
            : { action }),
        ...(actorId === undefined || actorId === '' ? {} : { actorId }),
        ...(entityType === undefined || entityType === '' ? {} : { entityType }),
        ...(entityId === undefined || entityId === '' ? {} : { entityId }),
        ...(createdAt === null ? {} : { createdAt }),
      },
      select: ROW_SELECT,
      // See the note at the top of the file: uuidv7 makes this chronological.
      orderBy: { id: 'desc' },
      take: take + 1,
      ...(cursor === undefined || cursor === '' ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    // One extra row was fetched purely to answer "is there more" without a
    // second COUNT over a growing table.
    const page = rows.slice(0, take);
    return {
      rows: await this.decorate(page),
      nextCursor: rows.length > take ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /**
   * Everything that ever happened to one thing.
   *
   * This is the question an audit trail is actually asked — not "what happened
   * on Tuesday" but "why does this supplier's balance look like that". It rides
   * the `[entityType, entityId]` index, so it stays cheap however long the
   * global trail gets.
   */
  @Get('entity/:type/:id')
  @ApiOperation({ summary: 'The history of a single record' })
  async entity(@Param('type') type: string, @Param('id') id: string, @Query('limit') limit?: string) {
    const take = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);
    const rows = await this.prisma.db.auditLog.findMany({
      where: { entityType: type, entityId: id },
      select: ROW_SELECT,
      orderBy: { id: 'desc' },
      take,
    });
    return { rows: await this.decorate(rows), nextCursor: null };
  }

  /**
   * Attaches a readable label to each row's subject.
   *
   * Batched by type: the ids on the page are grouped, one `IN` query per type,
   * and rows whose subject has since been deleted simply keep their id. A
   * missing name is not an error — the whole point of an audit trail is that it
   * outlives what it describes.
   */
  private async decorate<T extends { entityType: string; entityId: string | null }>(rows: T[]) {
    const wanted = new Map<Labelled, Set<string>>();
    for (const row of rows) {
      if (row.entityId === null || !isLabelled(row.entityType)) continue;
      // Some actions record a natural key rather than a uuid — a setting key, a
      // period. Those are already readable and must not reach a uuid column.
      if (!isUuid(row.entityId)) continue;
      const set = wanted.get(row.entityType) ?? new Set<string>();
      set.add(row.entityId);
      wanted.set(row.entityType, set);
    }

    const labels = new Map<string, string>();
    const remember = (type: Labelled, found: { id: string; label: string }[]): void => {
      for (const row of found) labels.set(`${type}:${row.id}`, row.label);
    };

    // Five explicit branches rather than one dynamic delegate lookup: Prisma's
    // per-model argument types do not unify, and the version that compiles is a
    // double cast through `unknown` that would keep compiling after a column was
    // renamed out from under it.
    await Promise.all(
      [...wanted.entries()].map(async ([type, set]) => {
        const ids = [...set];
        const where = { id: { in: ids } };
        switch (type) {
          case 'User': {
            const found = await this.prisma.db.user.findMany({
              where,
              select: { id: true, displayName: true },
            });
            remember(type, found.map((r) => ({ id: r.id, label: r.displayName })));
            return;
          }
          case 'Vendor': {
            const found = await this.prisma.db.vendor.findMany({ where, select: { id: true, slug: true } });
            remember(type, found.map((r) => ({ id: r.id, label: r.slug })));
            return;
          }
          case 'Reward': {
            const found = await this.prisma.db.reward.findMany({ where, select: { id: true, slug: true } });
            remember(type, found.map((r) => ({ id: r.id, label: r.slug })));
            return;
          }
          case 'Tag': {
            const found = await this.prisma.db.tag.findMany({ where, select: { id: true, slug: true } });
            remember(type, found.map((r) => ({ id: r.id, label: r.slug })));
            return;
          }
          case 'Survey': {
            const found = await this.prisma.db.survey.findMany({ where, select: { id: true, slug: true } });
            remember(type, found.map((r) => ({ id: r.id, label: r.slug })));
            return;
          }
        }
      }),
    );

    return rows.map((row) => ({
      ...row,
      entityLabel: row.entityId === null ? null : (labels.get(`${row.entityType}:${row.entityId}`) ?? null),
    }));
  }
}

/**
 * A day-precision range, inclusive at both ends.
 *
 * `to` is pushed to the end of its day: an administrator filtering "up to the
 * 12th" means the whole of the 12th, and a naive parse would silently exclude
 * everything that happened after midnight — which is all of it.
 */
function dateRange(from?: string, to?: string): { gte?: Date; lte?: Date } | null {
  const parse = (value: string | undefined, endOfDay: boolean): Date | undefined => {
    if (value === undefined || value === '') return undefined;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const parsed = new Date(day ? `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : value);
    if (Number.isNaN(parsed.getTime())) {
      throw new AppException('VALIDATION_FAILED', 'Dates must be ISO days or timestamps.');
    }
    return parsed;
  };

  const gte = parse(from, false);
  const lte = parse(to, true);
  if (gte === undefined && lte === undefined) return null;
  if (gte !== undefined && lte !== undefined && gte > lte) {
    throw new AppException('VALIDATION_FAILED', 'The range starts after it ends.');
  }
  return { ...(gte === undefined ? {} : { gte }), ...(lte === undefined ? {} : { lte }) };
}
