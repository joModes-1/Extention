'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function PaymentCallbackInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState<'verifying' | 'success' | 'failed' | 'error'>('verifying');
  const [message, setMessage] = useState('Verifying your payment…');

  useEffect(() => {
    const orderTrackingId = searchParams.get('OrderTrackingId');
    if (!orderTrackingId) {
      setStatus('error');
      setMessage('No order ID found. Please contact support.');
      return;
    }

    let attempts = 0;
    const maxAttempts = 12;

    const poll = async () => {
      attempts++;
      try {
        const res = await fetch(`/api/v1/plan/verify/${orderTrackingId}`);
        const data = await res.json();

        if (data?.data?.status === 'completed') {
          setStatus('success');
          setMessage('Payment confirmed! Redirecting…');
          setTimeout(() => router.replace('/usage'), 1500);
          return;
        }

        if (data?.data?.status === 'failed') {
          setStatus('failed');
          setMessage('Payment failed or was cancelled. No charge was made.');
          return;
        }

        if (attempts >= maxAttempts) {
          setStatus('error');
          setMessage(`Verification timed out. Order ID: ${orderTrackingId} — contact support if you were charged.`);
          return;
        }

        // Show live PesaPal status while waiting
        const raw = data?.data?.rawStatus;
        if (raw) setMessage(`Verifying… PesaPal status: ${raw}`);
        setTimeout(poll, 5000);
      } catch {
        if (attempts >= maxAttempts) {
          setStatus('error');
          setMessage('Could not verify payment. Check your plan page or contact support.');
        } else {
          setTimeout(poll, 5000);
        }
      }
    };

    poll();
  }, [searchParams, router]);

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
          <button onClick={() => router.replace('/usage')}
            className="mt-6 rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background">
            Go to plan page
          </button>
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
