/**
 * Feature 3 — the screen where an admin changes the rules of the product.
 *
 * Three surfaces, one theme: everything here is a business rule that was previously
 * a constant in a deploy. That makes it the highest-leverage attack surface in the
 * application — nothing else lets one request change what every subsequent coin
 * movement does — so three things hold on every path below.
 *
 *  1. WRITES ARE ALLOW-LISTED. Setting keys come from `settings-registry.ts` and
 *     nothing else is writable, so a typo cannot create a shadow key that reads back
 *     as the default forever while the form says "saved".
 *
 *  2. EVERY MUTATION IS AUDITED WITH BEFORE AND AFTER. Not "the allowance changed" —
 *     the two numbers and the person. Six months later that is the only way to answer
 *     why March looks different from April.
 *
 *  3. NOTHING HERE IS RETROACTIVE. Changing the monthly allowance does not re-grant
 *     the current period; lowering the pair cap does not re-score past recognitions.
 *     A settings screen that quietly rewrote history would make the ledger's
 *     append-only guarantee meaningless in practice even though it held in fact.
 */
import { Injectable, Logger } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SETTING_DEFINITIONS,
  SETTING_GROUPS,
  parseSettingsPatch,
  settingDefinition,
  validateSettingsPatch,
} from '../settings/settings-registry.js';
import { SETTING_KEYS, SettingsService } from '../settings/settings.service.js';
import type { AllowanceResolution } from '../settings/settings.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type { Role } from '../generated/prisma/enums.js';
import type {
  createAllowanceRuleSchema,
  createTagSchema,
  setAllowanceOverrideSchema,
  updateAllowanceRuleSchema,
  updateTagSchema,
} from '../contracts/settings-admin.contracts.js';
import type { z } from 'zod';

/**
 * Input types are inferred from the contracts rather than restated here. Restating
 * them is how a service quietly stops matching the payload its own controller
 * validates — and with `exactOptionalPropertyTypes` on, the restatement is subtly
 * wrong the moment a field becomes optional.
 */
type CreateAllowanceRuleInput = z.infer<typeof createAllowanceRuleSchema>;
type UpdateAllowanceRuleInput = z.infer<typeof updateAllowanceRuleSchema>;
type SetAllowanceOverrideInput = z.infer<typeof setAllowanceOverrideSchema>;
type CreateTagInput = z.infer<typeof createTagSchema>;
type UpdateTagInput = z.infer<typeof updateTagSchema>;

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/**
 * Drops keys whose value is `undefined`.
 *
 * `exactOptionalPropertyTypes` draws a distinction Prisma also draws: an ABSENT key
 * means "leave this column alone", while a key explicitly set to `undefined` is a
 * type error rather than a no-op. Spreading a partially-filled DTO produces the
 * second, so a PATCH that omits `isActive` would otherwise not compile at all.
 */
function definedOnly<T extends object>(input: T): Defined<T> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Defined<T>;
}

export interface SettingView {
  key: string;
  group: string;
  kind: string;
  unit: string | null;
  affectsMoney: boolean;
  label: { en: string; fa: string };
  help: { en: string; fa: string };
  value: unknown;
  /** True when no row exists and the fallback is what the product is actually using. */
  isDefault: boolean;
  defaultValue: unknown;
  updatedBy: string | null;
  updatedAt: Date | null;
}

