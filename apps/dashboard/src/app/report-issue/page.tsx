'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function ReportIssuePage() {
  const router = useRouter();
  const [form, setForm] = useState({ type: 'bug', title: '', description: '' });
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const submit = async () => {
    if (!form.title.trim() || !form.description.trim()) return;
    setStatus('sending');
    try {
      const res = await fetch('/api/v1/feedback/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const data = await res.json();
      if (data.success) {
        setStatus('sent');
      } else {
        setStatus('error');
      }
    } catch {
      setStatus('error');
    }
  };

  return (
    <div className="mx-auto max-w-lg px-6 py-12">
      <button
        onClick={() => router.back()}
        className="mb-6 flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        ← Back
      </button>

      <h1 className="text-2xl font-semibold text-foreground">Report an Issue</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Found a bug, have a feature idea, or a billing question? Send it directly to our inbox.
      </p>

      {status === 'sent' ? (
        <div className="mt-10 rounded-2xl border border-border bg-background p-10 text-center">
          <div className="text-4xl">✅</div>
          <div className="mt-3 text-base font-semibold text-foreground">Report sent!</div>
          <div className="mt-1 text-sm text-muted-foreground">We&apos;ll review it and get back to you shortly.</div>
          <button
            onClick={() => { setStatus('idle'); setForm({ type: 'bug', title: '', description: '' }); }}
            className="mt-6 rounded-xl border border-border bg-background px-5 py-2 text-sm font-medium text-foreground hover:bg-secondary"
          >
            Send another
          </button>
        </div>
      ) : (
        <div className="mt-8 rounded-2xl border border-border bg-background p-6">
          <div className="mb-4">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground uppercase tracking-wide">Type</label>
            <select
              value={form.type}
              onChange={(e) => setForm(f => ({ ...f, type: e.target.value }))}
              className="w-full rounded-xl border border-border bg-secondary px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
            >
              <option value="bug">Bug</option>
              <option value="feature">Feature Request</option>
              <option value="billing">Billing</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div className="mb-4">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground uppercase tracking-wide">Title</label>
            <input
              type="text"
              placeholder="Short summary of the issue"
              value={form.title}
              onChange={(e) => setForm(f => ({ ...f, title: e.target.value }))}
              className="w-full rounded-xl border border-border bg-secondary px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
            />
          </div>

          <div className="mb-6">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground uppercase tracking-wide">Description</label>
            <textarea
              rows={6}
              placeholder="Describe what happened, steps to reproduce, expected vs actual behaviour…"
              value={form.description}
              onChange={(e) => setForm(f => ({ ...f, description: e.target.value }))}
              className="w-full resize-none rounded-xl border border-border bg-secondary px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
            />
          </div>

          {status === 'error' && (
            <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">
              Failed to send. Please try again.
            </div>
          )}

          <button
            onClick={submit}
            disabled={status === 'sending' || !form.title.trim() || !form.description.trim()}
            className="w-full rounded-xl bg-foreground px-4 py-2.5 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-40"
          >
            {status === 'sending' ? 'Sending…' : 'Send Report'}
          </button>
        </div>
      )}
    </div>
  );
}
