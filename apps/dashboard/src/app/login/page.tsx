'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Shield, KeyRound, Mail, ArrowRight } from 'lucide-react';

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
        document
          .getElementById('login-form')
          ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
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
        body: JSON.stringify({ email, password, ...(machineId ? { machineId } : {}) }),
      }).catch(() => null);

      if (!res) {
        setError('Cannot reach the server. Check your connection.');
        return;
      }

      const data = await res.json().catch(() => null);

      if (res.status === 403 && data?.error?.code === 'EMAIL_NOT_VERIFIED') {
        setStep('verify');
        return;
      }

      if (
        res.status === 403 &&
        (data?.error?.code === 'MACHINE_MISMATCH' ||
          data?.error?.code === 'MACHINE_ALREADY_REGISTERED')
      ) {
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
      const destination =
        nextPath === '/dashboard' && !search.get('next')
          ? '/choose-plan'
          : nextPath === '/admin' || nextPath.startsWith('/admin/')
            ? user?.role === 'admin'
              ? '/admin'
              : '/dashboard'
            : nextPath;
      router.replace(destination);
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
        body: JSON.stringify({ email, code: code.trim() }),
      }).catch(() => null);

      if (!res) {
        setError('Cannot reach the server.');
        return;
      }

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error?.message || 'Verification failed');
        return;
      }

      const { accessToken, refreshToken, user } = data.data;

      if (ideType && redirectUri) {
        const successUrl = `/login/success?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}&accessToken=${encodeURIComponent(accessToken)}&refreshToken=${encodeURIComponent(refreshToken)}&email=${encodeURIComponent(user.email)}&userId=${encodeURIComponent(user.id)}`;
        router.replace(successUrl);
        return;
      }
      const destination =
        nextPath === '/dashboard' && !search.get('next')
          ? '/choose-plan'
          : nextPath === '/admin' || nextPath.startsWith('/admin/')
            ? user?.role === 'admin'
              ? '/admin'
              : '/dashboard'
            : nextPath;
      router.replace(destination);
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    setResendMsg('');
    const res = await fetch('/api/auth/resend-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    if (!res) return;
    const data = await res.json().catch(() => null);
    setResendMsg(data?.data?.message || 'New code sent.');
  }

  return (
    <div className="min-h-screen bg-[#050505] flex items-center justify-center p-4 overflow-hidden relative">
      {/* Dynamic Background Gradients */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/10 blur-[120px] rounded-full animate-pulse" />
      <div
        className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/10 blur-[120px] rounded-full animate-pulse"
        style={{ animationDelay: '1s' }}
      />

      <div className="max-w-md w-full relative z-10 animate-in fade-in zoom-in duration-500">
        <div className="bg-[#111111]/80 backdrop-blur-2xl border border-white/10 rounded-3xl p-8 shadow-2xl">
          {step === 'login' ? (
            <>
              <div className="flex items-center justify-between mb-8">
                <h1 className="text-3xl font-bold text-white tracking-tight">Sign in</h1>
                <Link
                  className="text-sm font-semibold text-zinc-400 hover:text-white transition-colors"
                  href={
                    ideType && redirectUri
                      ? `/signup?ide=${encodeURIComponent(ideType)}&redirect=${encodeURIComponent(redirectUri)}`
                      : '/signup'
                  }
                >
                  Create account
                </Link>
              </div>
              <p className="text-zinc-400 mb-8 text-sm">Use your AI Validator account.</p>

              <form id="login-form" className="space-y-6" onSubmit={onLogin}>
                <div className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Email
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-zinc-500">
                      <Mail className="h-5 w-5" />
                    </div>
                    <input
                      className="w-full rounded-2xl border border-white/10 bg-white/5 pl-12 pr-4 py-3.5 text-white placeholder-zinc-600 focus:outline-none focus:border-white/20 transition-all text-sm leading-relaxed"
                      type="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      autoComplete="email"
                      placeholder="you@example.com"
                      required
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-zinc-500">
                      <KeyRound className="h-5 w-5" />
                    </div>
                    <input
                      type="password"
                      className="w-full rounded-2xl border border-white/10 bg-white/5 pl-12 pr-4 py-3.5 text-white placeholder-zinc-600 focus:outline-none focus:border-white/20 transition-all text-sm leading-relaxed"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="••••••••"
                      required
                    />
                  </div>
                </div>
                {error && (
                  <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-sm font-medium text-red-400 text-left animate-in fade-in duration-300">
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(255,255,255,0.2)] text-sm"
                >
                  {loading ? (
                    <span className="flex items-center gap-2">
                      <svg
                        className="animate-spin h-4 w-4 text-black"
                        fill="none"
                        viewBox="0 0 24 24"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        />
                      </svg>
                      Signing in…
                    </span>
                  ) : (
                    <>
                      Sign in
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-3xl font-bold text-white mb-2 tracking-tight">
                Verify your email
              </h1>
              <p className="text-zinc-400 mb-8 text-sm">
                A 6-digit code was sent to <strong className="text-white">{email}</strong>. Enter it
                to continue.
              </p>
              <form className="space-y-6" onSubmit={onVerify}>
                <div className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 text-center">
                    Verification code
                  </label>
                  <input
                    className="w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-4 text-white text-center text-3xl font-mono tracking-widest focus:outline-none focus:border-white/20 transition-all placeholder-zinc-700"
                    value={code}
                    onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    required
                  />
                </div>
                {error && (
                  <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-sm font-medium text-red-400 text-left animate-in fade-in duration-300">
                    {error}
                  </div>
                )}
                {resendMsg && (
                  <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-sm font-medium text-emerald-400 text-left animate-in fade-in duration-300">
                    {resendMsg}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading || code.length < 6}
                  className="w-full py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(255,255,255,0.2)] text-sm"
                >
                  {loading ? 'Verifying…' : 'Verify & sign in'}
                </button>

                <div className="flex flex-col gap-3 pt-2">
                  <button
                    type="button"
                    onClick={resend}
                    className="text-xs font-semibold text-zinc-400 hover:text-white transition-colors text-center uppercase tracking-wider"
                  >
                    Didn&apos;t get the code? Resend
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('login');
                      setCode('');
                      setError(null);
                    }}
                    className="text-xs font-semibold text-zinc-500 hover:text-zinc-300 transition-colors text-center uppercase tracking-wider"
                  >
                    ← Back to sign in
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#050505] p-4 relative overflow-hidden">
          <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/10 blur-[120px] rounded-full animate-pulse" />
          <div
            className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/10 blur-[120px] rounded-full animate-pulse"
            style={{ animationDelay: '1s' }}
          />
          <div className="relative z-10 text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-white mx-auto mb-4" />
            <div className="text-zinc-400 text-sm font-medium tracking-wide">Loading...</div>
          </div>
        </div>
      }
    >
      <LoginInner />
    </Suspense>
  );
}
