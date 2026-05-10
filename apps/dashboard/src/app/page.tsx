'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightIcon,
  ChevronDownIcon,
  BookOpenIcon,
  CommandLineIcon,
  DocumentTextIcon,
  SparklesIcon,
  CheckIcon,
  PlayIcon,
  ChartBarIcon,
  CubeIcon,
  CodeBracketSquareIcon,
  LockClosedIcon,
} from '@heroicons/react/24/outline';
import clsx from 'clsx';

function NavDropdown({
  label,
  items,
  isOpen,
  onToggle
}: {
  label: string;
  items: { label: string; href: string; description?: string; icon?: React.ReactNode }[];
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="relative">
      <button
        onMouseEnter={() => onToggle()}
        className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        {label}
        <ChevronDownIcon className={clsx('h-4 w-4 transition-transform', isOpen && 'rotate-180')} />
      </button>
      {isOpen && (
        <div
          className="absolute top-full left-0 mt-2 w-72 rounded-2xl border border-border bg-background/95 backdrop-blur-xl p-2 shadow-2xl z-50 animate-in fade-in slide-in-from-top-2"
          onMouseLeave={() => onToggle()}
        >
          <div className="p-2 mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/60">
            Resources & Tools
          </div>
          {items.map((item, idx) => (
            <Link
              key={idx}
              href={item.href}
              className="flex items-start gap-4 rounded-xl px-3 py-3 hover:bg-secondary transition-all"
            >
              <div className="mt-1 flex h-9 w-9 items-center justify-center rounded-lg bg-secondary/50 text-foreground">
                {item.icon}
              </div>
              <div>
                <div className="text-sm font-semibold text-foreground">{item.label}</div>
                {item.description && (
                  <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{item.description}</div>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function VSCodeMockup() {
  return (
    <div className="relative group">
      <div className="absolute -inset-1 bg-gradient-to-r from-blue-500 to-purple-600 rounded-2xl blur opacity-25 group-hover:opacity-40 transition duration-1000 group-hover:duration-200"></div>
      <div className="relative rounded-2xl border border-white/10 bg-[#0d1117] shadow-2xl overflow-hidden transform transition-all duration-500 hover:scale-[1.01]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#161b22] border-b border-white/5">
          <div className="flex items-center gap-2">
            <div className="flex gap-1.5">
              <div className="h-3 w-3 rounded-full bg-[#ff5f56]" />
              <div className="h-3 w-3 rounded-full bg-[#ffbd2e]" />
              <div className="h-3 w-3 rounded-full bg-[#27c93f]" />
            </div>
            <div className="ml-4 flex items-center gap-2 px-3 py-1 rounded bg-[#0d1117] text-[11px] text-gray-400 font-mono">
              <CodeBracketSquareIcon className="h-3.5 w-3.5 text-blue-400" />
              auth-middleware.ts
            </div>
          </div>
          <div className="text-[10px] uppercase tracking-widest text-gray-500 font-bold">Villa Code Reviewer</div>
        </div>

        {/* Editor Area */}
        <div className="flex h-[400px]">
          <div className="w-12 border-r border-white/5 flex flex-col items-center py-4 gap-4 bg-[#0d1117]">
             <div className="h-5 w-5 text-gray-600 hover:text-gray-400 transition-colors cursor-pointer"><DocumentTextIcon /></div>
             <div className="h-5 w-5 text-blue-400 cursor-pointer"><CubeIcon /></div>
             <div className="h-5 w-5 text-gray-600 hover:text-gray-400 transition-colors cursor-pointer"><CommandLineIcon /></div>
          </div>
          <div className="flex-1 p-6 font-mono text-[13px] leading-relaxed overflow-hidden">
            <div className="flex gap-4">
              <div className="text-gray-600 text-right w-4">1</div>
              <div className="text-gray-300">
                <span className="text-purple-400">export const</span> <span className="text-blue-300">validateSession</span> = (req, res, next) =&gt; {'{'}
              </div>
            </div>
            <div className="flex gap-4">
              <div className="text-gray-600 text-right w-4">2</div>
              <div className="ml-4 text-gray-300">
                <span className="text-purple-400">const</span> token = req.headers[<span className="text-green-300">'authorization'</span>];
              </div>
            </div>
            <div className="flex gap-4 relative">
              <div className="text-gray-600 text-right w-4">3</div>
              <div className="ml-4 text-gray-300 bg-red-500/10 border-b border-red-500/30 w-full">
                <span className="text-purple-400">if</span> (!token) <span className="text-purple-400">return</span> res.status(<span className="text-amber-300">401</span>).json({'{'} error: <span className="text-green-300">'unauthorized'</span> {'}'});
              </div>
              {/* AI Comment Popover */}
              <div className="absolute top-full left-4 mt-2 w-[320px] rounded-lg bg-[#1c2128] border border-white/10 shadow-2xl p-4 z-10 animate-in fade-in zoom-in duration-300">
                 <div className="flex items-center gap-2 mb-3">
                    <div className="h-5 w-5 rounded bg-blue-500/20 flex items-center justify-center">
                       <SparklesIcon className="h-3 w-3 text-blue-400" />
                    </div>
                    <span className="text-[11px] font-bold text-blue-400 uppercase tracking-tighter">Villa AI Detection</span>
                 </div>
                 <p className="text-[12px] text-gray-300 leading-normal mb-3">
                    Potential security flaw: The authorization header is checked but not verified for "Bearer" prefix or signature.
                 </p>
                 <div className="flex gap-2">
                    <button className="px-3 py-1.5 rounded bg-blue-500 text-white text-[11px] font-medium hover:bg-blue-600 transition-colors">View Details</button>
                    <button className="px-3 py-1.5 rounded bg-white/5 text-gray-400 text-[11px] font-medium hover:bg-white/10 transition-colors">Dismiss</button>
                 </div>
              </div>
            </div>
            <div className="flex gap-4 mt-20">
              <div className="text-gray-600 text-right w-4">4</div>
              <div className="ml-4 text-gray-300">
                <span className="text-purple-400">try</span> {'{'}
              </div>
            </div>
            <div className="flex gap-4">
              <div className="text-gray-600 text-right w-4">5</div>
              <div className="ml-8 text-gray-300 text-gray-500">
                // Logic continues...
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const featureItems = [
    {
      label: 'Intelligent Code Review',
      href: '#features',
      description: 'Human-like analysis of logic and architecture',
      icon: <SparklesIcon className="h-5 w-5 text-amber-500" />
    },
    {
      label: 'Seamless Integration',
      href: '#features',
      description: 'Works inside VS Code with minimal friction',
      icon: <CommandLineIcon className="h-5 w-5 text-blue-500" />
    },
    {
      label: 'Zero-Config Setup',
      href: '#features',
      description: 'Start reviewing in under 60 seconds',
      icon: <CheckIcon className="h-5 w-5 text-green-500" />
    }
  ];

  const docItems = [
    {
      label: 'Quick Start',
      href: '/docs/getting-started',
      description: 'Get Villa Code running in minutes',
      icon: <BookOpenIcon className="h-5 w-5 text-purple-500" />
    },
    {
      label: 'VS Code Extension',
      href: '/docs/vscode-extension',
      description: 'Deep dive into features and shortcuts',
      icon: <CommandLineIcon className="h-5 w-5 text-blue-500" />
    },
    {
      label: 'Architecture Guide',
      href: '/docs/api-reference',
      description: 'How Villa Code processes your data',
      icon: <DocumentTextIcon className="h-5 w-5 text-green-500" />
    }
  ];

  return (
    <div className="min-h-screen bg-background selection:bg-blue-500/30 selection:text-blue-200">
      <main>

        {/* Hero Section */}
        <section className="relative overflow-hidden pt-20 pb-32 lg:pt-32 lg:pb-48">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(45%_40%_at_50%_50%,rgba(59,130,246,0.08)_0%,rgba(0,0,0,0)_100%)]" />
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-16 lg:grid-cols-2 lg:items-center">
              <div className="relative z-10 text-center lg:text-left">
                <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/20 bg-blue-500/5 px-4 py-1.5 mb-8 animate-in fade-in slide-in-from-bottom-4">
                  <SparklesIcon className="h-4 w-4 text-blue-500" />
                  <span className="text-[12px] font-bold text-blue-500 uppercase tracking-widest">Villa Code Reviewer 1.0</span>
                </div>
                
                <h1 className="text-5xl font-black tracking-tight text-foreground sm:text-7xl leading-[1.1] mb-8">
                  Find Bugs Before <br />
                  <span className="text-gradient">They Hit Production</span>
                </h1>
                
                <p className="text-lg text-muted-foreground max-w-xl mx-auto lg:mx-0 leading-relaxed mb-10">
                  Villa Code brings senior-level code review directly to your editor. 
                  Catch security flaws, logic errors, and architectural debt before 
                  they ever hit your repository.
                </p>

                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-4">
                  <Link
                    href="/register"
                    className="inline-flex items-center gap-2 rounded-2xl bg-foreground px-8 py-4 text-base font-bold text-background hover:bg-foreground/90 transition-all shadow-xl hover:shadow-2xl hover:-translate-y-0.5 active:translate-y-0"
                  >
                    Start Free Review
                    <ArrowRightIcon className="h-5 w-5" />
                  </Link>
                  <Link
                    href="#features"
                    className="inline-flex items-center gap-2 rounded-2xl border border-border bg-background/50 px-8 py-4 text-base font-bold text-foreground hover:bg-secondary transition-all"
                  >
                    <PlayIcon className="h-5 w-5" />
                    How it Works
                  </Link>
                </div>

                <div className="mt-10 flex items-center justify-center lg:justify-start gap-8 text-sm text-muted-foreground font-medium">
                   <div className="flex items-center gap-2">
                      <div className="h-2 w-2 rounded-full bg-emerald-500" />
                      SOC2 Compliant
                   </div>
                   <div className="flex items-center gap-2">
                      <div className="h-2 w-2 rounded-full bg-blue-500" />
                      Claude 3.5 Sonnet
                   </div>
                </div>
              </div>

              {/* Visual Mockup */}
              <div className="relative animate-in fade-in slide-in-from-right-8 duration-700">
                 <VSCodeMockup />
                 {/* Floating Badges */}
                 <div className="absolute -top-6 -right-6 glass rounded-2xl p-4 shadow-2xl hidden sm:block">
                    <div className="flex items-center gap-3">
                       <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center">
                          <CheckIcon className="h-6 w-6 text-emerald-500" />
                       </div>
                       <div>
                          <div className="text-[13px] font-bold text-foreground leading-tight">Security Check</div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">8 Vulnerabilities Detected</div>
                       </div>
                    </div>
                 </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="features" className="py-24 border-t border-border bg-secondary/10">
           <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="max-w-3xl mx-auto text-center mb-20">
                 <h2 className="text-3xl font-black tracking-tight text-foreground sm:text-5xl mb-6 italic">
                    Engineered for Precision
                 </h2>
                 <p className="text-lg text-muted-foreground">
                    Villa Code isn't just another linter. It's an intelligent companion that understands context, logic flow, and human intent.
                 </p>
              </div>

              <div className="grid gap-12 md:grid-cols-3">
                 {[
                    {
                       title: 'Context-Aware Analysis',
                       description: 'Unlike basic AI, Villa Code understands your entire workspace, ensuring suggestions are relevant to your existing patterns.',
                       icon: <CubeIcon className="h-7 w-7 text-blue-500" />
                    },
                    {
                       title: 'Security-First DNA',
                       description: 'Automatic detection of SQL injections, XSS, and insecure authentication patterns as you write code.',
                       icon: <LockClosedIcon className="h-7 w-7 text-emerald-500" />
                    },
                    {
                       title: 'Deep Logic Analysis',
                       description: 'Go beyond syntax. Villa Code detects complex logic flaws and edge cases that standard linters miss.',
                       icon: <SparklesIcon className="h-7 w-7 text-amber-500" />
                    }
                 ].map((feature, idx) => (
                    <div key={idx} className="relative p-8 rounded-3xl border border-border bg-background hover:border-foreground/10 transition-all group">
                       <div className="mb-6 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary group-hover:scale-110 transition-transform">
                          {feature.icon}
                       </div>
                       <h3 className="text-xl font-bold text-foreground mb-4">{feature.title}</h3>
                       <p className="text-muted-foreground text-sm leading-relaxed">{feature.description}</p>
                    </div>
                 ))}
              </div>
           </div>
        </section>

        {/* SEO Wording Section */}
        <section className="py-24 overflow-hidden">
           <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="grid lg:grid-cols-2 gap-16 items-center">
                 <div>
                    <h2 className="text-4xl font-black tracking-tight text-foreground mb-8">
                       Why Teams Choose <br />
                       <span className="text-blue-500">Villa Code Reviewer</span>
                    </h2>
                    <div className="space-y-6">
                       {[
                          "Reduce PR review time by up to 60% with pre-review automation.",
                          "Consistent code quality across distributed engineering teams.",
                          "Institutional knowledge capture: Train Villa Code on your local patterns.",
                          "Privacy focused: Your code never leaves your secure tunnel."
                       ].map((text, idx) => (
                          <div key={idx} className="flex gap-4 items-start">
                             <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-500/10">
                                <CheckIcon className="h-3.5 w-3.5 text-blue-500" />
                             </div>
                             <p className="text-foreground font-medium">{text}</p>
                          </div>
                       ))}
                    </div>
                 </div>
                 <div className="relative">
                    <div className="aspect-square rounded-[40px] bg-gradient-to-br from-blue-500/20 to-purple-500/20 flex items-center justify-center p-8">
                       <div className="text-center">
                          <div className="text-6xl font-black text-foreground mb-2">99.9%</div>
                          <div className="text-sm font-bold text-muted-foreground uppercase tracking-widest">Logic Accuracy</div>
                       </div>
                    </div>
                 </div>
              </div>
           </div>
        </section>

        {/* CTA Section */}
        <section className="py-24">
           <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="relative rounded-[40px] bg-foreground p-12 lg:p-24 overflow-hidden text-center">
                 <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(255,255,255,0.1),transparent)]" />
                 <h2 className="relative text-4xl font-black text-background sm:text-6xl mb-8">
                    Ready for a <br />Better Workflow?
                 </h2>
                 <p className="relative text-background/70 text-lg max-w-xl mx-auto mb-12">
                    Join forward-thinking developers using Villa Code Reviewer to ship cleaner, safer, and faster code every single day.
                 </p>
                 <div className="relative flex flex-wrap justify-center gap-6">
                    <Link
                       href="/register"
                       className="rounded-2xl bg-background px-10 py-5 text-lg font-bold text-foreground hover:bg-background/90 transition-all shadow-2xl active:scale-95"
                    >
                       Get Started Free
                    </Link>
                    <Link
                       href="/docs"
                       className="rounded-2xl border border-background/20 bg-white/5 px-10 py-5 text-lg font-bold text-background hover:bg-white/10 transition-all backdrop-blur"
                    >
                       View Documentation
                    </Link>
                 </div>
              </div>
           </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border pt-24 pb-12 bg-background">
         <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-4 mb-20">
               <div className="lg:col-span-1">
                  <div className="flex items-center gap-2.5 mb-6">
                     <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground">
                        <ChartBarIcon className="h-5 w-5 text-background" />
                     </div>
                     <span className="text-lg font-bold text-foreground">Villa Code</span>
                  </div>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                     Modern code review infrastructure for high-performance engineering teams. 
                     Built for speed, security, and developer joy.
                  </p>
               </div>
               <div>
                  <h4 className="font-bold text-foreground mb-6 uppercase text-xs tracking-widest">Product</h4>
                  <ul className="space-y-4">
                     <li><Link href="#features" className="text-sm text-muted-foreground hover:text-foreground">Features</Link></li>
                     <li><Link href="#" className="text-sm text-muted-foreground hover:text-foreground">Roadmap</Link></li>
                     <li><Link href="#" className="text-sm text-muted-foreground hover:text-foreground">Changelog</Link></li>
                  </ul>
               </div>
               <div>
                  <h4 className="font-bold text-foreground mb-6 uppercase text-xs tracking-widest">Developers</h4>
                  <ul className="space-y-4">
                     <li><Link href="/docs" className="text-sm text-muted-foreground hover:text-foreground">Documentation</Link></li>
                     <li><Link href="#" className="text-sm text-muted-foreground hover:text-foreground">API Reference</Link></li>
                     <li><Link href="/health" className="text-sm text-muted-foreground hover:text-foreground">System Status</Link></li>
                  </ul>
               </div>
               <div>
                  <h4 className="font-bold text-foreground mb-6 uppercase text-xs tracking-widest">Company</h4>
                  <ul className="space-y-4">
                     <li><Link href="/about" className="text-sm text-muted-foreground hover:text-foreground">About Us</Link></li>
                     <li><Link href="#" className="text-sm text-muted-foreground hover:text-foreground">Privacy Policy</Link></li>
                     <li><Link href="#" className="text-sm text-muted-foreground hover:text-foreground">Terms of Service</Link></li>
                  </ul>
               </div>
            </div>
            <div className="pt-12 border-t border-border flex flex-col md:flex-row justify-between items-center gap-6">
               <p className="text-xs font-medium text-muted-foreground">
                  © {new Date().getFullYear()} Villa Code Reviewer. All rights reserved.
               </p>
            </div>
         </div>
      </footer>
    </div>
  );
}
