'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

interface AdminStats {
  totalValidations: number;
  todayValidations: number;
  activeUsers: number;
  cacheHitRate: number;
  avgLatency: number;
  errorRate: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalPriceUsd: number;
}

interface RecentValidation {
  id: string;
  userId: string;
  fileName: string;
  language: string;
  status: string;
  issueCount: number;
  cacheHit: boolean;
  latencyMs: number;
  createdAt: string;
}

interface AdminUser {
  id: string;
  email: string;
  plan: string;
  role: string;
  creditBalance: number;
  validationsThisMonth: number;
  createdAt: string;
  hasByok: boolean;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  priceUsd: number;
}

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-background p-5">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-2 text-2xl font-semibold text-foreground">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export default function AdminPage() {
  const router = useRouter();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [validations, setValidations] = useState<RecentValidation[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [planEdit, setPlanEdit] = useState<Record<string, string>>({});
  const [actionMsg, setActionMsg] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [paymentProviders, setPaymentProviders] = useState<{ pesapal: boolean; paddle: boolean } | null>(null);
  const [savingPayments, setSavingPayments] = useState(false);
  const [paymentMsg, setPaymentMsg] = useState('');

  const load = () => {
    setLoading(true);
    Promise.all([
      fetch('/api/v1/admin/stats').then((r) => r.json()),
      fetch('/api/v1/admin/validations/recent?limit=20').then((r) => r.json()),
      fetch('/api/v1/admin/users?limit=50').then((r) => r.json()),
      fetch('/api/v1/admin/settings/payments').then((r) => r.json())
    ])
      .then(([statsRes, valRes, usersRes, paymentsRes]) => {
        if (statsRes?.success) setStats(statsRes.data);
        if (valRes?.success) setValidations(valRes.data);
        if (usersRes?.success) {
          setUsers(usersRes.data);
          const init: Record<string, string> = {};
          usersRes.data.forEach((u: AdminUser) => { init[u.id] = u.plan; });
          setPlanEdit(init);
        }
        if (paymentsRes?.success) setPaymentProviders(paymentsRes.data);
        if (!statsRes?.success && statsRes?.error === 'Forbidden') {
          router.push('/dashboard');
        }
      })
      .catch(() => setError('Failed to load admin data'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  // Toggling a checkbox applies immediately (optimistic), rolling back on failure —
  // e.g. the backend rejects turning both providers off at once.
  const togglePaymentProvider = async (key: 'pesapal' | 'paddle', value: boolean) => {
    if (!paymentProviders) return;
    const prev = paymentProviders;
    const next = { ...paymentProviders, [key]: value };
    setPaymentProviders(next);
    setSavingPayments(true);
    setPaymentMsg('');
    try {
      const res = await fetch('/api/v1/admin/settings/payments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next)
      });
      const data = await res.json();
      if (data?.success) {
        setPaymentProviders(data.data);
      } else {
        setPaymentProviders(prev);
        setPaymentMsg(data?.error || 'Failed to save');
      }
    } catch {
      setPaymentProviders(prev);
      setPaymentMsg('Request failed');
    } finally {
      setSavingPayments(false);
    }
  };

  const updatePlan = async (userId: string) => {
    const plan = planEdit[userId];
    try {
      const res = await fetch(`/api/v1/admin/users/${userId}/plan`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan })
      });
      const data = await res.json();
      setActionMsg((prev) => ({
        ...prev,
        [userId]: data.success ? `Updated to ${plan}` : (data.error || 'Failed')
      }));
      if (data.success) load();
    } catch {
      setActionMsg((prev) => ({ ...prev, [userId]: 'Request failed' }));
    }
  };

  const deleteUser = async (userId: string) => {
    try {
      const res = await fetch(`/api/v1/admin/users/${userId}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setConfirmDelete(null);
        setUsers((prev) => prev.filter((u) => u.id !== userId));
        setSelectedUsers((prev) => prev.filter((id) => id !== userId));
      } else {
        setActionMsg((prev) => ({ ...prev, [userId]: data.error || 'Delete failed' }));
        setConfirmDelete(null);
      }
    } catch {
      setActionMsg((prev) => ({ ...prev, [userId]: 'Request failed' }));
      setConfirmDelete(null);
    }
  };

  const deleteSelected = async () => {
    if (selectedUsers.length === 0) return;
    if (!confirm(`Delete ${selectedUsers.length} selected user(s)? This cannot be undone.`)) return;
    const ids = [...selectedUsers];
    const results = await Promise.all(ids.map(async (id) => {
      try {
        const res = await fetch(`/api/v1/admin/users/${id}`, { method: 'DELETE' });
        const data = await res.json();
        return { id, success: data?.success, error: data?.error };
      } catch (err) {
        return { id, success: false, error: 'Request failed' };
      }
    }));

    const failed = results.filter(r => !r.success);
    if (failed.length > 0) {
      setActionMsg(prev => {
        const copy = { ...prev };
        failed.forEach(f => { copy[f.id] = f.error || 'Delete failed'; });
        return copy;
      });
    }

    const deletedIds = results.filter(r => r.success).map(r => r.id);
    if (deletedIds.length > 0) {
      setUsers(prev => prev.filter(u => !deletedIds.includes(u.id)));
      setSelectedUsers(prev => prev.filter(id => !deletedIds.includes(id)));
    }
  };

  const updateRole = async (userId: string, role: string) => {
    try {
      const res = await fetch(`/api/v1/admin/users/${userId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role })
      });
      const data = await res.json();
      setActionMsg((prev) => ({
        ...prev,
        [userId]: data.success ? `Role → ${role}` : (data.error || 'Failed')
      }));
      if (data.success) load();
    } catch {
      setActionMsg((prev) => ({ ...prev, [userId]: 'Request failed' }));
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-10 text-sm text-muted-foreground">Loading admin data…</div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-10 text-sm text-red-500">{error}</div>
    );
  }

  return (
    <>
    <div className="mx-auto max-w-6xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-foreground">Admin Panel</h1>
      <p className="mt-1 text-sm text-muted-foreground">System stats, recent validations, and user management.</p>

      {/* Stats */}
      {stats && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard label="Total Validations" value={stats.totalValidations.toLocaleString()} />
          <StatCard label="Today's Validations" value={stats.todayValidations.toLocaleString()} />
          <StatCard label="Active Users (24h)" value={stats.activeUsers.toLocaleString()} />
          <StatCard label="Cache Hit Rate" value={`${(stats.cacheHitRate * 100).toFixed(1)}%`} sub="last 24 hours" />
          <StatCard label="Avg Latency" value={`${stats.avgLatency}ms`} sub="last 100 validations" />
          <StatCard label="Error Rate" value={`${(stats.errorRate * 100).toFixed(1)}%`} sub="last 24 hours" />
          <StatCard label="Total Input Tokens" value={(stats.totalInputTokens ?? 0).toLocaleString()} sub="all users, lifetime" />
          <StatCard label="Total Output Tokens" value={(stats.totalOutputTokens ?? 0).toLocaleString()} sub="all users, lifetime" />
          <StatCard label="Total Cost (OpenRouter)" value={`$${(stats.totalPriceUsd ?? 0).toFixed(4)}`} sub={`${(stats.totalTokens ?? 0).toLocaleString()} tokens total`} />
        </div>
      )}

      {/* Payment Providers */}
      <div className="mt-10">
        <h2 className="text-lg font-semibold text-foreground">Payment Providers</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose which provider(s) handle checkout. Both can be active at once — when both
          are enabled, Paddle is used by default unless a caller explicitly requests PesaPal.
          At least one must stay enabled.
        </p>
        <div className="mt-4 rounded-2xl border border-border p-5">
          {paymentProviders ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:gap-10">
              <label className="flex items-center gap-3 text-sm text-foreground">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={paymentProviders.pesapal}
                  disabled={savingPayments}
                  onChange={(e) => togglePaymentProvider('pesapal', e.target.checked)}
                />
                <span>
                  PesaPal
                  <span className="ml-2 text-xs text-muted-foreground">(card + mobile money, Africa-focused)</span>
                </span>
              </label>
              <label className="flex items-center gap-3 text-sm text-foreground">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={paymentProviders.paddle}
                  disabled={savingPayments}
                  onChange={(e) => togglePaymentProvider('paddle', e.target.checked)}
                />
                <span>
                  Paddle
                  <span className="ml-2 text-xs text-muted-foreground">(cards, default)</span>
                </span>
              </label>
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">Loading…</div>
          )}
          {paymentMsg && <div className="mt-3 text-sm text-red-500">{paymentMsg}</div>}
        </div>
      </div>

      {/* Recent Validations */}
      <div className="mt-10">
        <h2 className="text-lg font-semibold text-foreground">Recent Validations</h2>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">File</th>
                <th className="px-4 py-3">Lang</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Issues</th>
                <th className="px-4 py-3">Cache</th>
                <th className="px-4 py-3">Latency</th>
                <th className="px-4 py-3">Time</th>
              </tr>
            </thead>
            <tbody>
              {validations.map((v) => (
                <tr key={v.id} className="border-b border-border last:border-0 hover:bg-secondary/20">
                  <td className="max-w-[180px] truncate px-4 py-2 font-mono text-xs text-foreground">{v.fileName}</td>
                  <td className="px-4 py-2 text-muted-foreground">{v.language}</td>
                  <td className="px-4 py-2">
                    <span className={v.status === 'failed' ? 'text-red-500' : 'text-green-600'}>{v.status}</span>
                  </td>
                  <td className="px-4 py-2 text-foreground">{v.issueCount}</td>
                  <td className="px-4 py-2 text-muted-foreground">{v.cacheHit ? 'yes' : 'no'}</td>
                  <td className="px-4 py-2 text-muted-foreground">{v.latencyMs}ms</td>
                  <td className="px-4 py-2 text-muted-foreground">{new Date(v.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Users */}
      <div className="mt-10">
        <h2 className="text-lg font-semibold text-foreground">Users</h2>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-border">
          <div className="flex items-center justify-between px-4 py-3">
            <div className="text-sm text-muted-foreground">{selectedUsers.length} selected</div>
            <div className="flex gap-2">
              <button
                onClick={deleteSelected}
                disabled={selectedUsers.length === 0}
                className={`rounded-md px-3 py-1 text-sm font-medium ${selectedUsers.length === 0 ? 'bg-secondary/40 text-muted-foreground' : 'bg-red-500 text-white hover:bg-red-600'}`}
              >
                Delete selected
              </button>
            </div>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={users.length > 0 && selectedUsers.length === users.length}
                    onChange={() => setSelectedUsers(selectedUsers.length === users.length ? [] : users.map(u => u.id))}
                  />
                </th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Credits</th>
                <th className="px-4 py-3">In Tokens</th>
                <th className="px-4 py-3">Out Tokens</th>
                <th className="px-4 py-3">Cost</th>
                <th className="px-4 py-3">Val/Mo</th>
                <th className="px-4 py-3">Key</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0 hover:bg-secondary/20">
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      checked={selectedUsers.includes(u.id)}
                      onChange={() => setSelectedUsers(prev => prev.includes(u.id) ? prev.filter(id => id !== u.id) : [...prev, u.id])}
                    />
                  </td>
                  <td className="max-w-[200px] truncate px-4 py-2 text-foreground">{u.email}</td>
                  <td className="px-4 py-2">
                    <select
                      value={planEdit[u.id] ?? u.plan}
                      onChange={(e) => setPlanEdit((prev) => ({ ...prev, [u.id]: e.target.value }))}
                      className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                    >
                      {['free', 'pro', 'team', 'enterprise'].map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{u.role}</td>
                  <td className="px-4 py-2 text-muted-foreground">{u.creditBalance.toLocaleString()}</td>
                  <td className="px-4 py-2 text-muted-foreground">{(u.totalInputTokens ?? 0).toLocaleString()}</td>
                  <td className="px-4 py-2 text-muted-foreground">{(u.totalOutputTokens ?? 0).toLocaleString()}</td>
                  <td className="px-4 py-2 text-foreground">${(u.priceUsd ?? 0).toFixed(4)}</td>
                  <td className="px-4 py-2 text-muted-foreground">{u.validationsThisMonth}</td>
                  <td className="px-4 py-2">
                    {u.hasByok ? (
                      <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-xs font-medium text-blue-500">BYOK</span>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="flex flex-wrap gap-2 px-4 py-2">
                    <button
                      onClick={() => updatePlan(u.id)}
                      className="rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background hover:bg-foreground/80"
                    >
                      Set plan
                    </button>
                    {u.role !== 'admin' ? (
                      <button
                        onClick={() => updateRole(u.id, 'admin')}
                        className="rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-secondary"
                      >
                        Make admin
                      </button>
                    ) : (
                      <button
                        onClick={() => updateRole(u.id, 'user')}
                        className="rounded-md border border-border px-2 py-1 text-xs text-red-500 hover:bg-secondary"
                      >
                        Revoke admin
                      </button>
                    )}
                    <button
                      onClick={() => setConfirmDelete(u.id)}
                      className="rounded-md border border-red-500/30 px-2 py-1 text-xs text-red-500 hover:bg-red-500/10"
                    >
                      Delete
                    </button>
                    {actionMsg[u.id] && (
                      <span className="self-center text-xs text-muted-foreground">{actionMsg[u.id]}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    {/* Delete confirmation modal */}
    {confirmDelete && (() => {
      const target = users.find(u => u.id === confirmDelete);
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-background p-6 shadow-xl">
            <h3 className="text-base font-semibold text-foreground">Delete account?</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              This will permanently delete <span className="font-medium text-foreground">{target?.email}</span> and all their data (credits, API keys). This cannot be undone.
            </p>
            <div className="mt-5 flex gap-3">
              <button
                onClick={() => setConfirmDelete(null)}
                className="flex-1 rounded-xl border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary"
              >
                Cancel
              </button>
              <button
                onClick={() => deleteUser(confirmDelete)}
                className="flex-1 rounded-xl bg-red-500 px-4 py-2 text-sm font-medium text-white hover:bg-red-600"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      );
    })()}
    </>
  );
}
