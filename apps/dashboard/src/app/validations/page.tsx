'use client';

import Link from 'next/link';

export default function ValidationsPage() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Validation History</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Review past validations.
          </p>
        </div>
        <Link
          href="/validate"
          className="rounded-xl bg-foreground px-4 py-2 text-sm font-medium text-background"
        >
          New validation
        </Link>
      </div>

      <div className="mt-6 rounded-2xl border border-border bg-background p-6">
        <div className="text-sm text-muted-foreground">Coming soon</div>
      </div>
    </div>
  );
}
