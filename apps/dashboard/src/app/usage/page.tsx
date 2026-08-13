'use client';

import { useEffect, useState } from 'react';

interface PlanFeature {
  id: 'free' | 'pro' | 'team' | 'enterprise';
  name: string;
  priceUsd: number | null;
  priceLabel: string;
  description: string;
  features: string[];
  cta: 'current' | 'upgrade' | 'contact';
  limits: { validationsPerMonth: number; rpm: number };
}

interface PlanMe {
  plan: string;
  planName: string;
  priceUsd: number | null;
  priceLabel: string;
  description: string;
  features: string[];
  usage: {
    validationsThisMonth: number;
    validationsLimit: number;
    creditBalance: number;
    totalCreditsUsed: number;
  };
  limits: { validationsPerMonth: number; rpm: number };
}



export default function UsagePage() {
  const [me, setMe] = useState<PlanMe | null>(null);
  const [plans, setPlans] = useState<PlanFeature[]>([]);
  const [hasByok, setHasByok] = useState(false);
  const [loading, setLoading] = useState(true);
  const [actionState, setActionState] = useState<{
    planId?: string;
    status?: 'pending' | 'done' | 'error';
    message?: string;
  }>({});
  const refresh = () => {
    setLoading(true);
    // Don't let a stale error/success banner from a previous action survive a reload.
    setActionState({});
    Promise.all([
      fetch('/api/v1/plan/me').then((r) => r.json()),
      fetch('/api/v1/plan/list').then((r) => r.json()),
      fetch('/api/v1/model-providers').then((r) => r.json()),
    ])
      .then(([meRes, listRes, providersRes]) => {
        if (meRes?.success) setMe(meRes.data);
        if (listRes?.success) setPlans(listRes.data.plans);
        if (providersRes?.success) setHasByok(Array.isArray(providersRes.data) && providersRes.data.length > 0);
      })
      .catch((err) => console.error('Failed to load plan info:', err))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    refresh();
  }, []);

  // Verification lives entirely in /payment-callback — this page only starts checkouts.

  const handlePlanAction = async (plan: PlanFeature, isCurrent: boolean) => {
    // Gate on the *user's actual* plan, not the static per-plan `cta` field —
    // `cta: 'current'` is hardcoded on Free for everyone, which used to make the
    // Free card a permanently dead button for paying users (no downgrade path).
    if (isCurrent) return;
    if (plan.cta === 'contact') {
      setActionState({ planId: plan.id, status: 'done', message: 'Email jomodes82@gmail.com to activate this plan.' });
      return;
    }

    const isDowngrade = plan.id === 'free';
    if (isDowngrade && !confirm('Downgrade to Free? This cancels your paid subscription at the end of the current billing period.')) {
      return;
    }

    // Provider-neutral: the active gateway is an admin setting (Paddle or PesaPal),
    // and we don't know which one until the server responds.
    setActionState({
      planId: plan.id,
      status: 'pending',
      message: isDowngrade ? 'Updating your plan…' : 'Redirecting to secure checkout…'
    });

    try {
      const res = await fetch('/api/v1/plan/upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: plan.id,
          firstName: '',
          lastName: '',
          phone: '',
        }),
      });

      const data = await res.json();
      if (!res.ok || !data?.success) {
        setActionState({ planId: plan.id, status: 'error', message: data?.error?.message || 'Failed to initiate payment.' });
        return;
      }

      if (data.data?.paymentUrl) {
        // Whichever provider resolved server-side (Paddle overlay page or PesaPal iframe).
        window.location.href = data.data.paymentUrl;
      } else {
        // 'contact-sales' is not a purchase — don't dress it up as success.
        const isSale = data.data?.status !== 'contact-sales';
        setActionState({
          planId: plan.id,
          status: isSale ? 'done' : 'pending',
          message: data.data?.message || 'Plan updated.'
        });
        if (isSale) refresh();
      }
    } catch {
      setActionState({ planId: plan.id, status: 'error', message: 'Network error. Please try again.' });
    }
  };


  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-foreground">Usage & Plan</h1>
      <p className="mt-1 text-sm text-muted-foreground">Track usage and subscription information.</p>

      {actionState.message && (
        <div className={
          'mt-4 rounded-xl border px-4 py-3 text-sm ' +
          (actionState.status === 'error'
            ? 'border-red-300 bg-red-50 text-red-600 dark:border-red-800 dark:bg-red-950 dark:text-red-400'
            : actionState.status === 'done'
            ? 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-400'
            : 'border-border bg-secondary text-muted-foreground')
        }>
          {actionState.message}
        </div>
      )}

      {loading ? (
        <div className="mt-6 rounded-2xl border border-border bg-background p-6 text-sm text-muted-foreground">Loading...</div>
      ) : !me ? (
        <div className="mt-6 rounded-2xl border border-border bg-background p-6 text-sm text-muted-foreground">Could not load plan information.</div>
      ) : (
        <>
          <div className="mt-6 rounded-2xl border border-border bg-background p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current plan</div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-2xl font-semibold text-foreground">{me.planName}</span>
                  {hasByok && (
                    <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-xs font-semibold text-blue-500">BYOK</span>
                  )}
                </div>
                <div className="mt-1 text-sm text-muted-foreground">{me.priceLabel}</div>
                {hasByok && (
                  <div className="mt-1 text-xs text-blue-500/80">Using your own API key — validations billed to your provider</div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-8">
            <h2 className="text-lg font-semibold text-foreground">Available plans</h2>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              {plans.map((plan) => {
                const isCurrent = plan.id === me.plan;
                const isActing = actionState.planId === plan.id && actionState.status === 'pending';
                return (
                  <div key={plan.id} className={'rounded-2xl border bg-background p-5 ' + (isCurrent ? 'border-foreground' : 'border-border')}>
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-semibold text-foreground">{plan.name}</div>
                      {isCurrent && (
                        <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-medium uppercase text-foreground">Current</span>
                      )}
                    </div>
                    <div className="mt-2 text-2xl font-semibold text-foreground">{plan.priceLabel}</div>
                    <div className="mt-2 text-sm text-muted-foreground">{plan.description}</div>
                    <ul className="mt-4 space-y-1 text-sm text-muted-foreground">
                      {plan.features.map((f) => <li key={f}>• {f}</li>)}
                    </ul>
                    <button
                      disabled={isCurrent || isActing}
                      onClick={() => handlePlanAction(plan, isCurrent)}
                      className={
                        'mt-5 w-full rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ' +
                        (isCurrent
                          ? 'border border-border text-muted-foreground'
                          : plan.cta === 'contact'
                          ? 'border border-border text-foreground hover:bg-secondary'
                          : 'bg-foreground text-background hover:bg-foreground/90')
                      }
                    >
                      {isCurrent
                        ? 'Current plan'
                        : isActing
                        ? 'Processing…'
                        : plan.cta === 'contact'
                        ? 'Contact us'
                        : // Don't label a cheaper plan "Upgrade" — Free and same-price
                          // lateral moves (Pro <-> Team) were both mislabelled.
                        plan.priceUsd !== null && me.priceUsd !== null && plan.priceUsd < me.priceUsd
                        ? `Downgrade to ${plan.name}`
                        : plan.priceUsd !== null && me.priceUsd !== null && plan.priceUsd === me.priceUsd
                        ? `Switch to ${plan.name}`
                        : `Upgrade to ${plan.name}`}
                    </button>
                    {actionState.planId === plan.id && actionState.message && (
                      <div className={'mt-2 text-xs ' + (actionState.status === 'error' ? 'text-red-500' : 'text-muted-foreground')}>
                        {actionState.message}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

    </div>
  );
}
