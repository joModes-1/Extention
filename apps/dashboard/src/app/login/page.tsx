'use client';



export const dynamic = 'force-dynamic';



import { Suspense } from 'react';

import { useState } from 'react';

import { useRouter, useSearchParams } from 'next/navigation';

import Link from 'next/link';



function LoginInner() {

  const router = useRouter();

  const search = useSearchParams();

  const nextPath = search.get('next') || '/dashboard';



  const [email, setEmail] = useState('');

  const [password, setPassword] = useState('');

  const [loading, setLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);



  // Check if this is an IDE login flow

  const ideType = search.get('ide');

  const redirectUri = search.get('redirect');



  async function onSubmit(e: React.FormEvent) {

    e.preventDefault();

    setError(null);

    setLoading(true);



    try {

      const res = await fetch('/api/auth/login', {

        method: 'POST',

        headers: { 'Content-Type': 'application/json' },

        body: JSON.stringify({ email, password })

      });



      const data = await res.json().catch(() => null);

      if (!res.ok) {

        const msg = data?.error?.message || 'Invalid credentials';

        setError(msg);

        return;

      }



      // If IDE flow, redirect to IDE protocol with tokens

      if (ideType && redirectUri && data?.data) {

        const { accessToken, refreshToken, user } = data.data;

        const ideUrl = `${redirectUri}?accessToken=${encodeURIComponent(accessToken)}&refreshToken=${encodeURIComponent(refreshToken)}&email=${encodeURIComponent(user.email)}&userId=${user.id}`;

        window.location.href = ideUrl;

        return;

      }



      // Normal web flow

      router.replace(nextPath);

    } finally {

      setLoading(false);

    }

  }



  return (

    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 px-4">

      <div className="w-full max-w-md bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow p-6">

        <div className="flex items-center justify-between">

          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Sign in</h1>

          <Link className="text-sm text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white" href="/signup">

            Create account

          </Link>

        </div>

        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Use your AI Validator account</p>



        <form className="mt-6 space-y-4" onSubmit={onSubmit}>

          <div>

            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Email</label>

            <input

              className="mt-1 w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white px-3 py-2"

              value={email}

              onChange={(e) => setEmail(e.target.value)}

              autoComplete="email"

              required

            />

          </div>



          <div>

            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Password</label>

            <input

              type="password"

              className="mt-1 w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white px-3 py-2"

              value={password}

              onChange={(e) => setPassword(e.target.value)}

              autoComplete="current-password"

              required

            />

          </div>



          {error ? (

            <div className="text-sm text-red-600">{error}</div>

          ) : null}



          <button

            type="submit"

            disabled={loading}

            className="w-full rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-3 py-2 font-medium"

          >

            {loading ? 'Signing in…' : 'Sign in'}

          </button>

        </form>

      </div>

    </div>

  );

}



export default function LoginPage() {

  return (

    <Suspense>

      <LoginInner />

    </Suspense>

  );

}

