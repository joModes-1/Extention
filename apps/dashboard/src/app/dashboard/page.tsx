'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';

function ActivityGrid() {
  const weeks = 38;
  const days = 7;

  const data = Array.from({ length: weeks * days }).map((_, i) => {
    const v = (i * 9301 + 49297) % 233280;
    const n = v / 233280;
    return n < 0.7 ? 0 : n < 0.84 ? 1 : n < 0.93 ? 2 : n < 0.98 ? 3 : 4;
  });

  const colors = [
    'bg-secondary',
    'bg-foreground/10',
    'bg-foreground/20',
    'bg-foreground/35',
    'bg-foreground/55'
  ];

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[820px]">
        <div className="grid grid-flow-col gap-1">
          {Array.from({ length: weeks }).map((_, weekIdx) => (
            <div key={weekIdx} className="grid grid-rows-7 gap-1">
              {Array.from({ length: days }).map((__, dayIdx) => {
                const idx = weekIdx * days + dayIdx;
                const level = data[idx] ?? 0;
                return (
                  <div
                    key={dayIdx}
                    className={clsx('h-3 w-3 rounded-sm border border-border', colors[level])}
                  />
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>Fewer</span>
          <div className="flex items-center gap-1">
            {colors.map((c) => (
              <div key={c} className={clsx('h-3 w-3 rounded-sm border border-border', c)} />
            ))}
          </div>
          <span>More</span>
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<{ name: string; email: string } | null>(null);

  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.data) {
          setUser(data.data.user || data.data);
        } else {
          router.push('/login');
        }
      })
      .catch(() => {
        router.push('/login');
      });

  }, [router]);

  return (
    <div className="p-6">
          <div className="mb-6">
            <div className="text-sm font-medium text-muted-foreground">{user?.email || 'Free Plan'}</div>
            <div className="mt-1 text-2xl font-semibold text-foreground">Overview</div>
          </div>

          {/* Plan cards */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-border bg-background p-5">
              <div className="text-xs text-muted-foreground">Pro</div>
              <div className="mt-1 text-sm text-muted-foreground">
                Entry-level plan with access to premium models and unlimited Tab completions.
              </div>
              <button className="mt-4 rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background">
                Upgrade to Pro
              </button>
            </div>
            <div className="rounded-2xl border border-border bg-background p-5">
              <div className="text-xs text-muted-foreground">Pro+</div>
              <div className="mt-1 text-sm text-muted-foreground">
                Get more usage than Pro, unlock higher limits for Agent.
              </div>
              <button className="mt-4 rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary">
                Upgrade to Pro+
              </button>
            </div>
            <div className="rounded-2xl border border-border bg-background p-5">
              <div className="text-xs text-muted-foreground">Ultra</div>
              <div className="mt-1 text-sm text-muted-foreground">
                Maximum value with high usage limits and early access.
              </div>
              <button className="mt-4 rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary">
                Upgrade to Ultra
              </button>
            </div>
          </div>

          {/* Activity */}
          <div className="mt-6 rounded-2xl border border-border bg-background p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs text-muted-foreground">AI Line Edits</div>
                <div className="mt-1 text-2xl font-semibold text-foreground">0</div>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-border bg-background p-1 text-xs">
                <button className="rounded-lg bg-secondary px-3 py-1.5 text-foreground">All</button>
                <button className="rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
                  Tab
                </button>
                <button className="rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
                  Agent
                </button>
              </div>
            </div>

            <div className="mt-5">
              <ActivityGrid />
            </div>
          </div>

          {/* Invite */}
          <div className="mt-6 rounded-2xl border border-border bg-background p-10 text-center">
            <div className="text-sm font-semibold text-foreground">Invite Team Members</div>
            <div className="mt-2 text-sm text-muted-foreground">
              Accelerate your team with admin controls, analytics, and enterprise-grade security.
            </div>
            <button className="mt-6 rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary">
              Invite your team
            </button>
          </div>
    </div>
  );
}
