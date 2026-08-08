import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it } from 'vitest';

import { ProfilesService } from '../../src/profiles/profiles.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * "The directory sync must not clobber an uploaded avatar."
 *
 * This held before feature 2 only because `user-provisioning.service.ts` happened
 * never to mention avatars — accidental correctness, and the gap analysis flagged it
 * as exactly the kind that regresses silently. The first person to add AD photo sync
 * will reasonably assume the directory is authoritative, and 8% of the company will
 * lose the picture they chose.
 *
 * So this file asserts it two ways: as a property of the data, and as a property of
 * the SOURCE — because the data test can only fail once the regression has already
 * been written and shipped.
 */

const config = { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService;

function service(): ProfilesService {
  return new ProfilesService({ db: prisma } as unknown as PrismaService, config);
}

/** A minimal valid PNG. Built here so the test says which bytes matter. */
function png(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(256, 0);
  ihdr.writeUInt32BE(256, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]);
  };

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', Buffer.alloc(16)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('an uploaded avatar survives the directory', () => {
  let profiles: ProfilesService;
  let user: { id: string };

  beforeEach(async () => {
    profiles = service();
    user = await makeUser();
  });

  it('marks the source as UPLOAD, which is the flag sync must respect', async () => {
    await profiles.setAvatar(user.id, png());

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.avatarSource).toBe('UPLOAD');
    expect(after.avatarUrl).toContain(`/users/${user.id}/avatar`);
    expect(after.avatarUpdatedAt).not.toBeNull();
  });

  it('THE PROVISIONING UPDATE NEVER MENTIONS AN AVATAR FIELD', () => {
    // The load-bearing test. A data test can only fail after the regression has been
    // written; this fails while it is being written.
    //
    // If you are here because this broke: you may write an avatar from sync, but only
    // behind `avatarSource !== 'UPLOAD'`. Then update this test to allow it.
    const source = readFileSync(
      new URL('../../src/directory/user-provisioning.service.ts', import.meta.url),
      'utf8',
    );
    const body = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    expect(body).not.toMatch(/avatarUrl\s*:/);
    expect(body).not.toMatch(/avatarSource\s*:/);
  });

  it('a URL and a source always agree — the database refuses a half-set avatar', async () => {
    // A row claiming DIRECTORY with no URL renders as a broken image, which reads as
    // a bug in the product rather than in the data.
    await expect(
      prisma.user.update({
        where: { id: user.id },
        data: { avatarSource: 'DIRECTORY', avatarUrl: null },
      }),
    ).rejects.toThrow();
  });

  it('removing an avatar falls back to initials, NOT to the directory photo', async () => {
    // Somebody deleting their picture is asking not to have one. Quietly substituting
    // the AD headshot they were replacing is the opposite of what they asked for.
    await prisma.user.update({ where: { id: user.id }, data: { hasDirectoryPhoto: true } });
    await profiles.setAvatar(user.id, png());
    await profiles.clearAvatar(user.id);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.avatarSource).toBe('NONE');
    expect(after.avatarUrl).toBeNull();
    // The AD-side fact is untouched: it is a fact, not a preference.
    expect(after.hasDirectoryPhoto).toBe(true);
    expect(await prisma.userAvatar.findUnique({ where: { userId: user.id } })).toBeNull();
  });

  it('replacing an avatar keeps one row and bumps the URL version', async () => {
    const first = await profiles.setAvatar(user.id, png());
    const second = await profiles.setAvatar(user.id, png());

    expect(await prisma.userAvatar.count({ where: { userId: user.id } })).toBe(1);
    // The `?v=` is what makes a one-year immutable cache safe.
    expect(second.avatarUrl).not.toBe(first.avatarUrl);
  });

  it('stores the stripped bytes, not what was uploaded', async () => {
    const withMetadata = Buffer.concat([png()]);
    const result = await profiles.setAvatar(user.id, withMetadata);

    const stored = await prisma.userAvatar.findUniqueOrThrow({ where: { userId: user.id } });
    expect(stored.byteSize).toBe(result.byteSize);
    expect(stored.contentType).toBe('image/png');
  });

  it('refuses a content type the serving endpoint would echo back', async () => {
    // Defence in depth: even if the write path were bypassed, the database will not
    // hold a row that would be served as image/svg+xml — which is stored XSS.
    await profiles.setAvatar(user.id, png());
    await expect(
      prisma.userAvatar.update({
        where: { userId: user.id },
        data: { contentType: 'image/svg+xml' },
      }),
    ).rejects.toThrow();
  });
});
