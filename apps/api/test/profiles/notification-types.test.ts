import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES, RAISED_NOTIFICATION_TYPES } from '@kudora/shared';

/**
 * The shared list and the database enum must be the same list.
 *
 * They were not. Prisma had fifteen types and the web's union had eleven,
 * missing BIRTHDAY among them — which the celebrations service writes every time
 * somebody has a birthday. The client had never heard of the type, so it fell
 * through the label switch to the generic sentence and through the link switch
 * to "not clickable": a birthday gift arriving as "Something happened", with
 * nowhere to go.
 *
 * Nothing failed anywhere. TypeScript was checking the union against itself and
 * the row was perfectly valid. Comparing the two lists is the only thing that
 * could have caught it, so that is what this does — against the schema FILE,
 * because the generated client re-exports the same drift it would be asked to
 * prove.
 */
describe('notification types', () => {
  const schema = readFileSync(
    new URL('../../prisma/schema.prisma', import.meta.url),
    'utf8',
  );

  const fromSchema = (): string[] => {
    const block = /enum NotificationType \{([^}]*)\}/.exec(schema)?.[1] ?? '';
    return block
      .split('\n')
      .map((line) => line.replace(/\/\/.*$/, '').trim())
      .filter((line) => /^[A-Z_]+$/.test(line));
  };

  it('are exactly the ones the database can store', () => {
    expect([...NOTIFICATION_TYPES].sort()).toEqual(fromSchema().sort());
  });

  it('and the raised list is a subset of them', () => {
    // A type nothing writes is fine; a type written but not modelled is not.
    for (const type of RAISED_NOTIFICATION_TYPES) {
      expect(NOTIFICATION_TYPES).toContain(type);
    }
  });

  /**
   * The three the product actually raises today. If this fails because something
   * new started raising notifications, the client's label and link switches need
   * a branch for it — which is the whole failure this file exists to prevent.
   */
  it('names every type the API actually creates', () => {
    const sources = [
      '../../src/recognitions/recognitions.service.ts',
      '../../src/celebrations/celebrations.service.ts',
    ].map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'));

    const written = new Set<string>();
    for (const source of sources) {
      for (const match of source.matchAll(/type:\s*(?:input\.kind === '[A-Z_]+' \? )?'([A-Z_]+)'(?:\s*:\s*'([A-Z_]+)')?/g)) {
        for (const candidate of [match[1], match[2]]) {
          if (candidate !== undefined && (NOTIFICATION_TYPES as readonly string[]).includes(candidate)) {
            written.add(candidate);
          }
        }
      }
    }

    expect([...written].sort()).toEqual([...RAISED_NOTIFICATION_TYPES].sort());
  });
});
