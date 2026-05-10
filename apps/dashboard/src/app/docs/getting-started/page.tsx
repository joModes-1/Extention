'use client';

import Link from 'next/link';
import { 
  CheckIcon, 
  ArrowRightIcon, 
  ShieldCheckIcon, 
  CommandLineIcon, 
  CpuChipIcon,
  SparklesIcon,
  FingerPrintIcon
} from '@heroicons/react/24/outline';

export default function GettingStartedPage() {
  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Breadcrumb */}
      <nav className="mb-8">
        <ol className="flex items-center space-x-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          <li><Link href="/docs" className="hover:text-foreground">Documentation</Link></li>
          <li>/</li>
          <li className="text-foreground">Getting Started</li>
        </ol>
      </nav>

      <div className="mb-16">
        <h1 className="text-4xl font-black tracking-tight text-foreground sm:text-6xl mb-6">
           Quick <span className="text-gradient">Start</span>
        </h1>
        <p className="text-xl text-muted-foreground max-w-2xl leading-relaxed">
           Initialize Villa Code Reviewer in your local workspace in under 60 seconds.
        </p>
      </div>

      <div className="space-y-16">
         {/* Step 1 */}
         <section className="relative">
            <div className="flex gap-8">
               <div className="hidden md:flex flex-col items-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background font-black text-xl shadow-xl">1</div>
                  <div className="flex-1 w-px bg-border my-4" />
               </div>
               <div className="flex-1">
                  <div className="flex items-center gap-3 mb-6">
                     <CommandLineIcon className="h-6 w-6 text-blue-500" />
                     <h2 className="text-2xl font-black text-foreground">Install Extension</h2>
                  </div>
                  <div className="p-8 rounded-[32px] border border-border bg-secondary/20 mb-8">
                     <p className="text-muted-foreground mb-6 font-medium">
                        Search for <span className="text-foreground font-bold">"Villa Code Reviewer"</span> in the VS Code Marketplace.
                     </p>
                     <div className="space-y-4">
                        <div className="flex items-center gap-4 text-sm">
                           <kbd className="px-3 py-1.5 rounded-lg border border-border bg-background shadow-sm font-bold text-xs uppercase tracking-tighter text-foreground">⌘ + Shift + X</kbd>
                           <span className="text-muted-foreground font-medium">Open Extensions Panel</span>
                        </div>
                        <div className="flex items-center gap-4 text-sm">
                           <div className="px-3 py-1.5 rounded-lg border border-border bg-background shadow-sm font-mono text-xs text-blue-500">ext install jomodes.villa-code</div>
                           <span className="text-muted-foreground font-medium">CLI Installation</span>
                        </div>
                     </div>
                  </div>
               </div>
            </div>
         </section>

         {/* Step 2 */}
         <section className="relative">
            <div className="flex gap-8">
               <div className="hidden md:flex flex-col items-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background font-black text-xl shadow-xl">2</div>
                  <div className="flex-1 w-px bg-border my-4" />
               </div>
               <div className="flex-1">
                  <div className="flex items-center gap-3 mb-6">
                     <FingerPrintIcon className="h-6 w-6 text-purple-500" />
                     <h2 className="text-2xl font-black text-foreground">Authenticate</h2>
                  </div>
                  <div className="p-8 rounded-[32px] border border-border bg-secondary/20 mb-8">
                     <p className="text-muted-foreground mb-6 font-medium">
                        Create your identity to enable cloud-sync and advanced AI models.
                     </p>
                     <Link
                        href="/register"
                        className="inline-flex items-center gap-2 rounded-2xl bg-foreground px-8 py-3 text-sm font-bold text-background hover:bg-foreground/90 transition-all shadow-lg"
                     >
                        Create Developer Account
                        <ArrowRightIcon className="h-4 w-4" />
                     </Link>
                  </div>
               </div>
            </div>
         </section>

         {/* Step 3 */}
         <section className="relative">
            <div className="flex gap-8">
               <div className="hidden md:flex flex-col items-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background font-black text-xl shadow-xl">3</div>
               </div>
               <div className="flex-1">
                  <div className="flex items-center gap-3 mb-6">
                     <SparklesIcon className="h-6 w-6 text-amber-500" />
                     <h2 className="text-2xl font-black text-foreground">First Review</h2>
                  </div>
                  <div className="p-8 rounded-[32px] border border-border bg-secondary/20">
                     <div className="space-y-6">
                        <div className="flex gap-4">
                           <div className="h-6 w-6 rounded-full bg-emerald-500/10 flex items-center justify-center shrink-0">
                              <CheckIcon className="h-3 w-3 text-emerald-500" />
                           </div>
                           <p className="text-sm font-medium text-foreground">Open any code file (TS, JS, Rust, Go, Python)</p>
                        </div>
                        <div className="flex gap-4">
                           <div className="h-6 w-6 rounded-full bg-emerald-500/10 flex items-center justify-center shrink-0">
                              <CheckIcon className="h-3 w-3 text-emerald-500" />
                           </div>
                           <p className="text-sm font-medium text-foreground">Press <kbd className="px-2 py-1 border border-border bg-background rounded text-xs font-bold">⌘+Shift+V</kbd> to run analysis</p>
                        </div>
                        <div className="flex gap-4">
                           <div className="h-6 w-6 rounded-full bg-emerald-500/10 flex items-center justify-center shrink-0">
                              <CheckIcon className="h-3 w-3 text-emerald-500" />
                           </div>
                           <p className="text-sm font-medium text-foreground">Review detections and improve your logic</p>
                        </div>
                     </div>
                  </div>
               </div>
            </div>
         </section>
      </div>

      {/* Security Info */}
      <section id="security" className="mt-32 pt-16 border-t border-border">
         <div className="flex items-center gap-3 mb-8">
            <ShieldCheckIcon className="h-8 w-8 text-emerald-500" />
            <h2 className="text-3xl font-black text-foreground">Security & Data Privacy</h2>
         </div>
         <div className="grid gap-8 md:grid-cols-2">
            <div className="p-8 rounded-[32px] border border-border bg-background">
               <h3 className="text-lg font-bold text-foreground mb-4">Zero Knowledge Architecture</h3>
               <p className="text-sm text-muted-foreground leading-relaxed">
                  Your code is analyzed in ephemeral, isolated tunnels. We do not use your source code to train global models. Your intellectual property remains yours.
               </p>
            </div>
            <div className="p-8 rounded-[32px] border border-border bg-background">
               <h3 className="text-lg font-bold text-foreground mb-4">SOC2 Compliance</h3>
               <p className="text-sm text-muted-foreground leading-relaxed">
                  Villa Code adheres to strict security protocols. Every byte is encrypted in transit and at rest using AES-256 and TLS 1.3.
               </p>
            </div>
         </div>
      </section>
    </div>
  );
}
