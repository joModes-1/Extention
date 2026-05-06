'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';

interface ActivityData {
  date: string;
  total: number;
  linesReviewed?: number;
}

interface PlanMe {
  plan: string;
  planName: string;
  priceLabel: string;
  description: string;
}

function ActivityGrid({ activityData }: { activityData: ActivityData[] }) {
  const weeks = 38;
  const days = 7;

  const data = useMemo(() => {
    const cells: number[] = [];
    const today = new Date();

    const dateMap = new Map(
      activityData.map(d => {
        const date = new Date(d.date);
        const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
        return [key, d.linesReviewed ?? d.total];
      })
    );

    for (let i = weeks * days - 1; i >= 0; i--) {
      const date = new Date(today);
      date.setDate(date.getDate() - i);
      const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      const lines = dateMap.get(key) || 0;

      const level = lines === 0 ? 0 :
                   lines < 50 ? 1 :
                   lines < 200 ? 2 :
                   lines < 500 ? 3 : 4;
      cells.push(level);
    }

    return cells;
  }, [activityData]);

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
  const [plan, setPlan] = useState<PlanMe | null>(null);
  const [credits, setCredits] = useState<{ creditBalance: number; totalUsed: number } | null>(null);
  const [activityData, setActivityData] = useState<ActivityData[]>([]);
  const [showReport, setShowReport] = useState(false);
  const [reportForm, setReportForm] = useState({ type: 'bug', title: '', description: '' });
  const [reportStatus, setReportStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const refreshCredits = () => {
    fetch('/api/v1/usage/credits')
      .then((res) => res.json())
      .then((data) => {
        if (data?.success) setCredits(data.data);
      })
      .catch(() => {});
  };

  useEffect(() => {
    fetch('/api/auth/me')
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

    fetch('/api/v1/plan/me')
      .then((res) => res.json())
      .then((data) => {
        if (data?.success) setPlan(data.data);
      })
      .catch(() => {});

    refreshCredits();

    fetch('/api/usage/history?days=266')
      .then((res) => res.json())
      .then((data) => {
        if (data?.success && data.data?.history) {
          setActivityData(data.data.history);
        }
      })
      .catch(() => {});

    // Poll credits every 30s and refresh when tab becomes visible
    const interval = setInterval(refreshCredits, 30000);
    const onVisible = () => { if (document.visibilityState === 'visible') refreshCredits(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router]);

  const tokenPct = useMemo(() => {
    if (!credits) return 0;
    const total = credits.creditBalance + credits.totalUsed;
    if (total === 0) return 0;
    return Math.min(100, Math.round((credits.totalUsed / total) * 100));
  }, [credits]);

  const totalLinesReviewed = useMemo(() =>
    activityData.reduce((sum, d) => sum + (d.linesReviewed ?? 0), 0),
  [activityData]);

  const submitReport = async () => {
    if (!reportForm.title.trim() || !reportForm.description.trim()) return;
    setReportStatus('sending');
    try {
      const res = await fetch('/api/v1/feedback/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reportForm)
      });
      const data = await res.json();
      if (data.success) {
        setReportStatus('sent');
        setTimeout(() => {
          setShowReport(false);
          setReportStatus('idle');
          setReportForm({ type: 'bug', title: '', description: '' });
        }, 2000);
      } else {
        setReportStatus('error');
      }
    } catch {
      setReportStatus('error');
    }
  };

  return (
    <>
    <div className="p-6">
          <div className="mb-6">
            <div className="text-sm font-medium text-muted-foreground">{user?.email || ''}</div>
            <div className="mt-1 text-2xl font-semibold text-foreground">Overview</div>
          </div>

          {/* Current plan summary */}
          <div className="rounded-2xl border border-border bg-background p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Current plan</div>
                <div className="mt-1 text-2xl font-semibold text-foreground">{plan?.planName ?? '—'}</div>
                <div className="mt-1 text-sm text-muted-foreground">{plan?.priceLabel ?? ''}</div>
              </div>
              <Link
                href="/usage"
                className="rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary"
              >
                Manage plan
              </Link>
            </div>

            {credits && (
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Credits</span>
                  <span>{credits.creditBalance.toLocaleString()} remaining</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-foreground transition-all"
                    style={{ width: `${tokenPct}%` }}
                  />
                </div>
                <div className="mt-1 text-xs text-muted-foreground">{credits.totalUsed.toLocaleString()} credits used</div>
              </div>
            )}
          </div>

          {/* Activity */}
          <div className="mt-6 rounded-2xl border border-border bg-background p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs text-muted-foreground">Lines Reviewed by AI</div>
                <div className="mt-1 text-2xl font-semibold text-foreground">
                  {totalLinesReviewed.toLocaleString()}
                </div>
              </div>
              <div className="text-xs text-muted-foreground">Last 9 months</div>
            </div>

            <div className="mt-5">
              <ActivityGrid activityData={activityData} />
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

          {/* Report Issue */}
          <div className="mt-4 text-center">
            <button
              onClick={() => { setShowReport(true); setReportStatus('idle'); }}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 transition-colors"
            >
              Report an issue
            </button>
          </div>
    </div>

    {/* Report Issue Modal */}
    {showReport && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        onClick={(e) => { if (e.target === e.currentTarget) setShowReport(false); }}
      >
        <div className="w-full max-w-md rounded-2xl border border-border bg-background p-6 shadow-xl">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-foreground">Report an Issue</h2>
            <button onClick={() => setShowReport(false)} className="text-muted-foreground hover:text-foreground text-lg leading-none">✕</button>
          </div>

          {reportStatus === 'sent' ? (
            <div className="py-8 text-center">
              <div className="mb-2 text-2xl">✅</div>
              <div className="text-sm font-medium text-foreground">Report sent!</div>
              <div className="mt-1 text-xs text-muted-foreground">We&apos;ll look into it shortly.</div>
            </div>
          ) : (
            <>
              <div className="mb-3">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Type</label>
                <select
                  value={reportForm.type}
                  onChange={(e) => setReportForm(f => ({ ...f, type: e.target.value }))}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
                >
                  <option value="bug">Bug</option>
                  <option value="feature">Feature Request</option>
                  <option value="billing">Billing</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div className="mb-3">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Title</label>
                <input
                  type="text"
                  placeholder="Short summary of the issue"
                  value={reportForm.title}
                  onChange={(e) => setReportForm(f => ({ ...f, title: e.target.value }))}
                  className="w-full rounded-lg border border-border bg-secondary px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
                />
              </div>

              <div className="mb-4">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">Description</label>
                <textarea
                  rows={4}
                  placeholder="Describe what happened and how to reproduce it..."
                  value={reportForm.description}
                  onChange={(e) => setReportForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full resize-none rounded-lg border border-border bg-secondary px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
                />
              </div>

              {reportStatus === 'error' && (
                <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                  Failed to send. Please try again.
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => setShowReport(false)}
                  className="flex-1 rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  onClick={submitReport}
                  disabled={reportStatus === 'sending' || !reportForm.title.trim() || !reportForm.description.trim()}
                  className="flex-1 rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background hover:opacity-90 disabled:opacity-40"
                >
                  {reportStatus === 'sending' ? 'Sending…' : 'Send Report'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    )}
    </>
  );
}
