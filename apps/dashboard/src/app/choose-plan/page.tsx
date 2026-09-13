'use client';

import Link from 'next/link';
import { ArrowRight, CreditCard, KeyRound, ShieldCheck } from 'lucide-react';

export default function ChoosePlanPage() {
  return (
    <main className="min-h-screen bg-[#050505] px-4 py-10 text-white sm:px-6">
      <div className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-5xl items-center justify-center">
        <div className="w-full">
          <div className="mx-auto max-w-2xl text-center">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Account ready
            </div>
            <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
              Choose how to use Villa
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-zinc-400 sm:text-base">
              Use Villa&apos;s managed plans for a simple monthly experience, or connect your own AI
              provider key and pay that provider directly.
            </p>
          </div>

          <div className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
            <Link
              href="/usage"
              className="group rounded-3xl border border-white/15 bg-white/[0.07] p-6 transition-colors hover:border-white/35 hover:bg-white/[0.1] sm:p-8"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300">
                <CreditCard className="h-6 w-6" />
              </div>
              <h2 className="mt-8 text-2xl font-semibold">Continue with a plan</h2>
              <p className="mt-3 min-h-12 text-sm leading-6 text-zinc-400">
                Choose a plan, get managed usage, and pay Villa securely through checkout.
              </p>
              <span className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-white">
                View plans
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </span>
            </Link>

            <Link
              href="/model-providers"
              className="group rounded-3xl border border-blue-400/30 bg-blue-400/[0.08] p-6 transition-colors hover:border-blue-300/55 hover:bg-blue-400/[0.13] sm:p-8"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-400/15 text-blue-300">
                <KeyRound className="h-6 w-6" />
              </div>
              <h2 className="mt-8 text-2xl font-semibold">Bring your own key</h2>
              <p className="mt-3 min-h-12 text-sm leading-6 text-zinc-300/80">
                Connect your OpenAI, Anthropic, Google, or other provider API key and pay them
                directly.
              </p>
              <span className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-white">
                Add an API key
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </span>
            </Link>
          </div>

          <p className="mt-8 text-center text-xs text-zinc-500">
            You can change this choice later from Usage &amp; Plan or Model Provider API.
          </p>
        </div>
      </div>
    </main>
  );
}
