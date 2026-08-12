'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';

interface Invoice {
  id: string;
  invoiceNumber: string;
  orderTrackingId: string;
  plan: string;
  amount: number;
  currency: string;
  status: 'paid' | 'pending';
  createdAt: string;
  paidAt: string | null;
}

interface PlanInfo {
  plan: string;
  planName: string;
  priceLabel: string;
  usage: {
    validationsThisMonth: number;
    validationsLimit: number;
    creditBalance: number;
  };
}

function StatusBadge({ status }: { status: 'paid' | 'pending' }) {
  return (
    <span className={clsx(
      'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
      status === 'paid'
        ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
        : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400'
    )}>
      {status === 'paid' ? 'Paid' : 'Pending'}
    </span>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}

function formatAmount(amount: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

export default function BillingPage() {
  const router = useRouter();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch('/api/v1/plan/invoices').then(r => r.json()),
      fetch('/api/v1/plan/me').then(r => r.json())
    ])
      .then(([inv, pl]) => {
        if (!inv.success && inv.error?.message === 'Not authenticated') {
          router.push('/login');
          return;
        }
        if (inv.success) setInvoices(inv.data.invoices);
        else setError(inv.error?.message || 'Failed to load invoices');
        if (pl.success) setPlan(pl.data);
      })
      .catch(() => setError('Failed to load billing data'))
      .finally(() => setLoading(false));
  }, [router]);

  const totalPaid = invoices
    .filter(i => i.status === 'paid')
    .reduce((sum, i) => sum + i.amount, 0);

  return (
    <div className="max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-foreground">Billing &amp; Invoices</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          View your payment history and invoices.
        </p>
      </div>

      {/* Current plan card */}
      {plan && (
        <div className="mb-6 rounded-2xl border border-border bg-background p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">Current Plan</div>
              <div className="mt-1 text-xl font-semibold text-foreground">{plan.planName}</div>
              <div className="mt-0.5 text-sm text-muted-foreground">{plan.priceLabel}</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Total paid (all time)</div>
              <div className="mt-1 text-xl font-semibold text-foreground">
                {formatAmount(totalPaid, 'USD')}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Invoices table */}
      <div className="rounded-2xl border border-border bg-background">
        <div className="border-b border-border px-6 py-4">
          <h2 className="text-sm font-semibold text-foreground">Payment History</h2>
        </div>

        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            Loading invoices...
          </div>
        ) : error ? (
          <div className="px-6 py-12 text-center text-sm text-red-500">{error}</div>
        ) : invoices.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="text-3xl mb-3">🧾</div>
            <div className="text-sm font-medium text-foreground">No invoices yet</div>
            <div className="mt-1 text-xs text-muted-foreground">
              Your payment history will appear here after your first purchase.
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {/* Header row */}
            <div className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] gap-4 px-6 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <span>Invoice</span>
              <span>Plan</span>
              <span>Date</span>
              <span>Amount</span>
              <span>Status</span>
            </div>

            {invoices.map((inv) => (
              <div
                key={inv.id}
                className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] gap-4 items-center px-6 py-4 text-sm hover:bg-secondary/50 transition-colors"
              >
                <div>
                  <div className="font-medium text-foreground">{inv.invoiceNumber}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground font-mono truncate max-w-[140px]">
                    {inv.orderTrackingId}
                  </div>
                </div>

                <div className="capitalize text-foreground">{inv.plan}</div>

                <div className="text-muted-foreground">
                  {formatDate(inv.createdAt)}
                  {inv.paidAt && inv.paidAt !== inv.createdAt && (
                    <div className="text-xs">Paid {formatDate(inv.paidAt)}</div>
                  )}
                </div>

                <div className="font-medium text-foreground">
                  {formatAmount(inv.amount, inv.currency)}
                </div>

                <StatusBadge status={inv.status} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Note */}
      <p className="mt-4 text-xs text-muted-foreground">
        {/* Provider is an admin setting (Paddle or PesaPal) and can differ per payment,
            so naming one here sends refund/dispute requests to the wrong processor. */}
        Payments are processed securely by our payment provider. For disputes or refund requests contact{' '}
        <a href="mailto:support@afya.ai" className="underline hover:text-foreground">
          support@afya.ai
        </a>
        .
      </p>
    </div>
  );
}
