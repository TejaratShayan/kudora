/**
 * The audit trail (§9).
 *
 * Every authentication event is recorded with IP and user agent: successful login,
 * failed login, token refresh, refresh-token replay, logout, role change and
 * impersonation. These are the events you need during an incident, and they are
 * exactly the events nobody adds afterwards because by then the trail is missing.
 *
 * `AuditLog.actorId` is nullable on purpose: a failed login has no authenticated
 * actor, and the username that was attempted may not correspond to any local user
 * at all. That attempt still has to be recorded — a burst of failures against
 * non-existent accounts is the signal, not the noise.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';

import { PrismaService } from '../prisma/prisma.service.js';
import type { AuditAction } from '@kudora/shared';

/**
 * The action vocabulary lives in the shared package, not here.
 *
 * The web has to turn each of these strings into a readable sentence in two
 * languages, and the change log serves the list as its filter vocabulary. Three
 * copies of the same list drift silently: an action gets added, the trail
 * records it, and the change log shows a raw dotted string to whoever is trying
 * to work out what happened. Re-exported so the forty existing call sites keep
 * importing it from the service they already import.
 */
export { AUDIT_ACTIONS, AUDIT_ACTION_LIST } from '@kudora/shared';
export type { AuditAction } from '@kudora/shared';

export interface RequestFingerprint {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface AuditEvent {
  readonly action: AuditAction;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly actorId?: string | null;
  /** Set when the action was performed while impersonating someone else (§6.2). */
  readonly onBehalfOfId?: string | null;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly fingerprint?: RequestFingerprint;
}

/**
 * `req.ip` already honours Express's trust-proxy setting, which main.ts configures
 * from the deployment. Falling back to the socket address keeps the field populated
 * behind a proxy that strips headers, and truncating the user agent stops a hostile
 * client from writing a megabyte into the audit table on every failed login.
 */
export function fingerprintOf(request: Request): RequestFingerprint {
  const userAgent = request.get('user-agent');
  return {
    ip: request.ip ?? request.socket.remoteAddress ?? null,
    userAgent: userAgent === undefined ? null : userAgent.slice(0, 512),
  };
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records an event.
   *
   * Never throws. A failed audit insert must not turn a successful login into a
   * 500 — the user would retry, generating more traffic and no more evidence. The
   * failure is logged at error level so the gap is visible in the log even when it
   * is invisible in the table.
   */
  async record(event: AuditEvent): Promise<void> {
    try {
      await this.prisma.db.auditLog.create({
        data: {
          action: event.action,
          entityType: event.entityType,
          entityId: event.entityId ?? null,
          actorId: event.actorId ?? null,
          onBehalfOfId: event.onBehalfOfId ?? null,
          // Prisma's Json input type is a recursive union that `unknown` cannot
          // satisfy structurally. The value is serialised by the driver either way;
          // the cast buys the caller an `unknown` parameter instead of forcing every
          // call site to build a Prisma.InputJsonValue by hand.
          before: (event.before ?? null) as never,
          after: (event.after ?? null) as never,
          ip: event.fingerprint?.ip ?? null,
          userAgent: event.fingerprint?.userAgent ?? null,
        },
      });
    } catch (error) {
      this.logger.error({ err: error, action: event.action }, 'Failed to write audit log entry');
    }
  }
}
