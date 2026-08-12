import Link from 'next/link';
import { LEGAL_LAST_UPDATED } from '@/lib/legal';

/**
 * Shared shell for the public legal pages. These must render for a logged-OUT
 * visitor (Paddle's reviewer will not have an account), so keep them free of
 * any authenticated data and keep their paths allowlisted in middleware.ts.
 */
export function LegalPage({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-5">
          <Link href="/" className="text-lg font-bold text-foreground">
            Villa Code
          </Link>
          <nav className="flex gap-5 text-sm text-muted-foreground">
            <Link href="/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/refund-policy" className="hover:text-foreground">Refunds</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-14">
        <h1 className="text-3xl font-bold text-foreground">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated: {LEGAL_LAST_UPDATED}</p>
        {intro && <p className="mt-6 text-base leading-relaxed text-muted-foreground">{intro}</p>}
        <div className="legal-body mt-10 space-y-8">{children}</div>
      </main>

      <footer className="border-t border-border py-10">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-6 text-xs text-muted-foreground sm:flex-row sm:justify-between">
          <span>© {new Date().getFullYear()} Villa Code. All rights reserved.</span>
          <span className="flex gap-4">
            <Link href="/terms" className="hover:text-foreground">Terms of Service</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy Notice</Link>
            <Link href="/refund-policy" className="hover:text-foreground">Refund Policy</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}

export function Section({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-lg font-semibold text-foreground">{heading}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted-foreground [&_a]:underline [&_a:hover]:text-foreground [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-2">
        {children}
      </div>
    </section>
  );
}
