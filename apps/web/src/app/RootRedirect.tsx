import { Navigate } from 'react-router';

import { PANEL_HOME, panelFor, useSessionStore } from '@/stores/session';

/**
 * `/` decides which panel you belong in, once, and then gets out of the way.
 *
 * The restore itself runs in `Providers`, not here: a person who bookmarked
 * `/app/rewards` never passes through this component, and kicking the exchange
 * off from a route that most sessions skip would leave those sessions waiting on
 * a promise nobody made.
 */
export function RootRedirect() {
  const session = useSessionStore((s) => s.session);
  const restoring = useSessionStore((s) => s.restoring);

  // Nothing at all while the refresh cookie is exchanged. Rendering a redirect
  // here would bounce every reload through /login before the answer arrived.
  if (restoring) return <div className="min-h-dvh bg-desk" aria-busy="true" />;
  if (!session) return <Navigate to="/login" replace />;

  return <Navigate to={PANEL_HOME[panelFor(session.user.roles)]} replace />;
}
