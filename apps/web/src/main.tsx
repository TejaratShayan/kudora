import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';

import './styles/global.css';
import { Providers } from './app/Providers';
import { ErrorBoundary } from './app/ErrorBoundary';
import { router } from './app/routes';

const container = document.getElementById('root');
if (!container) throw new Error('#root is missing from index.html');

createRoot(container).render(
  <StrictMode>
    {/*
      The outermost boundary catches anything that breaks before the router can
      render its own — a bad locale resource, a failed theme import. Inside the
      shell there is a second, narrower boundary so a broken route keeps the
      header and the composer alive.
    */}
    <ErrorBoundary
      // Deliberately untranslated: this boundary is outside the i18n provider,
      // so anything that reaches it cannot assume translations loaded.
      fallback={(error) => (
        <div style={{ padding: '3rem 1.5rem', maxWidth: '42rem', margin: '0 auto' }}>
          <h1 style={{ fontSize: 22, marginBottom: 8 }}>Kudora could not start</h1>
          <p style={{ opacity: 0.75, marginBottom: 16 }}>
            Reload the page. If it keeps happening, send this to the platform team.
          </p>
          <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap', opacity: 0.6 }}>
            {error.stack ?? error.message}
          </pre>
        </div>
      )}
    >
      <Providers>
        <RouterProvider router={router} />
      </Providers>
    </ErrorBoundary>
  </StrictMode>,
);

/*
 * The service worker, registered after load.
 *
 * Deliberately not awaited and deliberately not blocking: registration failing
 * costs the offline shell and the install prompt, and nothing else. An app that
 * refuses to start because a worker did not register would be trading its whole
 * function for an enhancement.
 *
 * Only in production builds — a worker caching a dev bundle serves yesterday's
 * code back to the person editing it, which is a genuinely maddening hour.
 */
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      /* No offline shell and no install prompt. The app works regardless. */
    });
  });
}
