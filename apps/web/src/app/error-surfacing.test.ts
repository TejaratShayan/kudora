import { MutationCache, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/data/http/client';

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

/** Mirrors Providers.tsx. Kept in step by the test below that asserts the copy. */
function messageFor(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.message.trim() !== '') return error.message;
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return fallback;
}

function clientWithToast(toast: (message: string) => void): QueryClient {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _v, _c, mutation) => {
        if (mutation.meta?.handledLocally === true) return;
        toast(messageFor(error, 'That did not load'));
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

describe('failed mutations', () => {
  it('surface the message the SERVER wrote, not a generic one', async () => {
    const toast = vi.fn();
    await runFailing(
      clientWithToast(toast),
      new ApiError('That costs 500ᵏ but you have 340ᵏ left this month', 422, 'VALIDATION_FAILED'),
    );

    // The API's sentences are written for the person who hit the rule. Replacing
    // them with "something went wrong" throws away the only part that explains.
    expect(toast).toHaveBeenCalledWith('That costs 500ᵏ but you have 340ᵏ left this month');
  });

  it('fall back to the translated message when there is no server sentence', async () => {
    const toast = vi.fn();
    // A dropped connection never reaches the API, so there is nothing to quote.
    await runFailing(clientWithToast(toast), new TypeError(''));

    expect(toast).toHaveBeenCalledWith('That did not load');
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

    expect(toast).toHaveBeenCalledWith('One of those labels is unavailable');
  });
});

/**
 * `messageFor` above is a copy of the one in Providers.tsx, because the real one
 * is a module-private function inside a component file. A copy that drifts is
 * worse than no test, so this asserts the original still looks the way the copy
 * assumes.
 */
describe('the handler under test is the one that ships', () => {
  it('Providers still prefers the server message and opts out on meta', async () => {
    const source = await import('node:fs').then(({ readFileSync }) =>
      readFileSync(new URL('./Providers.tsx', import.meta.url), 'utf8'),
    );

    expect(source).toContain('mutationCache: new MutationCache(');
    expect(source).toContain("mutation.meta?.handledLocally === true");
    expect(source).toContain('if (error instanceof ApiError && error.message.trim()');
    expect(source).toContain("i18n.t('errors.loadFailed')");
  });
});
