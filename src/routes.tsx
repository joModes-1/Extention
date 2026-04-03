import type { RouteObject } from 'react-router';
import React from 'react';

import App from './App';
import { ProtectedRoute } from './routes/protected-route';

// Lazy load route components
const Home = React.lazy(() => import('./routes/home'));
const ReviewPage = React.lazy(() => import('./routes/review/review'));
const IssuesPage = React.lazy(() => import('./routes/review/issues'));
const RepositoriesPage = React.lazy(() => import('./routes/repositories'));
const Profile = React.lazy(() => import('./routes/profile'));
const Settings = React.lazy(() => import('./routes/settings'));
const Login = React.lazy(() => import('./routes/login'));
const WorkspacePage = React.lazy(() => import('./routes/workspace/workspace'));

const routes = [
  {
    path: '/',
    Component: App,
    children: [
      {
        index: true,
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <Home />
          </React.Suspense>
        ),
      },
      {
        path: 'review/:repoId?',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <ProtectedRoute>
              <ReviewPage />
            </ProtectedRoute>
          </React.Suspense>
        ),
      },
      {
        path: 'review/:repoId/issues',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <ProtectedRoute>
              <IssuesPage />
            </ProtectedRoute>
          </React.Suspense>
        ),
      },
      {
        path: 'repositories',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <ProtectedRoute>
              <RepositoriesPage />
            </ProtectedRoute>
          </React.Suspense>
        ),
      },
      {
        path: 'profile',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <ProtectedRoute>
              <Profile />
            </ProtectedRoute>
          </React.Suspense>
        ),
      },
      {
        path: 'settings',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <ProtectedRoute>
              <Settings />
            </ProtectedRoute>
          </React.Suspense>
        ),
      },
      {
        path: 'workspace/:workspaceId',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <ProtectedRoute>
              <WorkspacePage />
            </ProtectedRoute>
          </React.Suspense>
        ),
      },
      {
        path: 'login',
        element: (
          <React.Suspense fallback={<div className="p-8">Loading...</div>}>
            <Login />
          </React.Suspense>
        ),
      },
    ],
  },
] satisfies RouteObject[];

export { routes };
