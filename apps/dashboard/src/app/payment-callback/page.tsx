'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function PaymentCallbackInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState<'verifying' | 'success' | 'failed' | 'error'>('verifying');
  const [message, setMessage] = useState('Verifying your payment…');
  // Bumping this re-runs the effect, restarting a poll that gave up.
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    // PesaPal appends ?OrderTrackingId=...; Paddle appends ?_ptxn=<transaction id> to
    // whatever URL we gave it. The backend already knows which provider each payment
    // used (PendingPayment.provider) and whether it was a plan or a wallet top-up
    // (PendingPayment.kind), so the client just hands over whichever id came back.
    const orderTrackingId = searchParams.get('OrderTrackingId') || searchParams.get('_ptxn');
    if (!orderTrackingId) {
      setStatus('error');
      setMessage('No order ID found. Please contact support.');
      return;
    }
    // Guard against a malformed id being interpolated into the request path.
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(orderTrackingId)) {
      setStatus('error');
      setMessage('That order reference is not valid. Please contact support.');
      return;
    }

    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 12;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(() => {
        timers.delete(t);
        if (!cancelled) fn();
      }, ms);
      timers.add(t);
    };

    const poll = async () => {
      if (cancelled) return;
      attempts++;
      try {
        const res = await fetch(`/api/v1/plan/verify/${encodeURIComponent(orderTrackingId)}`);
        const data = await res.json().catch(() => null);
        if (cancelled) return;

        // An expired session mid-checkout must not read as a failed payment.
        if (res.status === 401) {
          const back = `${window.location.pathname}${window.location.search}`;
          router.replace(`/login?next=${encodeURIComponent(back)}`);
          return;
        }

        // A definite server-side "no" (404 unknown/expired order, or any
        // success:false). Stop immediately instead of spinning for 60s and then
        // blaming a timeout.
        if (!res.ok || data?.success === false) {
          setStatus('error');
          setMessage(data?.error?.message || 'We could not verify this payment. Please contact support.');
          return;
        }

        const payload = data?.data;
        if (payload?.status === 'completed') {
          const isWallet = payload?.kind === 'wallet';
          setStatus('success');
          setMessage(isWallet ? 'Payment confirmed! Credit added. Redirecting…' : 'Payment confirmed! Redirecting…');
          later(() => router.replace('/usage'), 1500);
          return;
        }

        if (payload?.status === 'failed') {
          setStatus('failed');
          setMessage('Payment failed or was cancelled. No charge was made.');
          return;
        }

        if (attempts >= maxAttempts) {
          setStatus('error');
          setMessage(`Verification timed out. Order ID: ${orderTrackingId} — contact support if you were charged.`);
          return;
        }

        // Show the live provider status while waiting
        const raw = payload?.rawStatus;
        if (raw) setMessage(`Verifying… status: ${raw}`);
        later(poll, 5000);
      } catch {
        if (cancelled) return;
        if (attempts >= maxAttempts) {
          setStatus('error');
          setMessage('Could not verify payment. Check your plan page or contact support.');
        } else {
          later(poll, 5000);
        }
      }
    };

    poll();

    // Without this, navigating away leaves the loop running for up to 60s and a
    // late 'completed' would yank the user off whatever page they moved to.
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, [searchParams, router, retryToken]);

  const icon = { verifying: '⏳', success: '✅', failed: '❌', error: '⚠️' }[status];
  const color = {
    verifying: 'text-muted-foreground',
    success: 'text-green-600',
    failed: 'text-red-500',
    error: 'text-amber-500',
  }[status];

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="rounded-2xl border border-border bg-background p-10 text-center max-w-md w-full">
        <div className="text-4xl mb-4">{icon}</div>
        <div className={`text-sm font-medium ${color}`}>{message}</div>
        {status === 'verifying' && (
          <div className="mt-4 flex justify-center gap-1">
            {[0, 1, 2].map(i => (
              <div key={i} className="h-2 w-2 rounded-full bg-muted-foreground animate-bounce"
                style={{ animationDelay: `${i * 0.15}s` }} />
            ))}
          </div>
        )}
        {(status === 'failed' || status === 'error') && (
          <div className="mt-6 flex justify-center gap-2">
            {status === 'error' && (
              <button
                onClick={() => {
                  setStatus('verifying');
                  setMessage('Verifying your payment…');
                  setRetryToken((n) => n + 1);
                }}
                className="rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary">
                Try again
              </button>
            )}
            <button onClick={() => router.replace('/usage')}
              className="rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background">
              Go to plan page
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PaymentCallbackPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="rounded-2xl border border-border bg-background p-10 text-center max-w-md w-full">
          <div className="text-4xl mb-4">⏳</div>
          <div className="text-sm font-medium text-muted-foreground">Loading…</div>
        </div>
      </div>
    }>
      <PaymentCallbackInner />
    </Suspense>
  );
}
