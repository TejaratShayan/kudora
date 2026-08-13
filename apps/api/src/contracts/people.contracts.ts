/**
 * Correcting a person's dates.
 *
 * `null` and "absent" mean different things here and the schema says so
 * explicitly: an absent key leaves the value alone, and an explicit null
 * WITHDRAWS the correction so the directory value applies again. Collapsing the
 * two would make "clear this field" and "don't touch this field" the same
 * request, which is how a birthday quietly disappears.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';

/** A calendar day, no time. The client sends what it read; the server anchors it. */
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a YYYY-MM-DD day')
  .refine((v) => !Number.isNaN(new Date(`${v}T12:00:00Z`).getTime()), 'Not a real date');

export const updateMyDatesSchema = z
  .object({
    birthday: isoDay.nullable().optional(),
    showBirthday: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export class UpdateMyDatesDto extends createZodDto('UpdateMyDates', updateMyDatesSchema) {}

export const updatePersonDatesSchema = z
  .object({
    birthday: isoDay.nullable().optional(),
    joinedAt: isoDay.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export class UpdatePersonDatesDto extends createZodDto('UpdatePersonDates', updatePersonDatesSchema) {}


/**
 * Suspending an account.
 *
 * The reason is REQUIRED and is not a formality: a suspension is read weeks
 * later by somebody deciding whether to lift it, and "disabled by an admin" with
 * no cause is a question nobody can answer. The database enforces it too — a row
 * with a suspension date and no reason cannot exist.
 */
export const suspendUserSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export class SuspendUserDto extends createZodDto('SuspendUser', suspendUserSchema) {}
