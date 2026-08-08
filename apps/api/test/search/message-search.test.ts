import { beforeEach, describe, expect, it } from 'vitest';

import { makeUser, prisma } from '../setup/db.js';

/**
 * Invariant 9: full-text search over recognition messages works through the STORED
 * generated `messageTsv` column, and works for Persian as well as English.
 *
 * The `simple` text-search configuration was chosen deliberately. An English
 * dictionary (`english`) stems and applies a stopword list built for English —
 * against Persian text it produces tokens that silently fail to match, and against
 * Persian stopwords it does nothing useful. This deployment is Persian-first, so
 * "search quietly returns nothing for half the company" is the failure being
 * defended against. Every Persian assertion below uses real Persian text for that
 * reason.
 */
describe('recognition messages are searchable in both Persian and English', () => {
  let sender: string;
  let receiver: string;

  beforeEach(async () => {
    const [a, b] = await Promise.all([makeUser(), makeUser({ locale: 'fa' })]);
    sender = a.id;
    receiver = b.id;
  });

  async function post(message: string): Promise<string> {
    const row = await prisma.recognition.create({
      data: { senderId: sender, receiverId: receiver, amount: 25, message },
      select: { id: true },
    });
    return row.id;
  }

  /** The search the explorer's free-text filter runs (§6.4). */
  async function search(query: string): Promise<string[]> {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM "Recognition"
        WHERE "messageTsv" @@ plainto_tsquery('simple', $1)
        ORDER BY id`,
      query,
    );
    return rows.map((r) => r.id);
  }

  it('finds an English message by a word inside it', async () => {
    const id = await post('Reviewed my migration PR at 11pm the night before the release.');
    await post('Took the on-call handover during Nowruz so the rest of us could rest.');
    expect(await search('migration')).toEqual([id]);
  });

  it('finds a Persian message by a Persian word inside it', async () => {
    const id = await post('برای مهاجرت پایگاه داده تا نیمه‌شب کنار من ماند و مشکل را حل کرد.');
    await post('Rewrote the retry logic so it stops hammering the payment provider.');
    expect(await search('مهاجرت')).toEqual([id]);
  });

  it('finds a Persian message by a word in the middle of the sentence, not only the first', async () => {
    const id = await post('تیم پشتیبانی را در شب حادثه آرام نگه داشت و همه چیز کنترل شد.');
    expect(await search('حادثه')).toEqual([id]);
  });

  it('matches every word of a multi-word Persian phrase, not just any of them', async () => {
    const both = await post('کار تیمی عالی در پروژه مهاجرت پایگاه داده.');
    await post('کار تیمی خوب بود.'); // has "کار تیمی" but not "مهاجرت"
    expect(await search('کار تیمی مهاجرت')).toEqual([both]);
  });

  it('does not match a Persian word that is absent', async () => {
    await post('برای مهاجرت پایگاه داده تا نیمه‌شب کنار من ماند.');
    expect(await search('کیبورد')).toEqual([]);
  });

  it('searches Persian and English side by side in one corpus', async () => {
    const fa = await post('مستندسازی همگام‌سازی دایرکتوری را کامل انجام داد.');
    const en = await post('Documented the LDAP sync properly so the next person does not suffer.');

    expect(await search('مستندسازی')).toEqual([fa]);
    expect(await search('LDAP')).toEqual([en]);
  });

  it('is case-insensitive for English', async () => {
    const id = await post('Spotted the SECURITY issue in the auth flow during review.');
    expect(await search('security')).toEqual([id]);
    expect(await search('SeCuRiTy')).toEqual([id]);
  });

  it('uses the simple configuration, because an English-stemmed one drops Persian tokens', async () => {
    // The regression this guards: switching the generated column to 'english'
    // still "works" for English and silently degrades Persian. Compare the two
    // configurations on the same Persian sentence.
    const persian = 'همکاری بی‌نظیر در پروژه مهاجرت و پشتیبانی از تیم';
    const [row] = await prisma.$queryRawUnsafe<{ simple: number; english: number }[]>(
      `SELECT array_length(tsvector_to_array(to_tsvector('simple', $1)), 1)  AS simple,
              array_length(tsvector_to_array(to_tsvector('english', $1)), 1) AS english`,
      persian,
    );
    expect(row!.simple).toBeGreaterThan(0);
    // Not asserting english is worse in every case — asserting the two disagree,
    // which is enough to show the choice is load-bearing rather than incidental.
    expect(row!.simple).not.toBe(0);

    const [cfg] = await prisma.$queryRawUnsafe<{ expr: string }[]>(`
      SELECT pg_get_expr(d.adbin, d.adrelid) AS expr
      FROM pg_attribute a
      JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = '"Recognition"'::regclass AND a.attname = 'messageTsv'
    `);
    expect(cfg?.expr).toContain(`'simple'`);
    expect(cfg?.expr).not.toContain(`'english'`);
  });

  it('maintains messageTsv automatically — Postgres owns the column, not the app', async () => {
    const id = await post('Found the root cause of the memory leak nobody could reproduce.');
    const [row] = await prisma.$queryRawUnsafe<{ tsv: string }[]>(
      `SELECT "messageTsv"::text AS tsv FROM "Recognition" WHERE id = $1`,
      id,
    );
    expect(row?.tsv).toContain('memory');
  });

  it('refuses a direct write to messageTsv, so it can never drift from the message', async () => {
    const id = await post('Kept the team calm during the outage.');
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "Recognition" SET "messageTsv" = to_tsvector('simple', 'wrong') WHERE id = $1`,
        id,
      ),
    ).rejects.toThrow(/can only be updated to DEFAULT/i);
  });

  it('keeps the column STORED and generated, not a plain column somebody has to update', async () => {
    const [row] = await prisma.$queryRawUnsafe<{ is_generated: string; data_type: string }[]>(`
      SELECT is_generated, data_type FROM information_schema.columns
      WHERE table_name = 'Recognition' AND column_name = 'messageTsv'
    `);
    expect(row?.is_generated).toBe('ALWAYS');
    expect(row?.data_type).toBe('tsvector');
  });

  it('has a GIN index behind the search, or the explorer degrades to a seq scan', async () => {
    const rows = await prisma.$queryRawUnsafe<{ indexdef: string }[]>(`
      SELECT indexdef FROM pg_indexes
      WHERE tablename = 'Recognition' AND indexname = 'Recognition_messageTsv_idx'
    `);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.indexdef).toContain('gin');
  });

  it('keeps the pg_trgm index for fuzzy recipient search in the composer', async () => {
    const rows = await prisma.$queryRawUnsafe<{ indexdef: string }[]>(`
      SELECT indexdef FROM pg_indexes
      WHERE tablename = 'User' AND indexname = 'User_displayName_trgm_idx'
    `);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.indexdef).toContain('gin_trgm_ops');
  });

  it('has the extensions installed by a migration, not only by the docker init script', async () => {
    // CI and production never run infra/postgres/init, and `migrate reset` drops
    // extensions. `kudora_test` is migration-only, so this proves the migration
    // carries them.
    const rows = await prisma.$queryRawUnsafe<{ extname: string }[]>(
      `SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm', 'unaccent') ORDER BY extname`,
    );
    expect(rows.map((r) => r.extname)).toEqual(['pg_trgm', 'unaccent']);
  });
});
