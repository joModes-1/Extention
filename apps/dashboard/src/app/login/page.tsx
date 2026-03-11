'use client';

export const dynamic = 'force-dynamic';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';

function LoginInner() {
  const router = useRouter();
  const search = useSearchParams();
  const nextPath = search.get('next') || '/dashboard';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authData, setAuthData] = useState<{ accessToken: string; refreshToken: string; user: { email: string; id: string } } | null>(null);

  // Check if this is an IDE login flow
  const ideType = search.get('ide');
  const redirectUri = search.get('redirect');
  const isIdeFlow = Boolean(ideType && redirectUri);

  // Check if user is already authenticated
  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (data?.data?.user) {
            setIsAuthenticated(true);
            setAuthData({
              accessToken: data.data.accessToken || '',
              refreshToken: data.data.refreshToken || '',
              user: data.data.user
            });
          }
        }
      } catch {
        // Not authenticated
      } finally {
        setAuthChecked(true);
      }
    }
    checkAuth();
  }, []);

  // Handle IDE redirect with fallback
  function redirectToIde(data: typeof authData) {
    if (!data || !redirectUri) return;

    const { accessToken, refreshToken, user } = data;
    const ideUrl = `${redirectUri}?accessToken=${encodeURIComponent(accessToken)}&refreshToken=${encodeURIComponent(refreshToken)}&email=${encodeURIComponent(user.email)}&userId=${user.id}`;

    // Try multiple methods to open the IDE protocol
    window.location.assign(ideUrl);

    // Create a hidden iframe as fallback
    setTimeout(() => {
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = ideUrl;
      document.body.appendChild(iframe);
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 100);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.error?.message || 'Invalid credentials';
        setError(msg);
        return;
      }

      // If IDE flow, redirect to IDE protocol with tokens
      if (isIdeFlow && data?.data) {
        redirectToIde(data.data);
        return;
      }

      // Normal web flow
      router.replace(nextPath);
    } finally {
      setLoading(false);
    }
  }

  // Show loading while checking auth
  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 px-4">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-2 text-gray-600 dark:text-gray-400">Checking authentication...</p>
        </div>
      </div>
    );
  }

  // If already authenticated and IDE flow, show return-to-IDE UI
  if (isAuthenticated && isIdeFlow && authData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 px-4">
        <div className="w-full max-w-md bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow p-6">
          <div className="text-center">
            <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-full bg-green-100 dark:bg-green-900 mb-4">
              <svg className="h-6 w-6 text-green-600 dark:text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-white mb-2">Already Signed In</h1>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
              You are logged in as <strong>{authData.user.email}</strong>.<br />
              Click below to return to {ideType === 'windsurf' ? 'Windsurf' : 'VS Code'}.
            </p>

            <div className="space-y-3">
              <button
                onClick={() => redirectToIde(authData)}
                className="w-full rounded-md bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 font-medium"
              >
                Open {ideType === 'windsurf' ? 'Windsurf' : 'VS Code'}
              </button>

              <Link
                href="/dashboard"
                className="block w-full rounded-md border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 px-3 py-2 font-medium text-center hover:bg-gray-50 dark:hover:bg-gray-700"
              >
                Go to Dashboard
              </Link>

              <form action="/api/auth/logout" method="POST" className="block">
                <button
                  type="submit"
                  className="w-full rounded-md text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 px-3 py-2 font-medium text-sm"
                >
                  Sign out and use different account
                </button>
              </form>
            </div>

            <p className="mt-4 text-xs text-gray-500 dark:text-gray-500">
              If the IDE doesn't open automatically, check for a popup blocker notification and allow the redirect.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // If already authenticated (normal web flow), redirect to dashboard
  if (isAuthenticated && !isIdeFlow) {
    router.replace(nextPath);
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 px-4">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-2 text-gray-600 dark:text-gray-400">Redirecting to dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 px-4">
      <div className="w-full max-w-md bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Sign in</h1>
          <Link className="text-sm text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white" href="/signup">
            Create account
          </Link>
        </div>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Use your AI Validator account</p>

        {isIdeFlow && (
          <div className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 rounded-md">
            <p className="text-sm text-blue-800 dark:text-blue-300">
              <strong>Connecting to {ideType === 'windsurf' ? 'Windsurf' : 'VS Code'}</strong><br />
              Sign in to authorize the extension.
            </p>
          </div>
        )}

        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Email</label>
            <input
              className="mt-1 w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white px-3 py-2"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Password</label>
            <input
              type="password"
              className="mt-1 w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white px-3 py-2"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>

          {error ? (
            <div className="text-sm text-red-600">{error}</div>
          ) : null}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-3 py-2 font-medium"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}
