'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowRightOnRectangleIcon,
  BellIcon,
  ChartBarIcon,
  CogIcon,
  ExclamationCircleIcon,
  HomeIcon,
  KeyIcon,
  ReceiptPercentIcon,
  ShieldCheckIcon,
  UserCircleIcon
} from '@heroicons/react/24/outline';
import clsx from 'clsx';

function SidebarItem({
  href,
  icon: Icon,
  label,
  active
}: {
  href: string;
  icon: React.ElementType;
  label: string;
  active?: boolean;
}) {
  return (
    <Link
      href={href}
      className={clsx(
        'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
        active
          ? 'bg-foreground/10 text-foreground'
          : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
      )}
    >
      <Icon className="h-5 w-5" />
      {label}
    </Link>
  );
}

function SidebarSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <div className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground/60">
        {title}
      </div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<{ name?: string; email?: string; role?: string } | null>(null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data?.success && data?.data) {
          setUser(data.data.user || data.data);
        } else {
          router.push('/login');
        }
      })
      .catch(() => {
        router.push('/login');
      });
  }, [router]);

  const userInitial = useMemo(() => {
    const seed = (user?.name || user?.email || '').trim();
    return seed ? seed.charAt(0).toUpperCase() : 'U';
  }, [user?.name, user?.email]);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  };

  return (
    <div className="flex min-h-screen bg-background">
      <aside className="fixed left-0 top-0 z-30 h-full w-60 border-r border-border bg-background">
        <div className="border-b border-border p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-foreground/10 text-sm font-semibold text-foreground">
              {userInitial}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">
                {user?.name || 'User'}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {user?.email || 'user@example.com'}
              </div>
            </div>
          </div>
        </div>

        <nav className="p-3">
          <SidebarSection title="General">
            <SidebarItem href="/dashboard" icon={HomeIcon} label="Overview" active={pathname === '/dashboard'} />
          </SidebarSection>

          <SidebarSection title="Account">
            <SidebarItem href="/notifications" icon={BellIcon} label="Notifications" active={pathname === '/notifications'} />
            <SidebarItem href="/billing" icon={ReceiptPercentIcon} label="Billing & Invoices" active={pathname.startsWith('/billing')} />
            <SidebarItem href="/settings" icon={CogIcon} label="Settings" active={pathname === '/settings'} />
          </SidebarSection>

          <SidebarSection title="System">
            <SidebarItem href="/health" icon={ShieldCheckIcon} label="Health Status" active={pathname === '/health'} />
            <SidebarItem
              href="/model-providers"
              icon={KeyIcon}
              label="Model Provider API"
              active={pathname === '/model-providers'}
            />
            <SidebarItem href="/usage" icon={ChartBarIcon} label="Usage & Plan" active={pathname === '/usage'} />
          </SidebarSection>

          <SidebarSection title="Support">
            <SidebarItem href="/report-issue" icon={ExclamationCircleIcon} label="Report an Issue" active={pathname === '/report-issue'} />
          </SidebarSection>

          {user?.role === 'admin' && (
            <SidebarSection title="Admin">
              <SidebarItem href="/admin" icon={UserCircleIcon} label="Admin Panel" active={pathname.startsWith('/admin')} />
            </SidebarSection>
          )}
        </nav>

        <div className="absolute bottom-0 left-0 right-0 border-t border-border p-3">
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <ArrowRightOnRectangleIcon className="h-5 w-5" />
            Log out
          </button>
        </div>
      </aside>

      <main className="ml-60 flex-1">
        <header className="sticky top-0 z-20 border-b border-border bg-background/80 backdrop-blur px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-foreground">AI Validator</div>
              <div className="text-xs text-muted-foreground">Dashboard</div>
            </div>

          </div>
        </header>

        <div className="px-6 py-6">{children}</div>
      </main>
    </div>
  );
}
