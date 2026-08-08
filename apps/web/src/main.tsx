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
