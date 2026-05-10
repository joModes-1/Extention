'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { 
  ArrowLeftIcon, 
  ArrowPathIcon, 
  CheckCircleIcon, 
  ExclamationTriangleIcon, 
  NoSymbolIcon,
  CpuChipIcon,
  CircleStackIcon,
  QueueListIcon,
  BoltIcon
} from '@heroicons/react/24/outline';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';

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
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<HealthResponse | null>(null);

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

  const statusInfo = useMemo(() => {
    const s = data?.status || 'unknown';
    if (s === 'healthy') return { label: 'All Systems Operational', color: 'text-emerald-500', icon: CheckCircleIcon, bg: 'bg-emerald-500/10', border: 'border-emerald-500/20' };
    if (s === 'degraded') return { label: 'Partial System Outage', color: 'text-amber-500', icon: ExclamationTriangleIcon, bg: 'bg-amber-500/10', border: 'border-amber-500/20' };
    return { label: 'Major System Outage', color: 'text-red-500', icon: NoSymbolIcon, bg: 'bg-red-500/10', border: 'border-red-500/20' };
  }, [data?.status]);

  return (
    <div className="min-h-screen bg-background selection:bg-blue-500/30 py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl">
        {/* Navigation */}
        <nav className="mb-12">
          <button
            onClick={() => router.back()}
            className="group flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeftIcon className="h-4 w-4 group-hover:-translate-x-1 transition-transform" />
            Back
          </button>
        </nav>

        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div>
            <h1 className="text-4xl font-black tracking-tight text-foreground sm:text-6xl mb-4">
              System <span className="text-gradient">Status</span>
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed">
              Real-time health monitoring for Villa Code Reviewer infrastructure.
            </p>
          </div>
          <button
            onClick={fetchHealth}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background px-6 py-3 text-sm font-bold text-foreground hover:bg-secondary transition-all disabled:opacity-50"
          >
            <ArrowPathIcon className={clsx("h-4 w-4", loading && "animate-spin")} />
            {loading ? 'Polling...' : 'Refresh Status'}
          </button>
        </div>

        {/* Hero Status Card */}
        <div className={clsx(
           "mb-12 p-8 lg:p-12 rounded-[40px] border transition-all duration-500 flex flex-col md:flex-row items-center gap-8 text-center md:text-left",
           statusInfo.bg,
           statusInfo.border
        )}>
           <div className={clsx("h-20 w-20 rounded-full flex items-center justify-center shrink-0", statusInfo.bg, "border", statusInfo.border)}>
              <statusInfo.icon className={clsx("h-10 w-10", statusInfo.color)} />
           </div>
           <div>
              <h2 className={clsx("text-3xl font-black mb-2", statusInfo.color)}>
                 {statusInfo.label}
              </h2>
              <p className="text-sm font-medium text-muted-foreground opacity-80">
                 Last updated: {data?.timestamp ? new Date(data.timestamp).toLocaleString() : 'Just now'}
              </p>
           </div>
           <div className="md:ml-auto flex gap-8">
              <div className="text-center">
                 <div className="text-2xl font-black text-foreground">{data?.responseTime || '—'}ms</div>
                 <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Latency</div>
              </div>
              <div className="text-center">
                 <div className="text-2xl font-black text-foreground">{data?.uptime ? `${Math.floor(data.uptime / 60)}m` : '—'}</div>
                 <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Uptime</div>
              </div>
           </div>
        </div>

        {/* Services Grid */}
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4 mb-12">
           {[
              { label: 'Primary DB', id: 'database', status: data?.services?.database, icon: CircleStackIcon },
              { label: 'Cache (Redis)', id: 'cache', status: data?.services?.cache, icon: BoltIcon },
              { label: 'Work Queue', id: 'queue', status: data?.services?.queue, icon: QueueListIcon },
              { label: 'Claude AI', id: 'ai', status: data?.services?.ai?.claude, icon: CpuChipIcon }
           ].map((service) => (
              <div key={service.id} className="p-6 rounded-3xl border border-border bg-background hover:border-foreground/10 transition-all group">
                 <div className="flex items-center justify-between mb-4">
                    <div className="h-10 w-10 rounded-xl bg-secondary flex items-center justify-center group-hover:scale-110 transition-transform">
                       <service.icon className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div className={clsx(
                       "h-2.5 w-2.5 rounded-full",
                       service.status ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" : "bg-red-500"
                    )} />
                 </div>
                 <h3 className="text-sm font-bold text-foreground mb-1">{service.label}</h3>
                 <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-widest">
                    {service.status ? 'Operational' : 'Service Outage'}
                 </p>
              </div>
           ))}
        </div>

        {/* Version Info */}
        <div className="flex items-center justify-between p-6 rounded-2xl bg-secondary/30 border border-border">
           <div className="flex items-center gap-3">
              <div className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
              <span className="text-xs font-bold text-foreground uppercase tracking-widest">API Build {data?.version || 'v1.0.0'}</span>
           </div>
           <Link href="/docs/api-reference" className="text-xs font-bold text-blue-500 hover:underline transition-all">
              API Documentation →
           </Link>
        </div>

        {/* Error Alert */}
        {error && (
           <div className="mt-8 p-6 rounded-3xl bg-red-500/10 border border-red-500/20 flex items-start gap-4">
              <ExclamationTriangleIcon className="h-6 w-6 text-red-500 shrink-0" />
              <div>
                 <h4 className="text-sm font-bold text-red-500 mb-1">Polling Error</h4>
                 <p className="text-xs text-red-500/80 leading-relaxed font-medium">{error}</p>
              </div>
           </div>
        )}
      </div>

      {/* Decoration */}
      <div className="mx-auto max-w-4xl mt-24 pt-10 border-t border-border/50 text-center flex flex-col items-center gap-4 opacity-40">
         <div className="flex items-center gap-2">
            <div className="h-1 w-8 rounded-full bg-foreground" />
            <div className="h-1 w-1 rounded-full bg-foreground" />
            <div className="h-1 w-1 rounded-full bg-foreground" />
         </div>
         <p className="text-[10px] font-black uppercase tracking-[0.4em] text-muted-foreground">Villa Code Infrastructure Monitor</p>
      </div>
    </div>
  );
}
