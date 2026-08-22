/**
 * Admin contracts for role mapping and directory operations (§3.3).
 *
 * Same placement note as auth.contracts.ts: these belong in `packages/shared` and
 * live here only while that package is owned by another workstream.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';
import { roleSchema } from './auth.contracts.js';

/**
 * A distinguished name, validated on shape rather than parsed.
 *
 * Deliberately permissive: AD DNs in this directory contain spaces and ampersands
 * (`CN=Business & Support,OU=Business & Support,...`), and a strict RFC 4514 parser
 * would reject values the directory itself hands out. The only real requirement is
 * that it looks like a DN, because it is compared against `memberOf` values, never
 * interpolated into a filter.
 */
const distinguishedName = z
  .string()
  .trim()
  .min(3)
  .max(1024)
  .refine((v) => /^[A-Za-z]+=/.test(v) && v.includes(','), {
    message: 'expected a distinguished name like CN=Group,OU=Unit,DC=example,DC=com',
  });

/**
 * A GROUP's distinguished name, which in Active Directory always begins `CN=`.
 *
 * The extra rule exists because of the mistake it catches, which is an easy one
 * to make and gives no feedback at all: pasting the DN of the ORGANISATIONAL
 * UNIT people sit in rather than of a group they belong to —
 *
 *   OU=Human Resource,OU=Clients,DC=tejaratshayan,DC=com     <- never matches
 *   CN=HR Team,OU=Human Resource,OU=Clients,DC=...           <- a group
 *
 * `memberOf` lists GROUP DNs and nothing else. Where a user's account object
 * sits in the OU tree is a different relationship, and it never appears in
 * `memberOf`, so a mapping keyed on an OU can never match anybody. It is
 * accepted, stored, listed in the admin panel and silently inert — exactly the
 * "a mapping that never matches is indistinguishable from one that was never
 * created" failure that normaliseDn was written to avoid.
 *
 * Mapping an OU to a role is a reasonable thing to want and is simply not what
 * this field does. It would need to match on the user's own DN suffix, which is
 * a separate feature, not a different value in this box.
 */
const groupDistinguishedName = distinguishedName.refine((v) => /^CN=/i.test(v.trim()), {
  message:
    'expected a GROUP dn, which starts with CN= — memberOf lists groups, never the OU a user sits in',
});

export const createRoleMappingSchema = z
  .object({
    groupDn: groupDistinguishedName,
    role: roleSchema,
    isActive: z.boolean().default(true),
  })
  .strict();

export class CreateRoleMappingDto extends createZodDto('CreateRoleMapping', createRoleMappingSchema) {}

export const updateRoleMappingSchema = z
  .object({
    role: roleSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.role !== undefined || v.isActive !== undefined, {
    message: 'nothing to update',
  });

export class UpdateRoleMappingDto extends createZodDto('UpdateRoleMapping', updateRoleMappingSchema) {}

export const roleMappingSchema = z.object({
  id: z.uuid(),
  groupDn: z.string(),
  role: roleSchema,
  isActive: z.boolean(),
  createdAt: z.date(),
});

export class RoleMappingDto extends createZodDto('RoleMapping', roleMappingSchema) {}

/**
 * A local role grant.
 *
 * `reason` is mandatory and substantial. An override is a deliberate exception to
 * what the directory says; six months later, "why does this person have HR_ADMIN"
 * has to be answerable from the row itself.
 */
export const grantRoleOverrideSchema = z
  .object({
    userId: z.uuid(),
    role: roleSchema,
    reason: z.string().trim().min(10).max(500),
    /** Null means permanent — allowed, but it is the caller's explicit choice. */
    expiresAt: z.coerce.date().nullable().default(null),
  })
  .strict();

export class GrantRoleOverrideDto extends createZodDto('GrantRoleOverride', grantRoleOverrideSchema) {}

export const revokeRoleOverrideSchema = z
  .object({
    userId: z.uuid(),
    role: roleSchema,
  })
  .strict();

export class RevokeRoleOverrideDto extends createZodDto('RevokeRoleOverride', revokeRoleOverrideSchema) {}

/** An AD department string with no canonical mapping — the admin review queue. */
export const unmappedDepartmentSchema = z.object({
  departmentRaw: z.string(),
  userCount: z.number().int().nonnegative(),
});

export class UnmappedDepartmentDto extends createZodDto('UnmappedDepartment', unmappedDepartmentSchema) {}
