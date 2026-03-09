'use client';

import { useEffect, useMemo, useState } from 'react';

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [emailNotifications, setEmailNotifications] = useState(true);
  const [inAppNotifications, setInAppNotifications] = useState(true);
  const [webhook, setWebhook] = useState('');

  const canSave = useMemo(() => {
    if (webhook.trim().length === 0) return true;
    try {
      new URL(webhook.trim());
      return true;
    } catch {
      return false;
    }
  }, [webhook]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSuccess(null);

    fetch('/api/auth/preferences')
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (!data?.success) {
          setError(data?.error?.message || 'Failed to load settings');
          return;
        }
        const prefs = data?.data?.preferences ?? {};
        const n = prefs.notifications ?? {};
        if (typeof n.email === 'boolean') setEmailNotifications(n.email);
        if (typeof n.inApp === 'boolean') setInAppNotifications(n.inApp);
        if (typeof n.webhook === 'string') setWebhook(n.webhook);
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load settings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const onSave = async () => {
    setError(null);
    setSuccess(null);
    if (!canSave) {
      setError('Webhook must be a valid URL (or leave it empty)');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/auth/preferences/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailNotifications,
          inApp: inAppNotifications,
          webhook: webhook.trim()
        })
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error?.message || 'Failed to save settings');
        return;
      }

      setSuccess('Settings saved');
    } catch {
      setError('Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6">
        <div className="text-2xl font-semibold text-foreground">Settings</div>
        <div className="mt-1 text-sm text-muted-foreground">Manage your dashboard settings.</div>
      </div>

      {error ? (
        <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      {success ? (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {success}
        </div>
      ) : null}

      <div className="rounded-2xl border border-border bg-background p-6">
        <div className="text-sm font-semibold text-foreground">Notifications</div>
        <div className="mt-1 text-sm text-muted-foreground">Choose how you want to be notified.</div>

        <div className="mt-6 space-y-5">
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-foreground">Email notifications</div>
              <div className="mt-0.5 text-xs text-muted-foreground">Receive important updates by email.</div>
            </div>
            <input
              type="checkbox"
              checked={emailNotifications}
              onChange={(e) => setEmailNotifications(e.target.checked)}
              disabled={loading || saving}
              className="h-5 w-5 rounded border-border bg-background"
            />
          </label>

          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-foreground">In-app notifications</div>
              <div className="mt-0.5 text-xs text-muted-foreground">Show notifications inside the dashboard.</div>
            </div>
            <input
              type="checkbox"
              checked={inAppNotifications}
              onChange={(e) => setInAppNotifications(e.target.checked)}
              disabled={loading || saving}
              className="h-5 w-5 rounded border-border bg-background"
            />
          </label>

          <div>
            <div className="text-sm font-medium text-foreground">Webhook URL</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Optional. If set, we can send events to your webhook endpoint.
            </div>
            <input
              value={webhook}
              onChange={(e) => setWebhook(e.target.value)}
              placeholder="https://example.com/webhook"
              disabled={loading || saving}
              className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-foreground/20"
            />
            {!canSave ? (
              <div className="mt-2 text-xs text-red-200">Webhook must be a valid URL or empty.</div>
            ) : null}
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={onSave}
              disabled={loading || saving}
              className="inline-flex items-center justify-center rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
