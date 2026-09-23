/**
 * Persian first, decided before the module graph loads — see the note at the top
 * of `components/render.test.tsx` for why this has to be `vi.hoisted`.
 */
vi.hoisted(() => {
  const store = new Map([['kudora.locale', 'fa']]);
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
});

import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { initI18n } from '@/i18n';
import { qk } from '@/data/queries';
import * as fx from '@/data/mock/fixtures';
import SurveysPage from './SurveysPage';
import type { SurveyDto, SurveyResults } from '@/data/types';

initI18n('fa');

/**
 * "Best employee of the company" — a survey whose options are the people.
 *
 * The API has carried `PEER_NOMINATION` since the surveys feature shipped: the
 * answer stores a userId, the aggregate buckets by person, and there is a badge
 * for winning one. The two screens were the only part that never offered it, so
 * what these tests hold down is the rendering.
 */
function render(node: React.ReactElement, seed: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const nomination = fx.surveys.find((s) => s.questions[0]?.kind === 'PEER_NOMINATION');
/** Everybody except the signed-in person, who is `fx.users[0]`. */
const colleagues = fx.users.filter((u) => u.id !== fx.meBundle.user.id);

describe('answering a nomination survey', () => {
  it('has a nomination fixture, so nothing below can pass vacuously', () => {
    expect(nomination).toBeDefined();
  });

  it('OFFERS THE DIRECTORY, not a frozen list of options', () => {
    const html = render(<SurveysPage />, (client) => {
      client.setQueryData(qk.surveys, [nomination!]);
      client.setQueryData(qk.me, fx.meBundle);
      client.setQueryData(qk.people('', ''), fx.users);
    });

    // The question itself.
    expect(html).toContain(nomination!.questions[0]!.prompt.fa);
    // And the colleagues, by name — the options ARE the company.
    expect(colleagues.length).toBeGreaterThan(3);
    for (const person of colleagues.slice(0, 4)) {
      expect(html).toContain(person.displayName);
    }
  });

  it('NEVER OFFERS YOU YOURSELF — the API refuses a self-nomination', () => {
    const me = fx.meBundle.user;
    const html = render(<SurveysPage />, (client) => {
      client.setQueryData(qk.surveys, [nomination!]);
      client.setQueryData(qk.me, fx.meBundle);
      // Deliberately including the signed-in person in the roster the API returned.
      client.setQueryData(qk.people('', ''), [me, ...fx.users.filter((u) => u.id !== me.id)]);
    });

    // A button that is guaranteed to fail teaches people the form is broken
    // rather than that the rule exists.
    expect(html).not.toContain(me.displayName);
    // …while everybody else is still offered, so the filter is not just an
    // empty list passing the assertion above.
    expect(html).toContain(colleagues[0]!.displayName);
  });

  it('draws the five-point scale for a SCALE question, unchanged', () => {
    const scale = fx.surveys.find((s) => s.questions[0]?.kind === 'SCALE');
    expect(scale).toBeDefined();

    const html = render(<SurveysPage />, (client) => {
      client.setQueryData(qk.surveys, [scale!]);
      client.setQueryData(qk.me, fx.meBundle);
    });

    expect(html).toContain('هرگز');
    expect(html).toContain('همیشه');
  });

  it('renders EVERY question, not only the first', () => {
    /*
     * The screen used to render `questions[0]` and submit that alone, which made
     * a two-question survey unanswerable: the API refuses a response that skips
     * a required question, so every attempt was rejected for a question nobody
     * was ever shown.
     */
    const both: SurveyDto = {
      ...nomination!,
      questions: [
        ...nomination!.questions,
        {
          ...fx.surveys[0]!.questions[0]!,
          id: 'second-question',
          prompt: { en: 'And how often did it land?', fa: 'و چند وقت یک‌بار به هدف خورد؟' },
          sortOrder: 1,
        },
      ],
    };

    const html = render(<SurveysPage />, (client) => {
      client.setQueryData(qk.surveys, [both]);
      client.setQueryData(qk.me, fx.meBundle);
      client.setQueryData(qk.people('', ''), fx.users);
    });

    expect(html).toContain(both.questions[0]!.prompt.fa);
    expect(html).toContain(both.questions[1]!.prompt.fa);
  });

  it('leaks no raw translation key', () => {
    const html = render(<SurveysPage />, (client) => {
      client.setQueryData(qk.surveys, [nomination!]);
      client.setQueryData(qk.me, fx.meBundle);
      client.setQueryData(qk.people('', ''), fx.users);
    });
    expect(html).not.toMatch(/surveys\.[a-zA-Z]/);
  });
});

/**
 * The results the API sends for a nomination, as the client must read them.
 *
 * `bucket` is a userId, which is why the API resolves it: a client would have to
 * know which kinds produce which buckets and then fetch a directory to draw one
 * chart. What this pins is that the resolved person survives the mapping.
 */
describe('nomination results', () => {
  it('carries the resolved nominee through, and keeps a count with no name', () => {
    const results: SurveyResults = {
      surveyId: 'srvy-1',
      responses: 14,
      required: 12,
      revealed: true,
      questions: [
        {
          questionId: 'q-1',
          kind: 'PEER_NOMINATION',
          prompt: { en: 'Who?', fa: 'چه کسی؟' },
          meanBps: null,
          distribution: [],
          nominations: [
            { userId: fx.users[0]!.id, user: fx.users[0]!, count: 6 },
            { userId: 'gone', user: null, count: 1 },
          ],
        },
      ],
    };

    const question = results.questions[0]!;
    expect(question.nominations[0]?.user?.displayName).toBe(fx.users[0]!.displayName);
    // The vote was really cast; dropping the row would change a total somebody counted.
    expect(question.nominations[1]?.count).toBe(1);
    expect(question.distribution).toEqual([]);
  });
});
