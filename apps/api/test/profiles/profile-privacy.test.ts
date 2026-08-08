import { beforeEach, describe, expect, it } from 'vitest';

import { ProfilesService } from '../../src/profiles/profiles.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * A profile is the one screen where one person's recognitions are shown to another,
 * so it is the most likely place for a private one to leak.
 *
 * The split being tested is the one the whole feature turns on:
 *
 *   THE TIMELINE is filtered — a private recognition appears only to the two people
 *   involved, and to an admin for moderation.
 *
 *   THE TOTALS are not — a private thank-you is real money and real appreciation.
 *   Excluding it would make somebody's own profile disagree with their wallet, and
 *   would tell a reader something true about a recognition they cannot see.
 */

const config = { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService;

function service(): ProfilesService {
  return new ProfilesService({ db: prisma } as unknown as PrismaService, config);
}

describe('whose recognitions show on a profile', () => {
  let profiles: ProfilesService;
  let subject: { id: string };
  let sender: { id: string };
  let stranger: { id: string };
  let privateId: string;
  let publicId: string;

  beforeEach(async () => {
    profiles = service();
    subject = await makeUser();
    sender = await makeUser();
    stranger = await makeUser();

    const tag = await prisma.tag.create({
      data: {
        slug: `t-${Date.now()}-${Math.random()}`,
        label: { en: 'Ownership', fa: 'مالکیت' },
        icon: 'flag',
        color: '#F2A93B',
      },
    });

    const priv = await prisma.recognition.create({
      data: {
        senderId: sender.id,
        receiverId: subject.id,
        amount: 25,
        spendableAmount: 25,
        message: 'A quiet thing you did that you would not want announced.',
        visibility: 'PRIVATE',
        tags: { create: [{ tagId: tag.id }] },
      },
    });
    privateId = priv.id;

    const pub = await prisma.recognition.create({
      data: {
        senderId: sender.id,
        receiverId: subject.id,
        amount: 50,
        spendableAmount: 50,
        message: 'Something worth saying out loud in front of everyone.',
        visibility: 'PUBLIC',
        tags: { create: [{ tagId: tag.id }] },
      },
    });
    publicId = pub.id;
  });

  const timelineIdsFor = async (viewerId: string, isAdmin = false): Promise<string[]> => {
    const profile = await profiles.profileOf(subject.id, { userId: viewerId, isAdmin });
    return profile.recognitions.map((r) => r.id);
  };

  it('HIDES A PRIVATE RECOGNITION FROM A THIRD PARTY', async () => {
    const ids = await timelineIdsFor(stranger.id);
    expect(ids).toContain(publicId);
    expect(ids).not.toContain(privateId);
  });

  it('shows it to the person it was about', async () => {
    expect(await timelineIdsFor(subject.id)).toContain(privateId);
  });

  it('shows it to the person who sent it', async () => {
    expect(await timelineIdsFor(sender.id)).toContain(privateId);
  });

  it('shows it to an admin, for moderation', async () => {
    expect(await timelineIdsFor(stranger.id, true)).toContain(privateId);
  });

  it('COUNTS IT IN THE TOTALS EVEN FOR A STRANGER — it is real money', async () => {
    // The deliberate asymmetry. Filtering the total would make this page disagree
    // with the wallet it describes, and the amount says nothing about the message.
    const profile = await profiles.profileOf(subject.id, {
      userId: stranger.id,
      isAdmin: false,
    });
    expect(profile.earned).toBe(75);
    expect(profile.milestones.recognitionsReceived).toBe(2);
  });

  it('counts it in the tag mix too, for the same reason', async () => {
    const profile = await profiles.profileOf(subject.id, { userId: stranger.id, isAdmin: false });
    expect(Object.values(profile.tagMix)[0]).toBe(2);
  });
});

describe('what a profile says about a person', () => {
  let profiles: ProfilesService;

  beforeEach(() => {
    profiles = service();
  });

  it('reports distinct colleagues, not just a total', async () => {
    // A more honest measure of reach: one enthusiastic friend does not make somebody
    // well-regarded, which is the same reason the pair cap exists.
    const subject = await makeUser();
    const a = await makeUser();
    const b = await makeUser();

    for (const [senderId, times] of [
      [a.id, 3],
      [b.id, 1],
    ] as const) {
      for (let i = 0; i < times; i++) {
        await prisma.recognition.create({
          data: {
            senderId,
            receiverId: subject.id,
            amount: 25,
            spendableAmount: 25,
            message: `Thank you number ${i} from a colleague who noticed.`,
          },
        });
      }
    }

    const profile = await profiles.profileOf(subject.id, { userId: subject.id, isAdmin: false });
    expect(profile.milestones.recognitionsReceived).toBe(4);
    expect(profile.milestones.distinctColleagues).toBe(2);
  });

  it('HIDES A BIRTHDAY FROM COLLEAGUES WHEN THE PERSON OPTED OUT', async () => {
    const subject = await makeUser();
    const stranger = await makeUser();
    await prisma.user.update({
      where: { id: subject.id },
      data: { birthday: new Date(Date.UTC(1990, 4, 12)), showBirthday: false },
    });

    const seenByOther = await profiles.profileOf(subject.id, {
      userId: stranger.id,
      isAdmin: false,
    });
    expect(seenByOther.user.birthday).toBeNull();

    // But they can still see their own — it is a fact about them, not a secret
    // from them, and they need to see what they have set.
    const seenBySelf = await profiles.profileOf(subject.id, {
      userId: subject.id,
      isAdmin: false,
    });
    expect(seenBySelf.user.birthday).not.toBeNull();
  });

  it("prefers an admin's corrected start date over the directory's", async () => {
    const subject = await makeUser();
    await prisma.user.update({
      where: { id: subject.id },
      data: {
        joinedAt: new Date('2024-01-01T00:00:00Z'),
        joinedAtOverride: new Date('2019-06-01T00:00:00Z'),
        joinedAtSource: 'ADMIN',
      },
    });

    const profile = await profiles.profileOf(subject.id, { userId: subject.id, isAdmin: false });
    expect(profile.user.joinedAt.toISOString()).toContain('2019-06-01');
    expect(profile.milestones.yearsOfService).toBeGreaterThanOrEqual(7);
  });

  it('HAS NO PROFILE FOR A SERVICE ACCOUNT', async () => {
    // "Café Counter has received 0 Kudos" is nonsense with a URL.
    const robot = await makeUser();
    await prisma.user.update({
      where: { id: robot.id },
      data: { isServiceAccount: true, hideFromLeaderboard: true },
    });

    await expect(
      profiles.profileOf(robot.id, { userId: robot.id, isAdmin: false }),
    ).rejects.toThrow(/no such person/i);
  });

  it('still has a profile for someone who has left', async () => {
    // Their history is still theirs, and the recognitions colleagues wrote about
    // them are still those colleagues' recognitions.
    const leaver = await makeUser();
    await prisma.user.update({ where: { id: leaver.id }, data: { isActive: false } });

    const profile = await profiles.profileOf(leaver.id, { userId: leaver.id, isAdmin: false });
    expect(profile.user.isActive).toBe(false);
  });

  it('returns a not-found for an id that is not a person at all', async () => {
    await expect(
      profiles.profileOf('019fd400-0000-7000-8000-0000000000ff', {
        userId: 'x',
        isAdmin: false,
      }),
    ).rejects.toThrow(/no such person/i);
  });
});