@Injectable()
export class SettingsAdminService {
  private readonly logger = new Logger(SettingsAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  // ── settings ──────────────────────────────────────────────────────────────

  /**
   * The whole editable surface, in render order, with the current value of each key.
   *
   * `isDefault` matters more than it looks: a key with no row is being served from
   * the bootstrap fallback, and an admin who has never saved that group needs to see
   * that the number on screen is the code's opinion rather than the company's.
   */
  async listSettings(): Promise<{
    groups: string[];
    settings: SettingView[];
    limitsResetAt: Date | null;
  }> {
    const rows = await this.prisma.db.setting.findMany({
      select: { key: true, value: true, updatedBy: true, updatedAt: true },
    });
    const byKey = new Map(rows.map((r) => [r.key, r]));

    const settings = SETTING_DEFINITIONS.map((definition): SettingView => {
      const row = byKey.get(definition.key);
      return {
        key: definition.key,
        group: definition.group,
        kind: definition.kind,
        unit: definition.unit ?? null,
        affectsMoney: definition.affectsMoney,
        label: definition.label,
        help: definition.help,
        value: row === undefined ? definition.fallback : (row.value),
        isDefault: row === undefined,
        defaultValue: definition.fallback,
        updatedBy: row?.updatedBy ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    });

    return {
      groups: [...SETTING_GROUPS],
      settings,
      // Not one of the editable rows — see `resetRecognitionLimits`. Served
      // alongside them because the screen that offers the reset is the screen
      // that has to say when it last happened.
      limitsResetAt: await this.settings.getInstant(SETTING_KEYS.recognitionLimitsResetAt),
    };
  }

  /**
   * Clears the send limits for everybody, from now.
   *
   * ── WHY A MARKER AND NOT A COUNTER ──────────────────────────────────────────
   *
   * There is no counter to zero. Both limits are counted by asking how many
   * recognitions this person has sent since a point in time, so the only honest
   * way to reset them is to move that point — which is what this writes. The
   * recognitions themselves are untouched, because they are the record of
   * something that actually happened and an admin unblocking a send is not a
   * reason to edit history.
   *
   * ── IT IS A RELEASE VALVE, NOT A SCHEDULE ───────────────────────────────────
   *
   * The limits already reset on their own: the per-recipient one is scoped to the
   * open allowance period, so it clears when the Jalali month turns, and the daily
   * one clears at local midnight. This is for the case that does not wait — a team
   * mid-launch that has spent its sends, or a limit an admin has just lowered and
   * wants to apply from today rather than retroactively.
   *
   * Recorded in the trail with a name and a time, because for a window afterwards
   * the product will allow sends its own configured rules would have refused, and
   * somebody reading the feed later should be able to find out why.
   */
  async resetRecognitionLimits(
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<{ resetAt: Date }> {
    const previous = await this.settings.getInstant(SETTING_KEYS.recognitionLimitsResetAt);
    const resetAt = new Date();

    await this.settings.set(SETTING_KEYS.recognitionLimitsResetAt, resetAt.toISOString(), actorId);

    await this.audit.record({
      action: AUDIT_ACTIONS.recognitionLimitsReset,
      entityType: 'Setting',
      entityId: SETTING_KEYS.recognitionLimitsResetAt,
      actorId,
      before: { resetAt: previous?.toISOString() ?? null },
      after: { resetAt: resetAt.toISOString() },
      fingerprint,
    });

    this.logger.warn({ actorId }, 'Recognition send limits reset for everybody');
    return { resetAt };
  }

  /**
   * Applies a patch of settings, or none of it.
   *
   * Validation runs against the merged state rather than the patch alone — see
   * `validateSettingsPatch`. Keys whose value is unchanged are dropped before the
   * write so the audit trail does not fill with no-op entries every time an admin
   * saves a form they only looked at.
   */
  async updateSettings(
    updates: Readonly<Record<string, unknown>>,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<{ groups: string[]; settings: SettingView[]; limitsResetAt: Date | null }> {
    const current = await this.settings.snapshot();

    const issues = validateSettingsPatch(current, updates);
    if (issues.length > 0) {
      throw new AppException('VALIDATION_FAILED', issues[0]?.message ?? 'Invalid settings', {
        issues,
      });
    }

    const parsed = parseSettingsPatch(updates);
    const changed = new Map<string, unknown>();
    const trail: { key: string; before: unknown; after: unknown }[] = [];

    for (const [key, after] of parsed) {
      const before = current.has(key) ? current.get(key) : settingDefinition(key)?.fallback;
      // Structural comparison, because a JSON-valued setting is a fresh object on
      // every read and would otherwise always look changed.
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      changed.set(key, after);
      trail.push({ key, before: before ?? null, after });
    }

    if (changed.size > 0) {
      await this.settings.setMany(changed, actorId);

      // One audit row per key, not one per request. During an incident you search
      // for the key, and a single row containing eleven changes is a row you have to
      // read rather than find.
      for (const entry of trail) {
        await this.audit.record({
          action: AUDIT_ACTIONS.settingChanged,
          entityType: 'Setting',
          entityId: entry.key,
          actorId,
          before: { value: entry.before },
          after: { value: entry.after },
          fingerprint,
        });
      }

      this.logger.warn(
        { actorId, keys: [...changed.keys()] },
        'Business rules changed through the admin API',
      );
    }

    return this.listSettings();
  }

  // ── allowance rules ───────────────────────────────────────────────────────

  /**
   * The department list, for the one screen that needs to name a department the
   * database has no rule for yet.
   *
   * It exists because an allowance rule is created BY department id, and until
   * now nothing exposed those ids: the admin screen could edit a rule for a
   * department that already had one and could not create the first. Retired
   * departments are included — a rule may outlive the team it was written for,
   * and hiding them would make an existing rule unexplainable.
   */
  async listDepartments() {
    return this.prisma.db.department.findMany({
      orderBy: { sortOrder: 'asc' },
      select: { id: true, slug: true, name: true },
    });
  }

  async listAllowanceRules() {
    const [rules, overrides] = await Promise.all([
      this.prisma.db.allowanceRule.findMany({
        orderBy: [{ role: 'asc' }, { departmentId: 'asc' }],
        include: { department: { select: { id: true, name: true } } },
      }),
      this.prisma.db.userAllowanceOverride.findMany({
        orderBy: { updatedAt: 'desc' },
        include: {
          user: { select: { id: true, displayName: true, samAccountName: true, isActive: true } },
        },
      }),
    ]);

    return {
      companyDefault: await this.settings.monthlyAllowanceDefault(),
      rules,
      overrides,
    };
  }

  async createAllowanceRule(
    input: CreateAllowanceRuleInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    if (input.departmentId !== null) {
      const department = await this.prisma.db.department.findUnique({
        where: { id: input.departmentId },
        select: { id: true },
      });
      if (department === null) throw new AppException('NOT_FOUND', 'No such department');
    }

    // findFirst, not findUnique: Prisma's compound-unique lookup cannot express a
    // NULL component, which is the same limitation that made the partial unique
    // indexes in this feature's migration necessary. Those indexes are the real
    // guarantee; this check exists to return a useful message instead of a 500.
    const existing = await this.prisma.db.allowanceRule.findFirst({
      where: { departmentId: input.departmentId, role: input.role },
      select: { id: true },
    });
    if (existing !== null) {
      // Deliberately not an upsert. Silently overwriting a rule an admin thought
      // they were adding is how a department's allowance changes without anyone
      // meaning it to.
      throw new AppException(
        'CONFLICT',
        'A rule already covers that combination — edit it instead',
        { ruleId: existing.id },
      );
    }

    const created = await this.prisma.db.allowanceRule.create({
      data: { ...input, updatedBy: actorId },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.allowanceRuleChanged,
      entityType: 'AllowanceRule',
      entityId: created.id,
      actorId,
      after: created,
      fingerprint,
    });

    return created;
  }

  async updateAllowanceRule(
    id: string,
    input: UpdateAllowanceRuleInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const before = await this.prisma.db.allowanceRule.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such allowance rule');

    const after = await this.prisma.db.allowanceRule.update({
      where: { id },
      data: { ...definedOnly(input), updatedBy: actorId },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.allowanceRuleChanged,
      entityType: 'AllowanceRule',
      entityId: id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }

  async deleteAllowanceRule(
    id: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    const before = await this.prisma.db.allowanceRule.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such allowance rule');

    await this.prisma.db.allowanceRule.delete({ where: { id } });

    await this.audit.record({
      action: AUDIT_ACTIONS.allowanceRuleDeleted,
      entityType: 'AllowanceRule',
      entityId: id,
      actorId,
      before,
      fingerprint,
    });
  }

  // ── per-user override ─────────────────────────────────────────────────────

  async setAllowanceOverride(
    input: SetAllowanceOverrideInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const user = await this.prisma.db.user.findUnique({
      where: { id: input.userId },
      select: { id: true, isActive: true },
    });
    if (user === null) throw new AppException('NOT_FOUND', 'No such person');

    const before = await this.prisma.db.userAllowanceOverride.findUnique({
      where: { userId: input.userId },
    });

    const after = await this.prisma.db.userAllowanceOverride.upsert({
      where: { userId: input.userId },
      create: { ...input, updatedBy: actorId },
      update: { amount: input.amount, reason: input.reason, updatedBy: actorId },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.allowanceOverrideSet,
      entityType: 'UserAllowanceOverride',
      entityId: after.id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }

  async clearAllowanceOverride(
    userId: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    const before = await this.prisma.db.userAllowanceOverride.findUnique({ where: { userId } });
    if (before === null) throw new AppException('NOT_FOUND', 'That person has no override');

    await this.prisma.db.userAllowanceOverride.delete({ where: { userId } });

    await this.audit.record({
      action: AUDIT_ACTIONS.allowanceOverrideCleared,
      entityType: 'UserAllowanceOverride',
      entityId: before.id,
      actorId,
      before,
      fingerprint,
    });
  }

  /**
   * What one person's allowance resolves to right now, and which tier decided it.
   *
   * This exists so the admin screen can show the answer instead of the inputs. The
   * failure mode it prevents is real and common: an admin adds a department rule,
   * sees no change, and deletes the role rule that was legitimately winning.
   */
  async previewAllowance(userId: string): Promise<
    AllowanceResolution & {
      user: { id: string; displayName: string; departmentId: string | null; roles: Role[] };
    }
  > {
    const user = await this.prisma.db.user.findUnique({
      where: { id: userId },
      select: { id: true, displayName: true, departmentId: true, roles: true },
    });
    if (user === null) throw new AppException('NOT_FOUND', 'No such person');

    const resolution = await this.settings.resolveAllowanceFor({
      userId: user.id,
      departmentId: user.departmentId,
      roles: user.roles,
    });

    return { ...resolution, user };
  }

  // ── labels ────────────────────────────────────────────────────────────────

  /** Includes inactive labels — this is the admin list, not the composer's. */
  async listTags() {
    const tags = await this.prisma.db.tag.findMany({
      orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
      include: { _count: { select: { recognitions: true } } },
    });
    return tags;
  }

  async createTag(input: CreateTagInput, actorId: string, fingerprint: RequestFingerprint) {
    const clash = await this.prisma.db.tag.findUnique({
      where: { slug: input.slug },
      select: { id: true },
    });
    if (clash !== null) throw new AppException('CONFLICT', 'A label with that slug already exists');

    const created = await this.prisma.db.tag.create({
      data: {
        ...input,
        label: input.label,
        // `Prisma.DbNull` writes a SQL NULL; a bare `null` in a Json column would
        // write the JSON literal `null`, which reads back as a present-but-empty
        // description and renders as an empty tooltip rather than none.
        description: input.description ?? Prisma.DbNull,
      },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.tagCreated,
      entityType: 'Tag',
      entityId: created.id,
      actorId,
      after: created,
      fingerprint,
    });

    return created;
  }

  async updateTag(
    id: string,
    input: UpdateTagInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const before = await this.prisma.db.tag.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such label');

    const { description, ...rest } = input;
    const after = await this.prisma.db.tag.update({
      where: { id },
      data: {
        ...definedOnly(rest),
        // Kept out of `definedOnly` because an explicit null here is meaningful —
        // "clear the description" — and has to become a SQL NULL rather than the
        // JSON literal `null`, which would read back as present-but-empty.
        ...(description === undefined ? {} : { description: description ?? Prisma.DbNull }),
      },
    });

    /**
     * A multiplier change is retroactive-looking but is not retroactive: every
     * `RecognitionTag` stores the `multiplierBps` in force when it was sent, so past
     * recognitions keep the weight they were awarded at. Logged loudly anyway,
     * because it is the setting most likely to be blamed for a balance nobody
     * expects.
     */
    if (input.multiplierBps !== undefined && input.multiplierBps !== before.multiplierBps) {
      this.logger.warn(
        { actorId, tagId: id, from: before.multiplierBps, to: input.multiplierBps },
        'Label multiplier changed; past recognitions keep their original weight',
      );
    }

    await this.audit.record({
      action: AUDIT_ACTIONS.tagChanged,
      entityType: 'Tag',
      entityId: id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }

  /**
   * Retires a label. Never deletes one.
   *
   * `RecognitionTag.tag` is a required relation with no cascade, so the database
   * would refuse a hard delete of a label anybody has ever used — and "delete if
   * unused" is worse than it sounds, because the gap between the check and the
   * delete is exactly long enough for someone to send with it. Retiring hides the
   * label from the composer while every recognition that carries it stays intact and
   * still displays.
   */
  async deactivateTag(id: string, actorId: string, fingerprint: RequestFingerprint) {
    const before = await this.prisma.db.tag.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such label');

    const activeCount = await this.prisma.db.tag.count({ where: { isActive: true } });
    if (before.isActive && activeCount <= 1) {
      // At least one label is required on every send, so retiring the last active
      // one would make the product unusable in a way that looks like an outage.
      throw new AppException(
        'VALIDATION_FAILED',
        'At least one label must stay active — every recognition needs one',
      );
    }

    const after = await this.prisma.db.tag.update({ where: { id }, data: { isActive: false } });

    await this.audit.record({
      action: AUDIT_ACTIONS.tagDeactivated,
      entityType: 'Tag',
      entityId: id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }
}
