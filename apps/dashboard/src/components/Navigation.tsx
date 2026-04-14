'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { 
  ChartBarIcon,
  ArrowRightOnRectangleIcon,
  UserCircleIcon
} from '@heroicons/react/24/outline';

type CurrentUser = {
  name?: string;
  email?: string;
};

export function Navigation() {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);

  const refreshMe = useCallback(() => {
    let cancelled = false;
    setLoadingUser(true);
    fetch('/api/auth/me', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data?.data) {
          setUser(data.data.user || data.data);
        } else {
          setUser(null);
        }
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingUser(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const cleanup = refreshMe();
    return cleanup;
  }, [refreshMe]);

  // When you navigate after login/logout, refresh user state
  useEffect(() => {
    const cleanup = refreshMe();
    return cleanup;
  }, [pathname, refreshMe]);

  // If cookies change while tab is in background, refetch when returning
  useEffect(() => {
    const onFocus = () => {
      refreshMe();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshMe]);

  const userInitial = useMemo(() => {
    const seed = (user?.name || user?.email || '').trim();
    return seed ? seed.charAt(0).toUpperCase() : '';
  }, [user?.name, user?.email]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setMenuOpen(false);
      router.push('/');
      router.refresh();
    }
  };

  return (
    <nav className="sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-8">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary">
                <ChartBarIcon className="h-5 w-5 text-foreground" />
              </div>
              <span className="text-sm font-semibold tracking-tight text-foreground">
                AI Validator
              </span>
            </div>

          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:block text-xs text-muted-foreground">
              Local dashboard
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-sm font-medium text-foreground"
                aria-label="Account"
              >
                {loadingUser || !user ? (
                  <UserCircleIcon className="h-5 w-5 text-muted-foreground" />
                ) : (
                  <span className="leading-none">{userInitial}</span>
                )}
              </button>

              {menuOpen ? (
                <div className="absolute right-0 mt-2 w-56 rounded-xl border border-border bg-background shadow-sm">
                  {user ? (
                    <div className="p-1">
                      <div className="px-3 py-2">
                        <div className="text-sm font-medium text-foreground">{user.name || 'Account'}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{user.email}</div>
                      </div>
                      <div className="my-1 h-px bg-border" />
                      <Link
                        className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-secondary"
                        href="/dashboard"
                        prefetch={false}
                        onClick={() => setMenuOpen(false)}
                      >
                        Dashboard
                      </Link>
                      <Link
                        className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-secondary"
                        href="/model-providers"
                        prefetch={false}
                        onClick={() => setMenuOpen(false)}
                      >
                        Model Provider API
                      </Link>
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-secondary"
                      >
                        <ArrowRightOnRectangleIcon className="h-4 w-4" />
                        Log out
                      </button>
                    </div>
                  ) : (
                    <div className="p-1">
                      <Link
                        className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-secondary"
                        href="/login"
                        prefetch={false}
                        onClick={() => setMenuOpen(false)}
                      >
                        Sign in
                      </Link>
                      <Link
                        className="block rounded-lg px-3 py-2 text-sm text-foreground hover:bg-secondary"
                        href="/signup"
                        prefetch={false}
                        onClick={() => setMenuOpen(false)}
                      >
                        Create account
                      </Link>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}
