import { describe, expect, it } from 'vitest';

import { RecognitionsController } from '../../src/recognitions/recognitions.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { Principal } from '../../src/auth/principal.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { RecognitionsService } from '../../src/recognitions/recognitions.service.js';

/**
 * "My team" and "Mentions of me" both served the company wall.
 *
 * The client has sent `scope` on every feed request since the filter row was
 * built, and the route never declared the parameter — so the buttons changed
 * which one looked pressed and nothing else. `tag` was in the same position.
 */

const asPrincipal = (id: string): Principal =>
  ({ user: { id, roles: ['EMPLOYEE'] } }) as unknown as Principal;

const controller = (): RecognitionsController =>
  new RecognitionsController(
    {} as unknown as RecognitionsService,
    { db: prisma } as unknown as PrismaService,
  );

let counter = 0;
async function makeDepartment(): Promise<string> {
  const slug = `feed-dept-${process.pid}-${++counter}`;
  const row = await prisma.department.create({
    data: { slug, name: { en: slug, fa: slug } },
    select: { id: true },
  });
  return row.id;
}

async function recognition(sender: string, receiver: string): Promise<string> {
  const row = await prisma.recognition.create({
    data: {
      senderId: sender,
      receiverId: receiver,
      amount: 25,
      spendableAmount: 25,
      message: 'Something specific and true about what they actually did here.',
      visibility: 'PUBLIC',
    },
    select: { id: true },
  });
  return row.id;
}

describe('feed scopes', () => {
  it('MENTIONS shows only recognitions the viewer is part of', async () => {
    const me = await makeUser();
    const other = await makeUser();
    const stranger = await makeUser();

    const mine = await recognition(other.id, me.id);
    const theirs = await recognition(other.id, stranger.id);

    const page = await controller().feed(asPrincipal(me.id), undefined, '50', 'mentions');
    const ids = page.items.map((item) => item.id);

    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
  });

  it('TEAM shows the viewer’s department and not the rest of the company', async () => {
    const department = await makeDepartment();
    const me = await makeUser();
    const colleague = await makeUser();
    const outsider = await makeUser();

    for (const id of [me.id, colleague.id]) {
      await prisma.user.update({ where: { id }, data: { departmentId: department } });
    }

    const stranger = await makeUser();
    const inTeam = await recognition(colleague.id, me.id);
    // Two people who are both outside the department.
    const elsewhere = await recognition(outsider.id, stranger.id);

    const page = await controller().feed(asPrincipal(me.id), undefined, '50', 'team');
    const ids = page.items.map((item) => item.id);

    expect(ids).toContain(inTeam);
    expect(ids).not.toContain(elsewhere);
  });

  /**
   * Somebody with no department has no team wall. Falling back to the company
   * feed would be the same silent substitution this parameter exists to end —
   * and on this deployment every user had a null department for weeks.
   */
  it('TEAM is empty rather than company-wide when the viewer has no department', async () => {
    const me = await makeUser();
    const other = await makeUser();
    const third = await makeUser();
    // `Recognition_no_self_send` is a CHECK constraint, so every fixture needs
    // two distinct people — the database will not hold a self-thank.
    await recognition(other.id, third.id);

    const page = await controller().feed(asPrincipal(me.id), undefined, '50', 'team');
    expect(page.items).toHaveLength(0);
  });

  it('an unknown or absent scope is the company wall', async () => {
    const me = await makeUser();
    const other = await makeUser();
    const third = await makeUser();
    const any = await recognition(other.id, third.id);

    const page = await controller().feed(asPrincipal(me.id), undefined, '50');
    expect(page.items.map((i) => i.id)).toContain(any);
  });

  it('filters by tag when one is given', async () => {
    const me = await makeUser();
    const other = await makeUser();
    const slug = `feed-tag-${process.pid}-${++counter}`;
    const tag = await prisma.tag.create({
      data: { slug, label: { en: 'Ownership', fa: 'مالکیت' }, icon: 'flag', color: '#F2A93B' },
      select: { id: true },
    });

    const tagged = await prisma.recognition.create({
      data: {
        senderId: other.id,
        receiverId: me.id,
        amount: 25,
        spendableAmount: 25,
        message: 'Something specific and true about what they actually did here.',
        visibility: 'PUBLIC',
        tags: { create: [{ tagId: tag.id }] },
      },
      select: { id: true },
    });
    const untagged = await recognition(other.id, me.id);

    const page = await controller().feed(asPrincipal(me.id), undefined, '50', 'company', slug);
    const ids = page.items.map((item) => item.id);

    expect(ids).toContain(tagged.id);
    expect(ids).not.toContain(untagged);
  });
});
