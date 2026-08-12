'use client';

import { useEffect, useRef, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

/**
 * Paddle checkout page.
 *
 * Paddle Billing has NO hosted checkout page of its own. A transaction's
 * `checkout.url` is simply the seller's "default payment link" with
 * `?_ptxn=<transaction_id>` appended — the seller must host a page there that
 * loads Paddle.js and opens the checkout overlay for that transaction.
 * This is that page.
 *
 * Configure it in the Paddle dashboard under
 *   Checkout > Checkout settings > Default payment link
 * as `<dashboard origin>/checkout` (e.g. http://localhost:3002/checkout in
 * sandbox, https://villacode.site/checkout in production).
 *
 * PesaPal is unaffected — it hosts its own payment page and never lands here.
 */

const PADDLE_JS = 'https://cdn.paddle.com/paddle/v2/paddle.js';

declare global {
  interface Window {
    Paddle?: {
      Environment: { set: (env: 'sandbox' | 'production') => void };
      Initialize: (opts: { token: string; eventCallback?: (ev: { name?: string }) => void }) => void;
      Checkout: { open: (opts: Record<string, unknown>) => void };
    };
  }
}

function loadPaddleJs(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.Paddle) return resolve();
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${PADDLE_JS}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Paddle.js')));
      return;
    }
    const script = document.createElement('script');
    script.src = PADDLE_JS;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Paddle.js'));
    document.head.appendChild(script);
  });
}

function CheckoutInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  // React 18 StrictMode double-invokes effects in dev; opening the overlay twice
  // stacks two iframes over each other.
  const openedRef = useRef(false);

  useEffect(() => {
    const transactionId = searchParams.get('_ptxn');
    if (!transactionId) {
      setError('No transaction reference found. Start the upgrade again from the plan page.');
      return;
    }
    if (!/^txn_[A-Za-z0-9]+$/.test(transactionId)) {
      setError('That transaction reference is not valid.');
      return;
    }

    const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
    if (!token) {
      setError('Payments are not configured (missing Paddle client token). Please contact support.');
      return;
    }
    if (openedRef.current) return;
    openedRef.current = true;

    let cancelled = false;

    // If Paddle never renders, don't spin forever with no explanation — the most
    // common cause is the page origin not matching the Default payment link
    // configured in Paddle (scheme included: http:// vs https://).
    let opened = false;
    const watchdog = setTimeout(() => {
      if (!cancelled && !opened) {
        setError(
          `The payment form did not open. This usually means this page's address (${window.location.origin}) ` +
            `does not match the "Default payment link" configured in Paddle > Checkout > Checkout settings ` +
            `— the scheme (http vs https) must match too. Check the browser console for the exact Paddle error.`
        );
      }
    }, 10000);

    loadPaddleJs()
      .then(() => {
        if (cancelled || !window.Paddle) return;
        // Client-side tokens are environment-scoped: `test_` = sandbox, `live_` = production.
        window.Paddle.Environment.set(token.startsWith('test_') ? 'sandbox' : 'production');
        window.Paddle.Initialize({
          token,
          eventCallback: (ev) => {
            // Surface what Paddle is actually doing — without this the page can only
            // report "it didn't work".
            console.log('[Paddle]', ev?.name, ev);
            if (ev?.name === 'checkout.loaded' || ev?.name === 'checkout.customer.created') {
              opened = true;
            }
            if (ev?.name === 'checkout.error') {
              setError(
                `Paddle could not open this checkout: ${
                  (ev as { detail?: string })?.detail || 'see the browser console for details'
                }`
              );
            }
            // Belt-and-braces: successUrl already handles the happy path, but if the
            // overlay completes without navigating (it can, on some payment methods),
            // send the user to verification ourselves.
            if (ev?.name === 'checkout.completed') {
              router.replace(`/payment-callback?_ptxn=${encodeURIComponent(transactionId)}`);
            }
          }
        });
        window.Paddle.Checkout.open({
          transactionId,
          settings: {
            displayMode: 'overlay',
            successUrl: `${window.location.origin}/payment-callback?_ptxn=${encodeURIComponent(transactionId)}`
          }
        });
      })
      .catch((err) => {
        console.error('[Paddle] checkout open failed', err);
        if (!cancelled) setError(`Could not load the payment form: ${err?.message || 'unknown error'}`);
      });

    return () => {
      cancelled = true;
      clearTimeout(watchdog);
    };
  }, [searchParams, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="w-full max-w-md rounded-2xl border border-border bg-background p-10 text-center">
        <div className="mb-4 text-4xl">{error ? '⚠️' : '🔒'}</div>
        <div className={`text-sm font-medium ${error ? 'text-amber-500' : 'text-muted-foreground'}`}>
          {error ?? 'Opening secure checkout…'}
        </div>
        {!error && (
          <div className="mt-4 flex justify-center gap-1">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground"
                style={{ animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </div>
        )}
        {error && (
          <button
            onClick={() => router.replace('/usage')}
            className="mt-6 rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background"
          >
            Go to plan page
          </button>
        )}
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <div className="w-full max-w-md rounded-2xl border border-border bg-background p-10 text-center">
            <div className="mb-4 text-4xl">🔒</div>
            <div className="text-sm font-medium text-muted-foreground">Loading…</div>
          </div>
        </div>
      }
    >
      <CheckoutInner />
    </Suspense>
  );
}
