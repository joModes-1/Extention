'use client';

import Link from 'next/link';
import {
  ChartBarIcon,
  SparklesIcon,
  RocketLaunchIcon,
  UsersIcon,
  FingerPrintIcon,
  GlobeAltIcon,
  ArrowRightIcon
} from '@heroicons/react/24/outline';

export default function AboutPage() {
  const values = [
    {
      icon: FingerPrintIcon,
      title: 'Privacy by Design',
      description: 'Your source code is your most valuable asset. Villa Code is built with a security-first architecture where code analysis happens in isolated environments.'
    },
    {
      icon: RocketLaunchIcon,
      title: 'Engineering Velocity',
      description: 'We believe code reviews should accelerate development, not stall it. Our AI identifies trivial issues so humans can focus on complex architecture.'
    },
    {
      icon: GlobeAltIcon,
      title: 'Global Standards',
      description: 'Built on industry-standard best practices and security benchmarks (OWASP, SANS), ensuring your code meets world-class requirements.'
    }
  ];

  return (
    <div className="min-h-screen bg-background selection:bg-blue-500/30">
      {/* Header / Breadcrumb */}
      <div className="mx-auto max-w-5xl px-4 pt-12 pb-8">
        <nav className="mb-8 animate-in fade-in slide-in-from-bottom-2">
           <Link href="/" className="text-sm font-bold text-blue-500 uppercase tracking-widest hover:text-blue-600 transition-colors">
              ← Back to Home
           </Link>
        </nav>
        
        <div className="max-w-3xl">
           <h1 className="text-5xl font-black tracking-tight text-foreground sm:text-7xl mb-8 leading-[1.1]">
              Redefining the <br />
              <span className="text-gradient">Review Cycle</span>
           </h1>
           <p className="text-xl text-muted-foreground leading-relaxed">
              Villa Code Reviewer was born out of a simple frustration: code reviews take too long and often miss critical security flaws. 
              We're building the infrastructure to make code review as automated and reliable as CI/CD.
           </p>
        </div>
      </div>

      {/* Mission Section */}
      <section className="mx-auto max-w-5xl px-4 py-20">
         <div className="rounded-[40px] bg-secondary/30 border border-border p-8 lg:p-16 relative overflow-hidden">
            <div className="absolute top-0 right-0 -mt-20 -mr-20 h-64 w-64 bg-blue-500/10 rounded-full blur-3xl" />
            <h2 className="text-3xl font-black text-foreground mb-8">Our Mission</h2>
            <div className="grid gap-12 lg:grid-cols-2">
               <p className="text-lg text-muted-foreground leading-relaxed italic">
                  "Our goal is to empower every developer with a virtual senior engineer who never sleeps, never misses a semi-colon, and understands the deepest security implications of every line of code."
               </p>
               <div className="space-y-6">
                  <p className="text-foreground font-medium">
                     Villa Code isn't just about catching bugs. It's about institutional knowledge. By learning from your team's specific patterns and style guides, we create a review experience that feels native to your organization.
                  </p>
                  <p className="text-muted-foreground">
                     Whether you're a solo founder shipping fast or a Fortune 500 team managing thousands of microservices, Villa Code scales to meet your quality standards.
                  </p>
               </div>
            </div>
         </div>
      </section>

      {/* Values Grid */}
      <section className="mx-auto max-w-5xl px-4 py-20">
         <h2 className="text-2xl font-black text-foreground mb-12 uppercase tracking-widest text-center">Core Principles</h2>
         <div className="grid gap-8 md:grid-cols-3">
            {values.map((value, idx) => (
               <div key={idx} className="p-8 rounded-3xl border border-border bg-background hover:shadow-xl transition-all group">
                  <div className="mb-6 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-secondary group-hover:bg-blue-500 group-hover:text-white transition-colors">
                     <value.icon className="h-6 w-6" />
                  </div>
                  <h3 className="text-lg font-bold text-foreground mb-4">{value.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{value.description}</p>
               </div>
            ))}
         </div>
      </section>

      {/* Team / Info Section */}
      <section className="mx-auto max-w-5xl px-4 py-20 border-t border-border">
         <div className="grid gap-16 lg:grid-cols-2">
            <div>
               <h3 className="text-xl font-bold text-foreground mb-6">Built for Developers</h3>
               <div className="space-y-4">
                  {[
                     { label: 'Technology', value: 'Rust & TypeScript' },
                     { label: 'AI Engine', value: 'Claude 3.5 Sonnet / GPT-4o' },
                     { label: 'Latency', value: '< 2.5s avg. analysis' },
                     { label: 'Deployment', value: 'Cloud or On-Prem' }
                  ].map((item, idx) => (
                     <div key={idx} className="flex justify-between items-center py-3 border-b border-border/50">
                        <span className="text-sm font-bold uppercase tracking-widest text-muted-foreground">{item.label}</span>
                        <span className="text-sm font-bold text-foreground">{item.value}</span>
                     </div>
                  ))}
               </div>
            </div>
            <div className="rounded-[40px] bg-foreground p-12 text-center flex flex-col justify-center items-center">
               <h3 className="text-2xl font-black text-background mb-6">Ready to Experience <br />the Difference?</h3>
               <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-2xl bg-background px-8 py-4 text-base font-bold text-foreground hover:bg-background/90 transition-all shadow-xl"
               >
                  Get Started for Free
                  <ArrowRightIcon className="h-5 w-5" />
               </Link>
            </div>
         </div>
      </section>

      {/* Footer Branding */}
      <div className="mx-auto max-w-5xl px-4 py-20 text-center opacity-50">
         <div className="flex justify-center items-center gap-2 mb-4">
            <ChartBarIcon className="h-6 w-6 text-foreground" />
            <span className="text-lg font-bold text-foreground tracking-tighter">Villa Code Reviewer</span>
         </div>
         <p className="text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">Premium Code Intelligence</p>
      </div>
    </div>
  );
}
