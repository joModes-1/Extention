'use client';

import { useEffect, useMemo, useState } from 'react';

type HealthResponse = {
  status?: 'healthy' | 'degraded' | 'unhealthy';
  timestamp?: string;
  version?: string;
  responseTime?: number;
  uptime?: number;
  services?: {
    database?: boolean;
    cache?: boolean;
    queue?: boolean;
    ai?: {
      claude?: boolean;
    };
  };
  error?: string;
};

export default function HealthPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<HealthResponse | null>(null);

  const badge = useMemo(() => {
    const s = data?.status;
    if (s === 'healthy') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200';
    if (s === 'degraded') return 'border-yellow-500/30 bg-yellow-500/10 text-yellow-200';
    return 'border-red-500/30 bg-red-500/10 text-red-200';
  }, [data?.status]);

  const fetchHealth = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/health', { method: 'GET' });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error || json?.message || 'Health check failed');
        setData(json);
        return;
      }
      setData(json);
    } catch {
      setError('Health check failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchHealth();
  }, []);

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-2xl font-semibold text-foreground">Health Status</div>
          <div className="mt-1 text-sm text-muted-foreground">Service status and environment checks.</div>
        </div>
        <button
          type="button"
          onClick={fetchHealth}
          disabled={loading}
          className="rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-60"
        >
          {loading ? 'Checking…' : 'Refresh'}
        </button>
      </div>

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-border bg-background p-5 lg:col-span-1">
          <div className="text-xs text-muted-foreground">Overall</div>
          <div className={`mt-2 inline-flex items-center rounded-full border px-3 py-1 text-sm font-medium capitalize ${badge}`}>
            {data?.status || (loading ? 'checking' : 'unknown')}
          </div>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <div className="text-muted-foreground">Response time</div>
              <div className="text-foreground">{typeof data?.responseTime === 'number' ? `${data.responseTime}ms` : '—'}</div>
            </div>
            <div className="flex items-center justify-between">
              <div className="text-muted-foreground">Uptime</div>
              <div className="text-foreground">{typeof data?.uptime === 'number' ? `${Math.floor(data.uptime / 60)}m` : '—'}</div>
            </div>
            <div className="flex items-center justify-between">
              <div className="text-muted-foreground">API version</div>
              <div className="text-foreground">{data?.version || '—'}</div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-background p-5 lg:col-span-2">
          <div className="text-sm font-semibold text-foreground">Services</div>
          <div className="mt-1 text-sm text-muted-foreground">Checks based on current environment.</div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-background px-4 py-3">
              <div className="text-xs text-muted-foreground">Database</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                {data?.services?.database ? 'Healthy' : 'Unhealthy'}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-background px-4 py-3">
              <div className="text-xs text-muted-foreground">Cache (Redis)</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                {data?.services?.cache ? 'Healthy' : 'Unhealthy'}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-background px-4 py-3">
              <div className="text-xs text-muted-foreground">Queue</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                {data?.services?.queue ? 'Healthy' : 'Unhealthy'}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-background px-4 py-3">
              <div className="text-xs text-muted-foreground">AI (Claude key)</div>
              <div className="mt-1 text-sm font-medium text-foreground">
                {data?.services?.ai?.claude ? 'Configured' : 'Missing key'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
