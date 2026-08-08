/**
 * The auth request/response contracts, declared exactly once.
 *
 * Each Zod schema below is simultaneously the runtime validator, the TypeScript
 * type and the OpenAPI schema — there is no second declaration to drift.
 *
 * PLACEMENT NOTE: the house rule is that shared types live in `packages/shared`, and
 * these belong there so the web app consumes the same declarations rather than
 * retyping them. `packages/shared` is owned by another workstream this milestone, so
 * they live here for now; moving the file is a copy and an import path change, with
 * no edits to the schemas themselves. See the milestone report.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';
import { Role } from '../generated/prisma/enums.js';

/**
 * Mirrors the Prisma `Role` enum. The `satisfies` below is a compile-time proof that
 * the two lists agree: adding a role in schema.prisma without adding it here stops
 * being a runtime surprise and becomes a type error.
 */
export const ROLE_VALUES = [
  'EMPLOYEE',
  'TEAM_LEAD',
  'CAFE_OPERATOR',
  'HR_ADMIN',
  'SUPER_ADMIN',
] as const satisfies readonly (keyof typeof Role)[];

export const roleSchema = z.enum(ROLE_VALUES);
export type RoleName = z.infer<typeof roleSchema>;

// Fails to compile if schema.prisma gains a role that is missing above.
type _RolesAreExhaustive = Exclude<keyof typeof Role, RoleName> extends never ? true : never;
const _rolesAreExhaustive: _RolesAreExhaustive = true;
void _rolesAreExhaustive;

// ─────────────────────────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Login.
 *
 * `username` is a `sAMAccountName` — there is no `uid` in Active Directory. It is
 * trimmed but NOT lower-cased here: AD is case-insensitive on login, and folding
 * case before the audit log would lose what the user actually typed.
 *
 * The password is bounded at 256 characters so an oversized body cannot be used to
 * make the domain controller do expensive work; it is not otherwise constrained,
 * because password policy belongs to AD and duplicating it here would eventually
 * reject a password the directory accepts.
 */
export const loginRequestSchema = z
  .object({
    username: z.string().trim().min(1, 'Username is required').max(104),
    password: z.string().min(1, 'Password is required').max(256),
  })
  .strict();

export class LoginRequestDto extends createZodDto('LoginRequest', loginRequestSchema) {}
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/**
 * Development bypass (§3.6). No password field at all — not an empty one, not an
 * ignored one. A route that accepts a password and does not check it is one refactor
 * away from being a production authentication bypass.
 */
export const devLoginRequestSchema = z
  .object({
    username: z.string().trim().min(1).max(104),
  })
  .strict();

export class DevLoginRequestDto extends createZodDto('DevLoginRequest', devLoginRequestSchema) {}
export type DevLoginRequest = z.infer<typeof devLoginRequestSchema>;

export const impersonateRequestSchema = z
  .object({
    userId: z.uuid(),
    /** Mandatory and free-text: impersonation without a stated reason is not audited, it is just logged. */
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export class ImpersonateRequestDto extends createZodDto('ImpersonateRequest', impersonateRequestSchema) {}
export type ImpersonateRequest = z.infer<typeof impersonateRequestSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Responses
// ─────────────────────────────────────────────────────────────────────────────

export const authenticatedUserSchema = z.object({
  id: z.uuid(),
  samAccountName: z.string(),
  displayName: z.string(),
  email: z.string().nullable(),
  title: z.string().nullable(),
  departmentId: z.uuid().nullable(),
  departmentSlug: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  hasDirectoryPhoto: z.boolean(),
  locale: z.string(),
  timezone: z.string(),
  roles: z.array(roleSchema),
  isActive: z.boolean(),
});

export type AuthenticatedUser = z.infer<typeof authenticatedUserSchema>;

/**
 * The refresh token is NOT in this body — it is set as an httpOnly cookie and is
 * deliberately unreadable by JavaScript. Returning it here as well would undo the
 * entire point of the cookie.
 */
export const loginResponseSchema = z.object({
  accessToken: z.string(),
  /** Seconds until `accessToken` expires. */
  expiresIn: z.number().int().positive(),
  tokenType: z.literal('Bearer'),
  /** Mirror of the CSRF cookie, so a client can send the header without reading cookies. */
  csrfToken: z.string(),
  user: authenticatedUserSchema,
});

export class LoginResponseDto extends createZodDto('LoginResponse', loginResponseSchema) {}
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const meResponseSchema = z.object({
  user: authenticatedUserSchema,
  /** Set when this session is an admin impersonating someone (§6.2). */
  impersonatedBy: z
    .object({ id: z.uuid(), displayName: z.string() })
    .nullable()
    .default(null),
});

export class MeResponseDto extends createZodDto('MeResponse', meResponseSchema) {}
export type MeResponse = z.infer<typeof meResponseSchema>;

export const okResponseSchema = z.object({ ok: z.literal(true) });
export class OkResponseDto extends createZodDto('OkResponse', okResponseSchema) {}
export type OkResponse = z.infer<typeof okResponseSchema>;
