import { describe, expect, it } from 'vitest';

import { PeopleController } from '../../src/directory/people.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { Principal } from '../../src/auth/principal.service.js';

/**
 * `/users`, `/tags` and `/leaderboard`.
 *
 * These four endpoints were called by the web app and served by nobody: the mock
 * implemented them, so the recipient picker, the label chips, recent recipients
 * and the entire Leaderboards screen worked in development and would have 404'd
 * in production. The tests are written against the real database because the
 * interesting parts are all query behaviour — who is excluded, and in what order.
 */

const controller = (): PeopleController =>
  new PeopleController({ db: prisma } as unknown as PrismaService, { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService);

const asPrincipal = (id: string): Principal =>
  ({ user: { id } }) as unknown as Principal;

async function makePerson(over: {
  displayName?: string;
  samAccountName?: string;
  title?: string;
  isServiceAccount?: boolean;
  hideFromLeaderboard?: boolean;
  isActive?: boolean;
}): Promise<{ id: string }> {
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  return prisma.user.create({
    data: {
      ldapUid: `guid-${tag}`,
      samAccountName: over.samAccountName ?? `person.${tag}`,
      distinguishedName: `uid=person.${tag},ou=people,dc=kudora,dc=test`,
      email: `person.${tag}@example.invalid`,
      userPrincipalName: `person.${tag}@example.invalid`,
      displayName: over.displayName ?? `Person ${tag}`,
      title: over.title ?? null,
      joinedAt: new Date('2026-01-01T00:00:00Z'),
      isServiceAccount: over.isServiceAccount ?? false,
      // A CHECK constraint enforces this: a service account is never rankable.
      // The database refused the fixture that ignored it, which is the constraint
      // doing exactly its job.
      hideFromLeaderboard:
        over.hideFromLeaderboard ?? (over.isServiceAccount === true ? true : false),
      isActive: over.isActive ?? true,
    },
    select: { id: true },
  });
}

describe('GET /users', () => {
  it('NEVER OFFERS A SERVICE ACCOUNT AS A COLLEAGUE', async () => {
    await makePerson({ displayName: 'Real Person' });
    await makePerson({ displayName: 'Real Mailbox Service', isServiceAccount: true });

    const rows = await controller().list('real');

    // Of 140 enabled directory entries only 72 are humans (ADR-0002). A picker
    // that offers HealthMailbox as a recognition recipient is not a search.
    expect(rows.map((r) => r.displayName)).toEqual(['Real Person']);
  });

  it('LEAVES OUT PEOPLE WHO HAVE LEFT', async () => {
    await makePerson({ displayName: 'Former Colleague', isActive: false });

    expect(await controller().list('former')).toEqual([]);
  });

  it('RANKS AN EXACT USERNAME ABOVE AN ALPHABETICAL MATCH', async () => {
    await makePerson({ displayName: 'Aaaa Someone', samAccountName: 'aaaa.someone' });
    await makePerson({ displayName: 'Zahra Rezaei', samAccountName: 'a.rezaei' });

    const rows = await controller().list('a.rezaei');

    // Somebody who types a username means that person. Collation order would put
    // them third and the picker would look broken.
    expect(rows[0]?.displayName).toBe('Zahra Rezaei');
  });

  it('MATCHES ON JOB TITLE TOO', async () => {
    await makePerson({ displayName: 'Nima Shafiei', title: 'Backend Engineer' });

    const rows = await controller().list('backend');
    expect(rows.map((r) => r.displayName)).toContain('Nima Shafiei');
  });

  it('LISTS EVERYBODY WHEN NOTHING IS TYPED', async () => {
    await makePerson({ displayName: 'One' });
    await makePerson({ displayName: 'Two' });

    // The directory screen is the same endpoint with no query — a separate
    // "list everyone" path would be a second place for the exclusions to drift.
    expect((await controller().list()).length).toBe(2);
  });

  it('CARRIES THE AVATAR URL, SO AN UPLOADED PHOTO FOLLOWS THE PERSON', async () => {
    const person = await makePerson({ displayName: 'Has A Photo' });
    await prisma.user.update({
      where: { id: person.id },
      data: { avatarUrl: `/api/v1/users/${person.id}/avatar?v=1`, avatarSource: 'UPLOAD' },
    });

    const [row] = await controller().list('photo');
    expect(row?.avatarUrl).toContain('/avatar?v=1');
  });
});

describe('GET /users/recent-recipients', () => {
  it('IS NEWEST FIRST, DEDUPED, AND EXCLUDES NOBODY TWICE', async () => {
    const sender = await makeUser();
    const older = await makePerson({ displayName: 'Thanked Long Ago' });
    const newer = await makePerson({ displayName: 'Thanked Just Now' });

    const tag = await prisma.tag.create({
      data: { slug: `t-${Date.now()}`, label: { en: 'T', fa: 'ت' }, icon: '★', color: '#2f8f6b' },
    });
    const send = async (receiverId: string, at: Date): Promise<void> => {
      await prisma.recognition.create({
        data: {
          senderId: sender.id,
          receiverId,
          amount: 10,
          message: 'Thank you for the help this week, it made a difference.',
          createdAt: at,
          tags: { create: [{ tagId: tag.id }] },
        },
      });
    };

    await send(older.id, new Date('2026-01-01T09:00:00Z'));
    await send(newer.id, new Date('2026-08-01T09:00:00Z'));
    // Thanked twice: must appear once, at its most recent position.
    await send(older.id, new Date('2026-08-02T09:00:00Z'));

    const rows = await controller().recentRecipients(asPrincipal(sender.id));

    expect(rows.map((r) => r.displayName)).toEqual(['Thanked Long Ago', 'Thanked Just Now']);
  });
});

describe('GET /tags', () => {
  it('OFFERS ACTIVE LABELS ONLY, IN THE ADMIN’S ORDER', async () => {
    await prisma.tag.create({
      data: { slug: 'second', label: { en: 'B', fa: 'ب' }, icon: '★', color: '#2f8f6b', sortOrder: 2 },
    });
    await prisma.tag.create({
      data: { slug: 'first', label: { en: 'A', fa: 'الف' }, icon: '★', color: '#2f8f6b', sortOrder: 1 },
    });
    await prisma.tag.create({
      data: {
        slug: 'retired',
        label: { en: 'C', fa: 'پ' },
        icon: '★',
        color: '#2f8f6b',
        sortOrder: 0,
        isActive: false,
      },
    });

    const tags = await controller().tags();

    // A retired label must not be offerable — and the order is the one an admin
    // set, not the one Postgres happened to return.
    expect(tags.map((t) => t.slug)).toEqual(['first', 'second']);
  });
});

describe('GET /leaderboard', () => {
  async function board() {
    const top = await makePerson({ displayName: 'Most Appreciated' });
    const middle = await makePerson({ displayName: 'Middling' });
    const hidden = await makePerson({ displayName: 'Opted Out', hideFromLeaderboard: true });
    const tag = await prisma.tag.create({
      data: { slug: `lb-${Date.now()}`, label: { en: 'T', fa: 'ت' }, icon: '★', color: '#2f8f6b' },
    });

    const give = async (senderId: string, receiverId: string, amount: number): Promise<void> => {
      await prisma.recognition.create({
        data: {
          senderId,
          receiverId,
          amount,
          message: 'Consistently helpful across the whole of this quarter, thank you.',
          tags: { create: [{ tagId: tag.id }] },
        },
      });
    };

    await give(middle.id, top.id, 100);
    await give(top.id, middle.id, 40);
    await give(middle.id, hidden.id, 500);

    return { top, middle, hidden };
  }

  it('RANKS BY WHAT WAS EARNED', async () => {
    const { top, middle } = await board();

    const rows = await controller().leaderboard();

    expect(rows[0]?.user.id).toBe(top.id);
    expect(rows[0]?.earned).toBe(100);
    expect(rows[0]?.rank).toBe(1);
    expect(rows[1]?.user.id).toBe(middle.id);
    expect(rows[1]?.given).toBe(600);
  });

  it('OMITS SOMEBODY WHO OPTED OUT ENTIRELY', async () => {
    const { hidden } = await board();

    const rows = await controller().leaderboard();

    // Absent, not greyed out. Rendering an opted-out person as a blank row still
    // tells the room they are in last place — and this one earned the most.
    expect(rows.some((r) => r.user.id === hidden.id)).toBe(false);
  });

  it('REPORTS A TAG MIX THAT SUMS TO ONE', async () => {
    await board();

    const rows = await controller().leaderboard();
    const mix = rows[0]?.tagMix ?? {};
    const total = Object.values(mix).reduce((sum, n) => sum + n, 0);
    expect(total).toBeCloseTo(1, 5);
  });

  it('DOES NOT INVENT A MOVEMENT IT HAS NEVER MEASURED', async () => {
    await board();

    // There is no snapshot table to compare against, so delta is honestly zero
    // rather than a green arrow beside a rank measured once.
    expect((await controller().leaderboard()).every((r) => r.delta === 0)).toBe(true);
  });

  /**
   * REVERSED on 2026-09-20, by decision rather than by fix.
   *
   * This asserted that a private recognition never moved a rank, on the
   * reasoning that a board is a public surface. The reasoning that replaced it:
   * a private recognition PAYS — "private" is about who can read the story, not
   * about whether the coins are real — so leaving them out ranked people by how
   * public their colleagues chose to be, and understated anyone whose team
   * writes quietly. It was also why the board and the wallet disagreed, which
   * is the question this started as.
   *
   * What is given up is small and worth naming: somebody watching one person's
   * total across two page loads can deduce that a recognition happened. The
   * board shows totals and never a message or a sender, so that is all they
   * learn. Every other surface — the wall, search, a third party's profile —
   * still hides private recognitions completely, and the tests above still say
   * so.
   */
  it('COUNTS PRIVATE RECOGNITIONS, BECAUSE THEY PAY', async () => {
    const giver = await makePerson({ displayName: 'Quiet Giver' });
    const receiver = await makePerson({ displayName: 'Quiet Receiver' });
    const tag = await prisma.tag.create({
      data: { slug: `p-${Date.now()}`, label: { en: 'T', fa: 'ت' }, icon: '★', color: '#2f8f6b' },
    });
    await prisma.recognition.create({
      data: {
        senderId: giver.id,
        receiverId: receiver.id,
        amount: 90,
        message: 'A private thank you that still pays, and still counts toward a rank.',
        visibility: 'PRIVATE',
        tags: { create: [{ tagId: tag.id }] },
      },
    });

    const rows = await controller().leaderboard();
    expect(rows.find((r) => r.user.id === receiver.id)?.earned).toBe(90);
  });
});
