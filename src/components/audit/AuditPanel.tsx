import { useState } from 'react';
import { Shield, ShieldAlert, ShieldCheck, Loader2, ChevronDown, ChevronRight, X, Zap } from 'lucide-react';
import { auditApi, type AuditReport, type AuditFinding } from '@/lib/api-client';
import { toast } from 'sonner';

interface AuditPanelProps {
  repoId: string;
  onClose: () => void;
}

const SEVERITY_CONFIG = {
  BLOCKER: { color: '#ef4444', bg: 'rgba(239,68,68,0.1)', border: 'rgba(239,68,68,0.25)', label: 'BLOCKER' },
  WARNING: { color: '#f59e0b', bg: 'rgba(245,158,11,0.1)', border: 'rgba(245,158,11,0.25)', label: 'WARNING' },
  INFO:    { color: '#6366f1', bg: 'rgba(99,102,241,0.1)', border: 'rgba(99,102,241,0.25)', label: 'INFO' },
};

const CATEGORY_LABELS: Record<string, string> = {
  PERMISSIONS: '🔐 Permissions',
  DEPENDENCIES: '📦 Dependencies',
  CONTENT: '📝 Content',
  COMPLIANCE: '⚖️ Compliance',
  SECURITY: '🛡️ Security',
  CONFIGURATION: '⚙️ Configuration',
};

function ScoreRing({ score }: { score: number }) {
  const radius = 36;
  const circ = 2 * Math.PI * radius;
  const fill = (score / 100) * circ;
  const color = score >= 80 ? '#22c55e' : score >= 50 ? '#f59e0b' : '#ef4444';

  return (
    <div className="relative flex items-center justify-center" style={{ width: 96, height: 96 }}>
      <svg width="96" height="96" style={{ transform: 'rotate(-90deg)' }}>
        <circle cx="48" cy="48" r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="8" />
        <circle cx="48" cy="48" r={radius} fill="none" stroke={color} strokeWidth="8"
          strokeDasharray={`${fill} ${circ}`} strokeLinecap="round"
          style={{ transition: 'stroke-dasharray 0.6s ease' }}
        />
      </svg>
      <div className="absolute flex flex-col items-center">
        <span className="text-2xl font-bold" style={{ color }}>{score}</span>
        <span className="text-xs" style={{ color: 'rgba(255,255,255,0.4)' }}>/100</span>
      </div>
    </div>
  );
}

