'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';

function LoginInner() {
  const router = useRouter();
  const search = useSearchParams();
  const nextPath = search.get('next') || '/dashboard';
  const ideType = search.get('ide');
  const redirectUri = search.get('redirect');
  const machineId = search.get('machineId');

  const [step, setStep] = useState<'login' | 'verify'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendMsg, setResendMsg] = useState('');
  const autoSubmitted = useRef(false);

  // Pre-fill from signup redirect and auto-submit
  useEffect(() => {
    const prefillEmail = search.get('email');
    const prefillPassword = sessionStorage.getItem('prefill_password');
    if (prefillEmail) setEmail(decodeURIComponent(prefillEmail));
    if (prefillPassword) {
      setPassword(prefillPassword);
      sessionStorage.removeItem('prefill_password');
    }
    if (prefillEmail && prefillPassword && !autoSubmitted.current) {
      autoSubmitted.current = true;
      setTimeout(() => {
        document.getElementById('login-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }, 100);
    }
  }, []);

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, ...(machineId ? { machineId } : {}) })
      }).catch(() => null);

      if (!res) { setError('Cannot reach the server. Check your connection.'); return; }

      const data = await res.json().catch(() => null);

      if (res.status === 403 && data?.error?.code === 'EMAIL_NOT_VERIFIED') {
        setStep('verify');
        return;
      }

      if (res.status === 403 && (data?.error?.code === 'MACHINE_MISMATCH' || data?.error?.code === 'MACHINE_ALREADY_REGISTERED')) {
        setError(data.error.message || 'This account is already linked to a different device.');
        return;
      }

      if (!res.ok) { 
        setError(data?.error?.message || 'Invalid credentials'); 
        return; 
      }

      if (!data?.success && data?.error) {
        setError(data.error.message || 'Authentication failed');
        return;
      }

      if (!data?.data) { 
        setError('Invalid response from server'); 
        return; 
      }

      const { accessToken, refreshToken, user } = data.data;

      if (ideType && redirectUri) {
        const successUrl = `/login/success?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}&accessToken=${encodeURIComponent(accessToken)}&refreshToken=${encodeURIComponent(refreshToken)}&email=${encodeURIComponent(user.email)}&userId=${encodeURIComponent(user.id)}`;
        router.replace(successUrl);
        return;
      }
      router.replace(nextPath);
    } finally {
      setLoading(false);
    }
  }

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: code.trim() })
      }).catch(() => null);

      if (!res) { setError('Cannot reach the server.'); return; }

      const data = await res.json().catch(() => null);
      if (!res.ok) { setError(data?.error?.message || 'Verification failed'); return; }

      const { accessToken, refreshToken, user } = data.data;

      if (ideType && redirectUri) {
        const successUrl = `/login/success?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}&accessToken=${encodeURIComponent(accessToken)}&refreshToken=${encodeURIComponent(refreshToken)}&email=${encodeURIComponent(user.email)}&userId=${encodeURIComponent(user.id)}`;
        router.replace(successUrl);
        return;
      }
      router.replace(nextPath);
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    setResendMsg('');
    const res = await fetch('/api/auth/resend-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    }).catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => null);
    setResendMsg(data?.data?.message || 'New code sent.');
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-background shadow-sm p-6">

        {step === 'login' ? (
          <>
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-semibold text-foreground">Sign in</h1>
              <Link
                className="text-sm text-muted-foreground hover:text-foreground"
                href={ideType && redirectUri ? `/signup?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}` : '/signup'}
              >
                Create account
              </Link>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">Use your AI Validator account.</p>

            <form id="login-form" className="mt-6 space-y-4" onSubmit={onLogin}>
              <div>
                <label className="block text-sm font-medium text-foreground">Email</label>
                <input
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground focus:outline-none focus:border-foreground"
                  type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email" required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-foreground">Password</label>
                <input
                  type="password"
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground focus:outline-none focus:border-foreground"
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password" required
                />
              </div>
              {error && <div className="text-sm text-red-600">{error}</div>}
              <button type="submit" disabled={loading}
                className="w-full rounded-xl bg-foreground px-3 py-2 font-medium text-background disabled:opacity-60">
                {loading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-foreground">Verify your email</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              A 6-digit code was sent to <strong>{email}</strong>. Enter it to continue.
            </p>
            <form className="mt-6 space-y-4" onSubmit={onVerify}>
              <div>
                <label className="block text-sm font-medium text-foreground">Verification code</label>
                <input
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground text-center text-2xl font-mono tracking-widest focus:outline-none focus:border-foreground"
                  value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric" maxLength={6} placeholder="000000" required
                />
              </div>
              {error && <div className="text-sm text-red-600">{error}</div>}
              {resendMsg && <div className="text-sm text-green-600">{resendMsg}</div>}
              <button type="submit" disabled={loading || code.length < 6}
                className="w-full rounded-xl bg-foreground px-3 py-2 font-medium text-background disabled:opacity-60">
                {loading ? 'Verifying…' : 'Verify & sign in'}
              </button>
              <button type="button" onClick={resend}
                className="w-full text-sm text-muted-foreground hover:text-foreground text-center">
                Didn&apos;t get the code? Resend
              </button>
              <button type="button" onClick={() => { setStep('login'); setCode(''); setError(null); }}
                className="w-full text-sm text-muted-foreground hover:text-foreground text-center">
                ← Back to sign in
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center text-muted-foreground text-sm">Loading...</div>
      </div>
    }>
      <LoginInner />
    </Suspense>
  );
}
