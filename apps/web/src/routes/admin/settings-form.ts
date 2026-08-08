import type { SettingDto } from '@/data/types';

/**
 * The pure half of the settings form.
 *
 * Kept out of the component and tested directly, because the interesting logic here
 * is not rendering — it is deciding what counts as a change. Two failure modes drive
 * the whole file:
 *
 *   1. Sending back a value the admin only LOOKED at. Every no-op write is an audit
 *      row someone has to read past during an incident, and one more chance to
 *      overwrite a change a colleague made thirty seconds ago.
 *   2. Treating a value that has never been saved as "unchanged". A key running on
 *      its bootstrap default has no row at all; typing the same number is a real
 *      change, because it commits the company to a value rather than to the code's
 *      opinion of one.
 */

export type Draft = Record<string, unknown>;

/** Text as typed, before it is a number. `''` is a state the parser must survive. */
export function parseSettingInput(kind: SettingDto['kind'], raw: string): unknown {
  switch (kind) {
    case 'int': {
      if (raw.trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    }
    case 'ratio': {
      if (raw.trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }
    case 'json': {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return null;
      }
    }
    case 'boolean':
      return raw === 'true';
  }
}

/** Structural, so a JSON-valued setting is not "changed" every time it is read. */
export function isSameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * The patch to send: only keys the admin genuinely moved.
 *
 * A key that has never been saved (`isDefault`) counts as changed the moment it is
 * touched at all, even to its own default — see (2) above.
 */
export function pendingChanges(settings: readonly SettingDto[], draft: Draft): Draft {
  const patch: Draft = {};

  for (const setting of settings) {
    if (!(setting.key in draft)) continue;

    const next = draft[setting.key];
    // A control that could not be parsed (empty number field, malformed JSON)
    // yields null. Sending it would ask the server to store a null the registry
    // would reject anyway, so it is held back until it is a value.
    if (next === null || next === undefined) continue;
    if (isSameValue(next, setting.value)) continue;

    patch[setting.key] = next;
  }

  return patch;
}

export function countPending(settings: readonly SettingDto[], draft: Draft): number {
  return Object.keys(pendingChanges(settings, draft)).length;
}

/** Groups in the server's declared order; a setting in no declared group still shows. */
export function groupSettings(
  bundle: { groups: readonly string[]; settings: readonly SettingDto[] },
): Array<{ group: string; settings: SettingDto[] }> {
  const byGroup = new Map<string, SettingDto[]>();
  for (const setting of bundle.settings) {
    const list = byGroup.get(setting.group);
    if (list) list.push(setting);
    else byGroup.set(setting.group, [setting]);
  }

  const ordered = bundle.groups.filter((g) => byGroup.has(g));
  const extra = [...byGroup.keys()].filter((g) => !bundle.groups.includes(g));

  return [...ordered, ...extra].map((group) => ({ group, settings: byGroup.get(group) ?? [] }));
}
