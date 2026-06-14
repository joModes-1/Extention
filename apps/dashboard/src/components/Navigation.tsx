'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { 
  ChartBarIcon,
  UserCircleIcon,
  ArrowRightOnRectangleIcon,
  ChevronDownIcon,
  SparklesIcon,
  CommandLineIcon,
  CheckIcon,
  BookOpenIcon,
  DocumentTextIcon,
  ArrowRightIcon
} from '@heroicons/react/24/outline';
import clsx from 'clsx';

type CurrentUser = {
  name?: string;
  email?: string;
};

function NavDropdown({
  label,
  items,
  isOpen,
  onToggle
}: {
  label: string;
  items: { label: string; href: string; description?: string; icon?: React.ReactNode }[];
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="relative">
      <button
        onMouseEnter={() => onToggle()}
        className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        {label}
        <ChevronDownIcon className={clsx('h-4 w-4 transition-transform', isOpen && 'rotate-180')} />
      </button>
      {isOpen && (
        <div
          className="absolute top-full left-0 mt-2 w-72 rounded-2xl border border-border bg-background/95 backdrop-blur-xl p-2 shadow-2xl z-50 animate-in fade-in slide-in-from-top-2"
          onMouseLeave={() => onToggle()}
        >
          <div className="p-2 mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/60">
            Resources & Tools
          </div>
          {items.map((item, idx) => (
            <Link
              key={idx}
              href={item.href}
              className="flex items-start gap-4 rounded-xl px-3 py-3 hover:bg-secondary transition-all"
            >
              <div className="mt-1 flex h-9 w-9 items-center justify-center rounded-lg bg-secondary/50 text-foreground">
                {item.icon}
              </div>
              <div>
                <div className="text-sm font-semibold text-foreground">{item.label}</div>
                {item.description && (
                  <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{item.description}</div>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Navigation() {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);

  const refreshMe = useCallback(() => {
    let cancelled = false;
    setLoadingUser(true);
    fetch('/api/auth/me')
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

  // Fetch user once on mount (A-P2-02).
  // The second useEffect keyed on [pathname, refreshMe] was removed — it triggered
  // a /api/auth/me round-trip on every client-side navigation.
  useEffect(() => {
    const cleanup = refreshMe();
    return cleanup;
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

  const featureItems = [
    {
      label: 'Intelligent Code Review',
      href: '/#features',
      description: 'Human-like analysis of logic and architecture',
      icon: <SparklesIcon className="h-5 w-5 text-amber-500" />
    },
    {
      label: 'Seamless Integration',
      href: '/#features',
      description: 'Works inside VS Code with minimal friction',
      icon: <CommandLineIcon className="h-5 w-5 text-blue-500" />
    },
    {
      label: 'Zero-Config Setup',
      href: '/#features',
      description: 'Start reviewing in under 60 seconds',
      icon: <CheckIcon className="h-5 w-5 text-green-500" />
    }
  ];

  const docItems = [
    {
      label: 'Quick Start',
      href: '/docs/getting-started',
      description: 'Get Villa Code running in minutes',
      icon: <BookOpenIcon className="h-5 w-5 text-purple-500" />
    },
    {
      label: 'VS Code Extension',
      href: '/docs/vscode-extension',
      description: 'Deep dive into features and shortcuts',
      icon: <CommandLineIcon className="h-5 w-5 text-blue-500" />
    },
    {
      label: 'Architecture Guide',
      href: '/docs/api-reference',
      description: 'How Villa Code processes your data',
      icon: <DocumentTextIcon className="h-5 w-5 text-green-500" />
    }
  ];

  // Don't show global navigation in specific layouts if needed, but here we unify.
  // We can skip if it's the dashboard layout which has its own sidebar.
  if (pathname.startsWith('/dashboard') || pathname.startsWith('/settings') || pathname.startsWith('/admin')) {
      // For dashboard pages, we might want a different top bar or none if the sidebar handles it.
      // But the user said "unified", so we keep it or adapt it.
  }

  return (
    <nav className="sticky top-0 z-50 glass border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-8">
            <Link href="/" className="flex items-center gap-2.5 group">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-foreground group-hover:scale-105 transition-transform">
                <ChartBarIcon className="h-6 w-6 text-background" />
              </div>
              <span className="text-xl font-bold tracking-tight text-foreground">Villa Code</span>
            </Link>

            {/* Desktop Nav */}
            <div className="hidden md:flex items-center gap-4">
              <Link href="/about" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
                About
              </Link>
              <NavDropdown
                label="Product"
                items={featureItems}
                isOpen={openDropdown === 'product'}
                onToggle={() => setOpenDropdown(openDropdown === 'product' ? null : 'product')}
              />
              <NavDropdown
                label="Developers"
                items={docItems}
                isOpen={openDropdown === 'developers'}
                onToggle={() => setOpenDropdown(openDropdown === 'developers' ? null : 'developers')}
              />
              <Link href="/health" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
                Status
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-6">
            {!loadingUser && user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-sm font-bold text-background shadow-lg hover:scale-105 transition-all"
                >
                  {userInitial || <UserCircleIcon className="h-5 w-5" />}
                </button>

                {menuOpen && (
                  <div className="absolute right-0 mt-4 w-64 rounded-2xl border border-border bg-background/95 backdrop-blur-xl p-2 shadow-2xl animate-in fade-in slide-in-from-top-2">
                    <div className="px-4 py-3">
                      <div className="text-sm font-bold text-foreground">{user.name || 'Developer'}</div>
                      <div className="text-[11px] text-muted-foreground font-medium truncate">{user.email}</div>
                    </div>
                    <div className="h-px bg-border my-1 mx-2" />
                    <Link
                      href="/dashboard"
                      className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-foreground hover:bg-secondary transition-colors"
                      onClick={() => setMenuOpen(false)}
                    >
                      <ChartBarIcon className="h-4 w-4" />
                      Dashboard
                    </Link>
                    <button
                      onClick={handleLogout}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-red-500 hover:bg-red-500/10 transition-colors text-left"
                    >
                      <ArrowRightOnRectangleIcon className="h-4 w-4" />
                      Log out
                    </button>
                  </div>
                )}
              </div>
            ) : !loadingUser ? (
              <div className="flex items-center gap-6">
                <Link href="/login" className="text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors">
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-full bg-foreground px-5 py-2 text-sm font-bold text-background hover:bg-foreground/90 transition-all shadow-lg active:scale-95"
                >
                  Join the Beta
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
              </div>
            ) : (
              <div className="h-9 w-9 rounded-full bg-secondary animate-pulse" />
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
