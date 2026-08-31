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
import { roleSchema } from './auth.contracts.js';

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

/**
 * Correcting somebody's department.
 *
 * NULL is "remove my correction", not "this person has no department" — the
 * same distinction the date overrides draw. The directory value stands again
 * afterwards, whatever it is.
 */
export const setPersonDepartmentSchema = z
  .object({
    departmentId: z.uuid().nullable(),
  })
  .strict();

export class SetPersonDepartmentDto extends createZodDto(
  'SetPersonDepartment',
  setPersonDepartmentSchema,
) {}

/**
 * The complete set of locally granted roles for one person — a PUT, not a patch.
 *
 * Sending the whole set rather than add/remove operations is deliberate: two
 * administrators editing the same person with operations produce a union that
 * neither of them chose, and role sets are exactly where that matters. Whoever
 * saves last wins, visibly.
 *
 * The reason is required for the same purpose it serves on RoleOverride itself —
 * somebody reads it months later while deciding whether the grant still applies.
 */
export const setPersonRolesSchema = z
  .object({
    roles: z.array(roleSchema).max(5),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export class SetPersonRolesDto extends createZodDto('SetPersonRoles', setPersonRolesSchema) {}

/**
 * The team someone is on. Free text, and null clears it.
 *
 * Not a department id and not an override: the directory has no team attribute,
 * so there is nothing to correct and nothing that overwrites this.
 */
export const setPersonTeamSchema = z
  .object({
    team: z.string().trim().max(120).nullable(),
  })
  .strict();

export class SetPersonTeamDto extends createZodDto('SetPersonTeam', setPersonTeamSchema) {}
