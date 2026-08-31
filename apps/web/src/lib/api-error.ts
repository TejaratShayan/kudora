import i18n from 'i18next';

import { ApiError } from '@/data/http/client';

/**
 * What to say to the person who hit the error, in the language they are reading.
 *
 * ── Why not simply show what the server said ─────────────────────────────────
 *
 * Because it is always English. There are 139 `AppException` throw sites and
 * every message is prose written in place, so a Persian reader was shown "That
 * costs 500ᵏ but you have 340ᵏ left this month" in the middle of a Persian
 * interface. Localising all 139 server-side is a real project and it is the
 * right one eventually; this is what can be true today.
 *
 * ── Three sources, most specific first ───────────────────────────────────────
 *
 * 1. STRUCTURED DETAILS. The filter has always sent `details` alongside the
 *    message — `{ required, available }`, `{ retryAfterSeconds }` — and nothing
 *    read it. Data survives translation in a way prose does not, so where the
 *    server sent numbers the client can build the whole sentence itself, with
 *    the amounts in the reader's own digits.
 *
 * 2. THE CODE. Sixteen of them, each with a sentence in both languages. Coarser
 *    than the server's prose but correct, and correct in Persian beats specific
 *    in English on a Persian screen.
 *
 * 3. THE SERVER'S MESSAGE, for an error carrying no code we know — a proxy
 *    error, a gateway timeout. Better than a shrug even in the wrong language.
 */
export function apiErrorMessage(error: unknown): string {
  const t = i18n.t.bind(i18n);

  if (error instanceof ApiError) {
    const detailed = fromDetails(error);
    if (detailed !== null) return detailed;

    if (error.code !== undefined && i18n.exists(`errors.code.${error.code}`)) {
      return t(`errors.code.${error.code}`);
    }
    if (error.message.trim() !== '') return error.message;
  }

  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return t('errors.loadFailed');
}

/** A sentence built from numbers the server sent, rather than from its prose. */
function fromDetails(error: ApiError): string | null {
  const details = error.details;
  if (typeof details !== 'object' || details === null) return null;
  const record = details as Record<string, unknown>;

  const num = (key: string): number | null => {
    const value = record[key];
    return typeof value === 'number' ? value : null;
  };

  // "You need 500ᵏ and have 340ᵏ" — the single most common refusal in the app,
  // and the one whose numbers matter most to the person reading it.
  const required = num('required');
  const available = num('available');
  if (required !== null && available !== null) {
    return i18n.t('errors.detail.insufficient', { required, available });
  }

  const retryAfterSeconds = num('retryAfterSeconds');
  if (retryAfterSeconds !== null) {
    return i18n.t('errors.detail.retryAfter', { seconds: retryAfterSeconds });
  }

  const limit = num('limit');
  const used = num('used');
  if (limit !== null && used !== null) {
    return i18n.t('errors.detail.limitReached', { limit, used });
  }

  return fromZodIssues(record.issues);
}

/**
 * A schema rejection, said in the reader's language.
 *
 * The API sends `{ path, code, message, limit }` per issue. `message` is English
 * prose from the schema — "Pick at most 3 labels" — which is exactly what a
 * Persian reader could not be shown, and why this used to fall through to the
 * generic "the server will not accept this" and drop the only useful fact in the
 * response.
 *
 * The other three fields are data. `path` names the field, `code` is zod's own
 * `too_big` / `too_small`, and `limit` is the bound, so the sentence can be
 * rebuilt rather than translated. Only the first issue is shown: a form that
 * reports five problems at once in a toast is a wall of text, and the first is
 * the one somebody will fix.
 */
function fromZodIssues(issues: unknown): string | null {
  if (!Array.isArray(issues) || issues.length === 0) return null;

  const first = issues[0] as { path?: unknown; code?: unknown; limit?: unknown; message?: unknown };
  const path = typeof first.path === 'string' ? first.path : '';
  const code = typeof first.code === 'string' ? first.code : '';
  const limit = typeof first.limit === 'number' ? first.limit : undefined;

  // Most specific: this field, this rule. Then this rule anywhere. Then the
  // schema's own sentence, which is at least true even when it is not Persian.
  for (const key of [`errors.zod.${path}.${code}`, `errors.zod.${code}`]) {
    if (i18n.exists(key)) return i18n.t(key, { limit: limit ?? 0 });
  }

  return typeof first.message === 'string' && first.message.trim() !== '' ? first.message : null;
}
