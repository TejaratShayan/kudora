import { lazy } from 'react';
import { createBrowserRouter } from 'react-router';

import { AppShell } from './AppShell';
import { RouteErrorElement } from './ErrorBoundary';

/**
 * Route-level code splitting.
 *
 * Every route is a separate chunk. The Wall is the only screen most employees
 * ever open, so the leaderboard's table, the rewards grid and — above all — the
 * explorer's graph and Recharts must not be in the first payload.
 *
 * `React.lazy` + `Suspense` in AppShell rather than React Router's `lazy` route
 * property, because the fallback we want is a skeleton that matches the feed,
 * and that lives in the shell.
 */
const WallPage = lazy(() => import('@/routes/wall/WallPage'));
const LeaderboardPage = lazy(() => import('@/routes/leaderboard/LeaderboardPage'));
const RewardsPage = lazy(() => import('@/routes/rewards/RewardsPage'));
const ExplorerPage = lazy(() => import('@/routes/explorer/ExplorerPage'));
const ProfilePage = lazy(() => import('@/routes/profile/ProfilePage'));
// Its own chunk for the same reason as the explorer's: a screen a handful of people
// ever open must not be in the payload the other 70 download.
const AdminPage = lazy(() => import('@/routes/admin/AdminPage'));
const NotFoundPage = lazy(() => import('@/routes/NotFoundPage'));

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteErrorElement />,
    children: [
      { index: true, element: <WallPage /> },
      { path: 'leaderboard', element: <LeaderboardPage /> },
      { path: 'rewards', element: <RewardsPage /> },
      { path: 'explorer', element: <ExplorerPage /> },
      { path: 'people/:userId', element: <ProfilePage /> },
      { path: 'admin', element: <AdminPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
