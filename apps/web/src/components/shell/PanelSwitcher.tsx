import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';

import { PANEL_HOME, panelsFor, useRoles, type Panel } from '@/stores/session';

/**
 * Crossing between the panels you are entitled to.
 *
 * This is NOT the prototype's dev-only role switcher. It never grants a role:
 * `panelsFor` reads the roles the server resolved, so an administrator who wants
 * to look at the employee wall gets a way across, and an employee sees no
 * control at all because there is nowhere for them to go.
 *
 * A café-only operator likewise sees nothing, since their entitlement is exactly
 * one panel — which is the same fact the guard enforces, expressed as an absent
 * control rather than a disabled one.
 */
export function PanelSwitcher({ current }: { current: Panel }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const roles = useRoles();
  const panels = panelsFor(roles);

  if (panels.length < 2) return null;

  return (
    <div className="seg-track w-full" role="group" aria-label={t('panel.switch')}>
      {panels.map((panel) => (
        <button
          key={panel}
          type="button"
          aria-pressed={panel === current}
          onClick={() => void navigate(PANEL_HOME[panel])}
          className="seg-item flex-1 px-2 py-1 text-xs"
        >
          {t(`panel.${panel}`)}
        </button>
      ))}
    </div>
  );
}
