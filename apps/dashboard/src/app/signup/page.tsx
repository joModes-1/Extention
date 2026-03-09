'use client';

export const dynamic = 'force-dynamic';

import { Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

function SignupInner() {
  const router = useRouter();
  const search = useSearchParams();
  const nextPath = search.get('next') || '/dashboard';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organization, setOrganization] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          organization: organization || undefined
        })
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.error?.message || 'Failed to create account';
        setError(msg);
        return;
      }

      router.replace(nextPath);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-background shadow-sm p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold text-foreground">Create account</h1>
          <Link className="text-sm text-muted-foreground hover:text-foreground" href="/login">
            Sign in
          </Link>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">Get started with AI Validator.</p>

        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
          <div>
            <label className="block text-sm font-medium text-foreground">Email</label>
            <input
              className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground">Password</label>
            <input
              type="password"
              className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground">Organization (optional)</label>
            <input
              className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-foreground"
              value={organization}
              onChange={(e) => setOrganization(e.target.value)}
              autoComplete="organization"
            />
          </div>

          {error ? <div className="text-sm text-red-600">{error}</div> : null}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-foreground px-3 py-2 font-medium text-background disabled:opacity-60"
          >
            {loading ? 'Creating…' : 'Create account'}
          </button>

          <p className="text-xs text-muted-foreground">
            By creating an account you agree to basic usage policies. No enterprise extras.
          </p>
        </form>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupInner />
    </Suspense>
  );
}
