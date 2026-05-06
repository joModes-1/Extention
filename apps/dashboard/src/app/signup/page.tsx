'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

function SignupInner() {
  const router = useRouter();
  const search = useSearchParams();
  const nextPath = search.get('next') || '/dashboard';
  const ideType = search.get('ide');
  const redirectUri = search.get('redirect');
  const machineId = search.get('machineId') || undefined;

  const [step, setStep] = useState<'register' | 'verify'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organization, setOrganization] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendMsg, setResendMsg] = useState('');

  async function onRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, organization: organization || undefined, machineId })
      }).catch(() => null);

      if (!res) { setError('Cannot reach the server. Check your connection.'); return; }

      const data = await res.json().catch(() => null);
      if (res.status === 409 && data?.error?.code === 'USER_EXISTS') {
        sessionStorage.setItem('prefill_password', password);
        const base = ideType && redirectUri
          ? `/login?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}&email=${encodeURIComponent(email)}`
          : `/login?email=${encodeURIComponent(email)}`;
        router.replace(base);
        return;
      }
      if (!res.ok) { setError(data?.error?.message || 'Failed to create account'); return; }

      setStep('verify');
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

        {step === 'register' ? (
          <>
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-semibold text-foreground">
                {ideType ? 'Create account for IDE' : 'Create account'}
              </h1>
              <Link
                className="text-sm text-muted-foreground hover:text-foreground"
                href={ideType && redirectUri ? `/login?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}` : '/login'}
              >
                Sign in
              </Link>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">Get started with AI Validator.</p>

            <form className="mt-6 space-y-4" onSubmit={onRegister}>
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
                  autoComplete="new-password" minLength={8} required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-foreground">Organization <span className="text-muted-foreground">(optional)</span></label>
                <input
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground focus:outline-none focus:border-foreground"
                  value={organization} onChange={(e) => setOrganization(e.target.value)}
                />
              </div>
              {error && <div className="text-sm text-red-600">{error}</div>}
              <button type="submit" disabled={loading}
                className="w-full rounded-xl bg-foreground px-3 py-2 font-medium text-background disabled:opacity-60">
                {loading ? 'Creating…' : 'Create account'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-foreground">Check your email</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              We sent a 6-digit code to <strong>{email}</strong>. Enter it below to verify your account.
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
                {loading ? 'Verifying…' : 'Verify email'}
              </button>
              <button type="button" onClick={resend}
                className="w-full text-sm text-muted-foreground hover:text-foreground text-center">
                Didn&apos;t get the code? Resend
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default function SignupPage() {
  return <Suspense><SignupInner /></Suspense>;
}
