'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { 
  ArrowLeftIcon, 
  PaperAirplaneIcon, 
  CheckCircleIcon, 
  ExclamationCircleIcon,
  BugAntIcon,
  LightBulbIcon,
  CreditCardIcon,
  ChatBubbleLeftRightIcon
} from '@heroicons/react/24/outline';
import clsx from 'clsx';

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

  const types = [
    { id: 'bug', label: 'Bug Report', icon: BugAntIcon, color: 'text-red-500', bg: 'bg-red-500/10' },
    { id: 'feature', label: 'Feature Idea', icon: LightBulbIcon, color: 'text-amber-500', bg: 'bg-amber-500/10' },
    { id: 'billing', label: 'Billing Issue', icon: CreditCardIcon, color: 'text-emerald-500', bg: 'bg-emerald-500/10' },
    { id: 'other', label: 'Other', icon: ChatBubbleLeftRightIcon, color: 'text-blue-500', bg: 'bg-blue-500/10' }
  ];

  return (
    <div className="min-h-screen bg-background selection:bg-blue-500/30 py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-2xl">
        {/* Navigation */}
        <nav className="mb-12">
          <button
            onClick={() => router.back()}
            className="group flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeftIcon className="h-4 w-4 group-hover:-translate-x-1 transition-transform" />
            Back to previous
          </button>
        </nav>

        {/* Header */}
        <div className="mb-12">
          <h1 className="text-4xl font-black tracking-tight text-foreground sm:text-6xl mb-6">
            Help us <span className="text-gradient">Improve</span>
          </h1>
          <p className="text-lg text-muted-foreground leading-relaxed">
            Your feedback directly shapes the future of Villa Code Reviewer. 
            Whether it's a bug or a brilliant idea, we're listening.
          </p>
        </div>

        {status === 'sent' ? (
          <div className="animate-in fade-in zoom-in duration-500 rounded-[40px] border border-border bg-secondary/20 p-12 lg:p-20 text-center">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/10 mb-8">
              <CheckCircleIcon className="h-10 w-10 text-emerald-500" />
            </div>
            <h2 className="text-3xl font-black text-foreground mb-4">Report Received</h2>
            <p className="text-muted-foreground font-medium mb-12">
              Thank you for helping us make Villa Code Reviewer better. <br />
              Our engineering team has been notified.
            </p>
            <button
              onClick={() => { setStatus('idle'); setForm({ type: 'bug', title: '', description: '' }); }}
              className="rounded-2xl bg-foreground px-8 py-4 text-sm font-bold text-background hover:bg-foreground/90 transition-all shadow-xl"
            >
              Send Another Report
            </button>
          </div>
        ) : (
          <div className="space-y-10 animate-in fade-in slide-in-from-bottom-4 duration-700">
            {/* Type Selection */}
            <div>
              <label className="mb-6 block text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60">
                Issue Category
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {types.map((type) => (
                  <button
                    key={type.id}
                    onClick={() => setForm(f => ({ ...f, type: type.id }))}
                    className={clsx(
                      "flex flex-col items-center gap-3 p-4 rounded-2xl border transition-all duration-300 group",
                      form.type === type.id 
                        ? "bg-foreground border-foreground shadow-xl shadow-foreground/10" 
                        : "bg-background border-border hover:border-foreground/20"
                    )}
                  >
                    <div className={clsx(
                      "h-10 w-10 rounded-xl flex items-center justify-center transition-colors",
                      form.type === type.id ? "bg-background/10" : type.bg
                    )}>
                      <type.icon className={clsx("h-5 w-5", form.type === type.id ? "text-background" : type.color)} />
                    </div>
                    <span className={clsx(
                      "text-[11px] font-bold uppercase tracking-tight",
                      form.type === type.id ? "text-background" : "text-muted-foreground group-hover:text-foreground"
                    )}>
                      {type.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Form Fields */}
            <div className="space-y-6">
              <div>
                <label className="mb-3 block text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60">
                  Summary
                </label>
                <input
                  type="text"
                  placeholder="e.g. VS Code extension crashes on large TS files"
                  value={form.title}
                  onChange={(e) => setForm(f => ({ ...f, title: e.target.value }))}
                  className="w-full rounded-2xl border border-border bg-secondary/30 px-6 py-4 text-sm font-medium text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-1 focus:ring-foreground/20 transition-all"
                />
              </div>

              <div>
                <label className="mb-3 block text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60">
                  Detailed Description
                </label>
                <textarea
                  rows={8}
                  placeholder="Provide as much context as possible. Steps to reproduce are especially helpful."
                  value={form.description}
                  onChange={(e) => setForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full resize-none rounded-[32px] border border-border bg-secondary/30 px-6 py-6 text-sm font-medium text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-1 focus:ring-foreground/20 transition-all"
                />
              </div>
            </div>

            {status === 'error' && (
               <div className="flex items-center gap-3 p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 text-sm font-bold">
                  <ExclamationCircleIcon className="h-5 w-5 shrink-0" />
                  Transmission failed. Please check your connection and try again.
               </div>
            )}

            {/* Submit Button */}
            <button
              onClick={submit}
              disabled={status === 'sending' || !form.title.trim() || !form.description.trim()}
              className="w-full group flex items-center justify-center gap-3 rounded-[24px] bg-foreground px-8 py-5 text-base font-black text-background hover:bg-foreground/90 disabled:opacity-30 disabled:cursor-not-allowed transition-all shadow-2xl active:scale-[0.98]"
            >
              {status === 'sending' ? (
                <>
                  <div className="h-4 w-4 border-2 border-background/30 border-t-background rounded-full animate-spin" />
                  Transmitting Report...
                </>
              ) : (
                <>
                  Submit Report
                  <PaperAirplaneIcon className="h-5 w-5 group-hover:translate-x-1 group-hover:-translate-y-1 transition-transform" />
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Footer Decoration */}
      <div className="mx-auto max-w-2xl mt-20 pt-10 border-t border-border/50 text-center flex flex-col items-center gap-4 opacity-40">
         <div className="flex items-center gap-2">
            <div className="h-1.5 w-1.5 rounded-full bg-foreground" />
            <div className="h-1.5 w-1.5 rounded-full bg-foreground" />
            <div className="h-1.5 w-1.5 rounded-full bg-foreground" />
         </div>
         <p className="text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground">Premium Support Infrastructure</p>
      </div>
    </div>
  );
}