function FindingCard({ finding }: { finding: AuditFinding }) {
  const [open, setOpen] = useState(false);
  const cfg = SEVERITY_CONFIG[finding.severity];

  return (
    <div className="rounded-xl overflow-hidden mb-2" style={{ border: `1px solid ${cfg.border}`, background: cfg.bg }}>
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-start gap-3 px-3 py-2.5 text-left"
      >
        <span className="text-xs font-bold px-1.5 py-0.5 rounded mt-0.5 shrink-0" style={{ background: cfg.border, color: cfg.color }}>
          {cfg.label}
        </span>
        <span className="flex-1 text-xs font-medium" style={{ color: 'rgba(255,255,255,0.85)' }}>{finding.title}</span>
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 mt-0.5" style={{ color: 'rgba(255,255,255,0.4)' }} />
               : <ChevronRight className="h-3.5 w-3.5 shrink-0 mt-0.5" style={{ color: 'rgba(255,255,255,0.4)' }} />}
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-2 text-xs">
          {finding.file && (
            <div className="font-mono px-2 py-1 rounded" style={{ background: 'rgba(99,102,241,0.12)', color: '#818cf8' }}>
              {finding.file}{finding.line ? `:${finding.line}` : ''}
            </div>
          )}
          <p style={{ color: 'rgba(255,255,255,0.6)' }}>{finding.description}</p>
          <div className="rounded-lg p-2" style={{ background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.15)' }}>
            <span className="font-semibold" style={{ color: '#818cf8' }}>Fix: </span>
            <span style={{ color: 'rgba(255,255,255,0.7)' }}>{finding.fixSuggestion}</span>
          </div>
          {finding.storeRule && (
            <p style={{ color: 'rgba(255,255,255,0.3)' }}>Rule: {finding.storeRule}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function AuditPanel({ repoId, onClose }: AuditPanelProps) {
  const [report, setReport] = useState<AuditReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  const runAudit = async () => {
    setLoading(true);
    try {
      const res = await auditApi.run(repoId);
      const data = (res as any)?.data ?? res;
      setReport(data);
    } catch (err: any) {
      toast.error(err?.message || 'Audit failed. Is AUDIT_ENABLED=true in your backend .env?');
    } finally {
      setLoading(false);
    }
  };

  // Group findings by category
  const grouped = report
    ? Object.entries(
        report.findings.reduce<Record<string, AuditFinding[]>>((acc, f) => {
          (acc[f.category] ??= []).push(f);
          return acc;
        }, {})
      )
    : [];

  const displayFindings = activeCategory
    ? report?.findings.filter(f => f.category === activeCategory) ?? []
    : report?.findings ?? [];

  return (
    <div className="flex flex-col h-full" style={{ background: '#0f0f1a', borderLeft: '1px solid rgba(255,255,255,0.06)' }}>
      {/* Header */}
      <div className="flex items-center gap-2.5 px-4 py-3 shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(13,13,26,0.6)' }}>
        <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: 'rgba(99,102,241,0.2)' }}>
          <Shield className="h-4 w-4" style={{ color: '#818cf8' }} />
        </div>
        <span className="font-semibold text-sm" style={{ color: '#e2e8f0' }}>Villa Audit</span>
        <button onClick={onClose} className="ml-auto p-1 rounded hover:bg-white/10 transition-colors">
          <X className="h-4 w-4" style={{ color: 'rgba(255,255,255,0.4)' }} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-4">

        {/* Run button / idle state */}
        {!report && !loading && (
          <div className="text-center py-8 space-y-4">
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto" style={{ background: 'rgba(99,102,241,0.12)', border: '1px solid rgba(99,102,241,0.2)' }}>
              <ShieldAlert className="h-8 w-8" style={{ color: '#818cf8' }} />
            </div>
            <div>
              <p className="text-sm font-semibold mb-1" style={{ color: '#e2e8f0' }}>Store Readiness Audit</p>
              <p className="text-xs" style={{ color: 'rgba(255,255,255,0.4)' }}>
                Scan this repo for App Store & Play Store rejection triggers.
              </p>
            </div>
            <button
              onClick={runAudit}
              className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl text-sm font-semibold transition-all hover:opacity-90"
              style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff' }}
            >
              <Zap className="h-4 w-4" />
              Run Audit
            </button>
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="text-center py-12 space-y-3">
            <Loader2 className="h-8 w-8 animate-spin mx-auto" style={{ color: '#818cf8' }} />
            <p className="text-sm" style={{ color: 'rgba(255,255,255,0.5)' }}>Scanning repo…</p>
            <p className="text-xs" style={{ color: 'rgba(255,255,255,0.3)' }}>Checking manifests, permissions, dependencies</p>
          </div>
        )}

        {/* Results */}
        {report && !loading && (
          <>
            {/* Score + summary */}
            <div className="rounded-2xl p-4" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
              <div className="flex items-center gap-4">
                <ScoreRing score={report.scores.overall} />
                <div className="flex-1 space-y-1.5">
                  <div className="flex items-center gap-2">
                    {report.summary.storeReady
                      ? <ShieldCheck className="h-4 w-4 text-green-400" />
                      : <ShieldAlert className="h-4 w-4 text-red-400" />}
                    <span className="text-sm font-semibold" style={{ color: report.summary.storeReady ? '#4ade80' : '#f87171' }}>
                      {report.summary.storeReady ? 'Store Ready' : 'Not Store Ready'}
                    </span>
                  </div>
                  <div className="flex gap-3 text-xs">
                    <span style={{ color: '#ef4444' }}>{report.summary.blockers} blockers</span>
                    <span style={{ color: '#f59e0b' }}>{report.summary.warnings} warnings</span>
                    <span style={{ color: '#818cf8' }}>{report.summary.info} info</span>
                  </div>
                  <p className="text-xs" style={{ color: 'rgba(255,255,255,0.3)' }}>
                    {report.platform.primary} · {report.durationMs}ms · {report.parsersRun.length} parsers
                  </p>
                  {(report.scores.android !== undefined || report.scores.ios !== undefined) && (
                    <div className="flex gap-3 text-xs pt-0.5">
                      {report.scores.android !== undefined && (
                        <span style={{ color: 'rgba(255,255,255,0.5)' }}>Android: <strong style={{ color: '#e2e8f0' }}>{report.scores.android}</strong></span>
                      )}
                      {report.scores.ios !== undefined && (
                        <span style={{ color: 'rgba(255,255,255,0.5)' }}>iOS: <strong style={{ color: '#e2e8f0' }}>{report.scores.ios}</strong></span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Category filter pills */}
            {grouped.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setActiveCategory(null)}
                  className="px-2.5 py-1 rounded-full text-xs font-medium transition-all"
                  style={activeCategory === null
                    ? { background: 'rgba(99,102,241,0.25)', color: '#818cf8', border: '1px solid rgba(99,102,241,0.4)' }
                    : { background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.5)', border: '1px solid rgba(255,255,255,0.08)' }}
                >
                  All ({report.findings.length})
                </button>
                {grouped.map(([cat, items]) => (
                  <button
                    key={cat}
                    onClick={() => setActiveCategory(activeCategory === cat ? null : cat)}
                    className="px-2.5 py-1 rounded-full text-xs font-medium transition-all"
                    style={activeCategory === cat
                      ? { background: 'rgba(99,102,241,0.25)', color: '#818cf8', border: '1px solid rgba(99,102,241,0.4)' }
                      : { background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.5)', border: '1px solid rgba(255,255,255,0.08)' }}
                  >
                    {CATEGORY_LABELS[cat] ?? cat} ({items.length})
                  </button>
                ))}
              </div>
            )}

            {/* Findings list */}
            <div>
              {displayFindings.length === 0 && (
                <p className="text-center text-xs py-4" style={{ color: 'rgba(255,255,255,0.3)' }}>No findings in this category.</p>
              )}
              {displayFindings.map(f => <FindingCard key={f.id} finding={f} />)}
            </div>

            {/* Re-run button */}
            <button
              onClick={runAudit}
              className="w-full py-2 rounded-xl text-xs font-medium transition-all hover:opacity-80"
              style={{ background: 'rgba(99,102,241,0.12)', color: '#818cf8', border: '1px solid rgba(99,102,241,0.2)' }}
            >
              Re-run Audit
            </button>
          </>
        )}
      </div>
    </div>
  );
}
