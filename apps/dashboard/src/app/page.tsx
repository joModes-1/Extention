'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowRightIcon,
  ChartBarIcon,
  CodeBracketIcon,
  CpuChipIcon,
  ShieldCheckIcon
} from '@heroicons/react/24/outline';
import clsx from 'clsx';

function ActivityGrid() {
  const weeks = 38;
  const days = 7;

  const data = useMemo(() => {
    // deterministic pseudo-random based on index (keeps UI stable)
    const cells: number[] = [];
    for (let i = 0; i < weeks * days; i += 1) {
      const v = (i * 9301 + 49297) % 233280;
      const n = v / 233280;
      const level = n < 0.62 ? 0 : n < 0.8 ? 1 : n < 0.92 ? 2 : n < 0.98 ? 3 : 4;
      cells.push(level);
    }
    return cells;
  }, []);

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
        <div className="mt-3 flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <span>Less</span>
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

export default function HomePage() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <main className="pb-16 pt-10">
          <section className="rounded-2xl border border-border bg-secondary/40 p-8">
            <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
              <div>
                <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
                  Validate code with confidence.
                </h1>
                <p className="mt-4 max-w-xl text-base text-muted-foreground">
                  AI Validator helps you detect risky changes, measure reliability, and keep your team’s
                  automation safe. Start small, scale later.
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background"
                  >
                    Get started
                    <ArrowRightIcon className="h-4 w-4" />
                  </Link>
                  <Link
                    href="#features"
                    className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                  >
                    Learn more
                  </Link>
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-background p-6">
                <div className="text-sm font-medium text-foreground">Account activity</div>
                <div className="mt-1 text-xs text-muted-foreground">Analytics update every few hours</div>
                <div className="mt-6 rounded-xl border border-border bg-background p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium text-foreground">Lines validated</div>
                      <div className="mt-1 text-xs text-muted-foreground">Last 12 months</div>
                    </div>
                    <div className="rounded-full bg-secondary px-3 py-1 text-xs text-foreground">
                      1 day streak
                    </div>
                  </div>
                  <div className="mt-4">
                    <ActivityGrid />
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section id="features" className="mt-12">
            <div className="flex items-end justify-between gap-6">
              <div>
                <h2 className="text-2xl font-semibold text-foreground">Features</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  The essentials you need. Nothing enterprise-only.
                </p>
              </div>
            </div>

            <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-2xl border border-border bg-background p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary">
                  <CodeBracketIcon className="h-5 w-5 text-foreground" />
                </div>
                <div className="mt-4 text-sm font-semibold text-foreground">Code validation</div>
                <div className="mt-1 text-sm text-muted-foreground">
                  Validate changes with consistent rules and clear results.
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-background p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary">
                  <ChartBarIcon className="h-5 w-5 text-foreground" />
                </div>
                <div className="mt-4 text-sm font-semibold text-foreground">Usage insights</div>
                <div className="mt-1 text-sm text-muted-foreground">
                  See what’s happening over time with simple charts.
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-background p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary">
                  <CpuChipIcon className="h-5 w-5 text-foreground" />
                </div>
                <div className="mt-4 text-sm font-semibold text-foreground">Health checks</div>
                <div className="mt-1 text-sm text-muted-foreground">
                  Keep your services healthy with a lightweight status view.
                </div>
              </div>
            </div>
          </section>

          <section className="mt-12 grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-border bg-background p-6 lg:col-span-2">
              <div className="text-sm font-semibold text-foreground">How it works</div>
              <div className="mt-2 text-sm text-muted-foreground">
                Connect your API, sign in, and start validating. The dashboard stays private; this page stays public.
              </div>
              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                {[
                  { title: 'Sign in', desc: 'Create an account and get access.' },
                  { title: 'Validate', desc: 'Run validations and review results.' },
                  { title: 'Monitor', desc: 'Track usage and service health.' }
                ].map((s) => (
                  <div key={s.title} className="rounded-xl border border-border bg-secondary/30 p-4">
                    <div className="text-sm font-medium text-foreground">{s.title}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{s.desc}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-background p-6">
              <div className="text-sm font-semibold text-foreground">Quick links</div>
              <div className="mt-4 grid gap-2 text-sm">
                <Link className="rounded-lg px-3 py-2 hover:bg-secondary" href="/login">
                  Sign in
                </Link>
                <Link className="rounded-lg px-3 py-2 hover:bg-secondary" href="/validate">
                  Validate code
                </Link>
                <Link className="rounded-lg px-3 py-2 hover:bg-secondary" href="/dashboard">
                  Go to dashboard
                </Link>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
