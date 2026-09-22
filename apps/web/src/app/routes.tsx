import { lazy } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';

import { AppShell } from './AppShell';
import { RouteErrorElement } from './ErrorBoundary';
import { RootRedirect } from './RootRedirect';

/**
 * Four panels, four route trees.
 *
 * They are separate at the URL rather than switched inside one tree, and that
 * buys three things that a single `/` tree with role branches does not:
 *
 *   - a link is unambiguous. `/hr` is the reward queue for whoever opens it, and
 *     an HR colleague can paste it to another without it landing them somewhere
 *     else entirely;
 *   - the entitlement check happens once, in the shell, before any screen inside
 *     requests data it may not read;
 *   - the café panel has no sibling routes to reach by typing. Its tree contains
 *     one screen, so "no balances, no profiles, no feed" is a property of the
 *     route table rather than a promise made by a component.
 *
 * Every screen is its own chunk. The wall is the only one most employees ever
 * open, and the admin settings, the explorer's graph and the counter must not be
 * in the payload the other seventy people download.
 */

const LoginPage = lazy(() => import('@/routes/auth/LoginPage'));
const NotFoundPage = lazy(() => import('@/routes/NotFoundPage'));

/* Employee */
const WallPage = lazy(() => import('@/routes/wall/WallPage'));
const GivePage = lazy(() => import('@/routes/give/GivePage'));
const ProfilePage = lazy(() => import('@/routes/profile/ProfilePage'));
const PeoplePage = lazy(() => import('@/routes/people/PeoplePage'));
const CelebrationsPage = lazy(() => import('@/routes/celebrations/CelebrationsPage'));
const NotificationsPage = lazy(() => import('@/routes/notifications/NotificationsPage'));
const LeaderboardPage = lazy(() => import('@/routes/leaderboard/LeaderboardPage'));
const SurveysPage = lazy(() => import('@/routes/surveys/SurveysPage'));
const ExplorerPage = lazy(() => import('@/routes/explorer/ExplorerPage'));
const RewardsPage = lazy(() => import('@/routes/rewards/RewardsPage'));
const CafePage = lazy(() => import('@/routes/cafe/CafePage'));

/* HR + admin */
const QueuePage = lazy(() => import('@/routes/queue/QueuePage'));
const CataloguePage = lazy(() => import('@/routes/catalogue/CataloguePage'));
const SettingsPage = lazy(() => import('@/routes/settings/SettingsPage'));
const LabelsPage = lazy(() => import('@/routes/labels/LabelsPage'));
const VendorsPage = lazy(() => import('@/routes/vendors/VendorsPage'));
const AllowancesPage = lazy(() => import('@/routes/allowances/AllowancesPage'));
const ModerationPage = lazy(() => import('@/routes/moderation/ModerationPage'));
const AccessPage = lazy(() => import('@/routes/access/AccessPage'));
const PersonnelPage = lazy(() => import('@/routes/personnel/PersonnelPage'));
const RecognitionPage = lazy(() => import('@/routes/recognition/RecognitionPage'));
const ChangeLogPage = lazy(() => import('@/routes/changelog/ChangeLogPage'));
const SurveysAdminPage = lazy(() => import('@/routes/surveys/SurveysAdminPage'));

/* Café */
const PayoutsPage = lazy(() => import('@/routes/payouts/PayoutsPage'));
const CounterPage = lazy(() => import('@/routes/counter/CounterPage'));
const CounterWalletPage = lazy(() => import('@/routes/counter/CounterWalletPage'));
const CounterHistoryPage = lazy(() => import('@/routes/counter/CounterHistoryPage'));

export const router = createBrowserRouter([
  { path: '/', element: <RootRedirect />, errorElement: <RouteErrorElement /> },
  { path: '/login', element: <LoginPage />, errorElement: <RouteErrorElement /> },

  {
    path: '/app',
    element: <AppShell panel="employee" />,
    errorElement: <RouteErrorElement />,
    children: [
      { index: true, element: <WallPage /> },
      { path: 'give', element: <GivePage /> },
      { path: 'me', element: <ProfilePage /> },
      // The index lists everybody; the child is one person. Same noun, and the
      // list is how you reach a colleague whose name you do not already know.
      { path: 'people', element: <PeoplePage /> },
      { path: 'people/:userId', element: <ProfilePage /> },
      { path: 'celebrations', element: <CelebrationsPage /> },
      { path: 'notifications', element: <NotificationsPage /> },
      // Where a recognition notification lands. `r/` rather than `recognitions/`
      // because it is a permalink people paste to each other.
      { path: 'r/:id', element: <RecognitionPage /> },
      { path: 'leaderboard', element: <LeaderboardPage /> },
      { path: 'surveys', element: <SurveysPage /> },
      { path: 'explorer', element: <ExplorerPage /> },
      { path: 'rewards', element: <RewardsPage /> },
      { path: 'cafe', element: <CafePage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },

  {
    path: '/hr',
    element: <AppShell panel="hr" />,
    errorElement: <RouteErrorElement />,
    children: [
      { index: true, element: <QueuePage /> },
      { path: 'catalogue', element: <CataloguePage /> },
      { path: 'vendors', element: <VendorsPage /> },
      { path: 'celebrations', element: <CelebrationsPage /> },
      { path: 'personnel', element: <PersonnelPage /> },
      { path: 'leaderboard', element: <LeaderboardPage /> },
      // Read-only for HR: the composer is an employee affordance and the wall
      // screen reads its own panel to decide whether to offer one.
      { path: 'wall', element: <WallPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },

  {
    path: '/admin',
    element: <AppShell panel="admin" />,
    errorElement: <RouteErrorElement />,
    children: [
      { index: true, element: <SettingsPage /> },
      { path: 'queue', element: <QueuePage /> },
      { path: 'labels', element: <LabelsPage /> },
      { path: 'catalogue', element: <CataloguePage /> },
      { path: 'vendors', element: <VendorsPage /> },
      { path: 'allowances', element: <AllowancesPage /> },
      { path: 'moderation', element: <ModerationPage /> },
      { path: 'access', element: <AccessPage /> },
      { path: 'personnel', element: <PersonnelPage /> },
      { path: 'payouts', element: <PayoutsPage /> },
      { path: 'changelog', element: <ChangeLogPage /> },
      // The admin's survey screen WRITES them; the employee one answers them.
      // Same noun, two different jobs, so two different components.
      { path: 'surveys', element: <SurveysAdminPage /> },
      { path: 'leaderboard', element: <LeaderboardPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },

  {
    path: '/counter',
    element: <AppShell panel="cafe" />,
    errorElement: <RouteErrorElement />,
    children: [
      { index: true, element: <CounterPage /> },
      /**
       * The scanner stays the index route, so the device idles on the screen it
       * spends its day on rather than on the café's balance.
       */
      { path: 'wallet', element: <CounterWalletPage /> },
      { path: 'history', element: <CounterHistoryPage /> },
      // Not a 404 page: a café operator who mistypes a URL on a counter device
      // should land back on the scanner, not on a screen with a link on it.
      { path: '*', element: <Navigate to="/counter" replace /> },
    ],
  },

  { path: '*', element: <NotFoundPage />, errorElement: <RouteErrorElement /> },
]);
