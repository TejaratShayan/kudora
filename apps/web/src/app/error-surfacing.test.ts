import { MutationCache, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/data/http/client';
import { apiErrorMessage } from '@/lib/api-error';
import { initI18n } from '@/i18n';

/**
 * A failed action has to say so.
 *
 * There are 39 mutations in this app and two of them defined an `onError`. The
 * rest rejected into react-query, which stored the error on the mutation and
 * told nobody — the button un-pressed itself and the screen carried on as
 * though nothing had been asked. Every refusal the API writes carefully ("That
 * costs 500ᵏ but you have 340ᵏ left this month") was discarded by the client.
 *
 * These exercise the cache handler's decisions directly: which errors produce a
 * message, which message, and which mutations are left alone because they
 * already speak for themselves.
 */

function clientWithToast(toast: (message: string) => void): QueryClient {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _v, _c, mutation) => {
        if (mutation.meta?.handledLocally === true) return;
        toast(apiErrorMessage(error));
      },
    }),
    defaultOptions: { mutations: { retry: 0 } },
  });
}

async function runFailing(
  client: QueryClient,
  error: Error,
  meta?: Record<string, unknown>,
): Promise<void> {
  await client
    .getMutationCache()
    .build(client, {
      mutationFn: () => {
        throw error;
      },
      ...(meta ? { meta } : {}),
    })
    .execute(undefined)
    .catch(() => undefined);
}

initI18n('en');

describe('failed mutations', () => {
  it('build the sentence from the numbers the server sent', async () => {
    const toast = vi.fn();
    // The server's own prose is English at all 139 throw sites. Its DETAILS are
    // data, and data survives translation.
    await runFailing(
      clientWithToast(toast),
      new ApiError('That costs more than you have', 422, 'VALIDATION_FAILED', {
        required: 500,
        available: 340,
      }),
    );

    expect(toast).toHaveBeenCalledWith(expect.stringContaining('500'));
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('340'));
  });

  it('fall back to the CODE when there are no usable details', async () => {
    const toast = vi.fn();
    await runFailing(clientWithToast(toast), new ApiError('Nope', 403, 'FORBIDDEN'));

    // Coarser than the server's sentence and in the right language, which is the
    // trade this makes deliberately.
    expect(toast).toHaveBeenCalledWith('You do not have permission to do that.');
  });

  it('keep the server message for a code we do not know', async () => {
    const toast = vi.fn();
    // A proxy or gateway error carries no code of ours. Better than a shrug.
    await runFailing(clientWithToast(toast), new ApiError('502 Bad Gateway', 502));

    expect(toast).toHaveBeenCalledWith('502 Bad Gateway');
  });

  it('stay silent for a mutation that reports its own failure', async () => {
    const toast = vi.fn();
    await runFailing(clientWithToast(toast), new ApiError('Too big', 413), {
      handledLocally: true,
    });

    // react-query calls the cache handler AND the mutation's own, so two toasts
    // for one failure is its own kind of broken.
    expect(toast).not.toHaveBeenCalled();
  });

  it('DOES speak for a mutation that only rolls its optimistic update back', async () => {
    const toast = vi.fn();
    // `useCreateRecognition` restores the wallet on failure and says nothing —
    // the balance going back up is not an explanation.
    await runFailing(clientWithToast(toast), new ApiError('One of those labels is unavailable', 422));

    expect(toast).toHaveBeenCalled();
  });
});

/**
 * The point of the whole exercise: a Persian reader is told what happened in
 * Persian. The server's prose is English at all 139 throw sites, so this only
 * works because the code and the details survive translation where the sentence
 * does not.
 */
describe('in Persian', () => {
  it('translates by code rather than quoting the English', async () => {
    await initI18n('en').changeLanguage('fa');
    const toast = vi.fn();

    await runFailing(clientWithToast(toast), new ApiError('You may not do that', 403, 'FORBIDDEN'));

    expect(toast).toHaveBeenCalledWith('اجازهٔ این کار را ندارید.');
    await initI18n('en').changeLanguage('en');
  });

  it('and builds the detailed sentence in Persian too', async () => {
    await initI18n('en').changeLanguage('fa');
    const toast = vi.fn();

    await runFailing(
      clientWithToast(toast),
      new ApiError('costs more than you have', 422, 'VALIDATION_FAILED', {
        required: 500,
        available: 340,
      }),
    );

    const said = toast.mock.calls[0]?.[0] as string;
    // Persian prose, and the amounts still present.
    expect(said).toContain('لازم دارد');
    expect(said).toMatch(/500|۵۰۰/);
    await initI18n('en').changeLanguage('en');
  });
});

/**
 * The reported case, verbatim.
 *
 *   { code: 'VALIDATION_FAILED',
 *     message: 'This recognition is not valid',
 *     details: { issues: [{ path: 'tagIds', message: 'Pick at most 3 labels' }] } }
 *
 * showed "سرور این را نمی‌پذیرد" — technically true and useless. The one fact
 * worth knowing, that the limit is three labels, was in the response and thrown
 * away.
 */
describe('a schema rejection', () => {
  const zodError = (issue: Record<string, unknown>): ApiError =>
    new ApiError('This recognition is not valid', 422, 'VALIDATION_FAILED', {
      issues: [issue],
    });

  it('names the field and the number, in English', async () => {
    await initI18n('en').changeLanguage('en');
    const toast = vi.fn();

    await runFailing(
      clientWithToast(toast),
      zodError({ path: 'tagIds', code: 'too_big', limit: 3, message: 'Pick at most 3 labels' }),
    );

    expect(toast).toHaveBeenCalledWith('Pick at most 3 labels.');
  });

  it('and in Persian', async () => {
    await initI18n('en').changeLanguage('fa');
    const toast = vi.fn();

    await runFailing(
      clientWithToast(toast),
      zodError({ path: 'tagIds', code: 'too_big', limit: 3, message: 'Pick at most 3 labels' }),
    );

    const said = toast.mock.calls[0]?.[0] as string;
    expect(said).toContain('برچسب');
    expect(said).toMatch(/3|۳/);
    await initI18n('en').changeLanguage('en');
  });

  it('falls back to the rule when the field has no sentence of its own', async () => {
    await initI18n('en').changeLanguage('fa');
    const toast = vi.fn();

    await runFailing(
      clientWithToast(toast),
      zodError({ path: 'slug', code: 'too_small', limit: 3, message: 'Too short' }),
    );

    // Generic for the rule, still Persian, still better than the code sentence.
    expect(toast).toHaveBeenCalledWith('از حد مجاز کوتاه‌تر یا کوچک‌تر است.');
    await initI18n('en').changeLanguage('en');
  });

  it("keeps the schema's own sentence when the rule is one we have no words for", async () => {
    await initI18n('en').changeLanguage('en');
    const toast = vi.fn();

    await runFailing(
      clientWithToast(toast),
      zodError({ path: 'x', code: 'custom', message: 'The same label appears twice' }),
    );

    expect(toast).toHaveBeenCalledWith('The same label appears twice');
  });
});
