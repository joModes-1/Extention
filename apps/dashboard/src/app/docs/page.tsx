'use client';

import Link from 'next/link';
import { 
  BookOpenIcon, 
  CommandLineIcon, 
  DocumentTextIcon, 
  QuestionMarkCircleIcon, 
  ArrowRightIcon,
  SparklesIcon,
  ShieldCheckIcon,
  CpuChipIcon
} from '@heroicons/react/24/outline';

export default function DocsPage() {
  const docSections = [
    {
      title: 'Getting Started',
      description: 'The definitive guide to setting up Villa Code Reviewer in your local workspace.',
      icon: BookOpenIcon,
      accent: 'purple',
      href: '/docs/getting-started',
      items: [
        'Quick installation (60s)',
        'Connecting your AI identity',
        'Your first automated review'
      ]
    },
    {
      title: 'VS Code Extension',
      description: 'Master the extension features, from intelligent bug detection to context-aware validation.',
      icon: CommandLineIcon,
      accent: 'blue',
      href: '/docs/vscode-extension',
      items: [
        'Command palette shortcuts',
        'Customizing review triggers',
        'Diagnostic levels guide'
      ]
    },
    {
      title: 'API Reference',
      description: 'Integrate Villa Code into your CI/CD pipelines or custom developer dashboards.',
      icon: DocumentTextIcon,
      accent: 'emerald',
      href: '/docs/api-reference',
      items: [
        'REST API Authentication',
        'Validating streams via SDK',
        'Webhook notifications'
      ]
    },
    {
      title: 'Security & Privacy',
      description: 'How we protect your IP and ensure zero-leakage during the analysis process.',
      icon: ShieldCheckIcon,
      accent: 'amber',
      href: '/docs/getting-started#security',
      items: [
        'Encryption at rest/transit',
        'Local model configuration',
        'Compliance benchmarks'
      ]
    }
  ];

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Breadcrumb */}
      <nav className="mb-8">
        <ol className="flex items-center space-x-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          <li><Link href="/" className="hover:text-foreground">Villa Code</Link></li>
          <li>/</li>
          <li className="text-foreground">Documentation</li>
        </ol>
      </nav>

      <div className="mb-16">
        <h1 className="text-4xl font-black tracking-tight text-foreground sm:text-6xl mb-6">
          Developer <span className="text-gradient">Hub</span>
        </h1>
        <p className="text-xl text-muted-foreground max-w-2xl leading-relaxed">
          Comprehensive guides and references to help you build safer, cleaner, and faster applications with Villa Code Reviewer.
        </p>
      </div>

      {/* Main Grid */}
      <div className="grid gap-8 md:grid-cols-2 mb-20">
        {docSections.map((section, index) => (
          <Link
            key={index}
            href={section.href}
            className="group relative p-8 rounded-[32px] border border-border bg-background hover:border-foreground/10 hover:shadow-2xl hover:-translate-y-1 transition-all duration-300 overflow-hidden"
          >
            <div className={`absolute top-0 right-0 -mt-8 -mr-8 h-32 w-32 bg-${section.accent}-500/5 rounded-full blur-2xl group-hover:bg-${section.accent}-500/10 transition-colors`} />
            
            <div className="relative">
              <div className={`mb-6 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary group-hover:scale-110 transition-transform`}>
                <section.icon className="h-6 w-6 text-foreground" />
              </div>
              
              <h2 className="text-xl font-bold text-foreground mb-4 group-hover:text-blue-500 transition-colors">
                {section.title}
              </h2>
              <p className="text-sm text-muted-foreground mb-6 leading-relaxed">
                {section.description}
              </p>
              
              <ul className="space-y-3 text-xs font-medium text-muted-foreground/80 mb-6">
                {section.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="flex items-center gap-3">
                    <div className="h-1.5 w-1.5 rounded-full bg-border group-hover:bg-blue-500 transition-colors" />
                    {item}
                  </li>
                ))}
              </ul>

              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-blue-500">
                Explore Section
                <ArrowRightIcon className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
              </div>
            </div>
          </Link>
        ))}
      </div>

      {/* Quick Action Tiles */}
      <div className="grid gap-6 md:grid-cols-3 mb-20">
         {[
            { label: 'Register Account', sub: 'Start for free', icon: CpuChipIcon, href: '/register' },
            { label: 'API Keys', sub: 'Manage tokens', icon: SparklesIcon, href: '/settings/api-keys' },
            { label: 'System Health', sub: 'Status: 100%', icon: ShieldCheckIcon, href: '/health' }
         ].map((tile, idx) => (
            <Link key={idx} href={tile.href} className="flex items-center gap-4 p-5 rounded-2xl border border-border bg-secondary/20 hover:bg-secondary/40 transition-colors">
               <div className="h-10 w-10 rounded-xl bg-background border border-border flex items-center justify-center">
                  <tile.icon className="h-5 w-5 text-muted-foreground" />
               </div>
               <div>
                  <div className="text-[13px] font-bold text-foreground leading-tight">{tile.label}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">{tile.sub}</div>
               </div>
            </Link>
         ))}
      </div>

      {/* Support Banner */}
      <div className="p-12 rounded-[40px] bg-foreground text-background relative overflow-hidden text-center">
         <div className="absolute top-0 left-0 w-full h-full bg-[radial-gradient(circle_at_50%_0%,rgba(255,255,255,0.1),transparent)]" />
         <h3 className="relative text-2xl font-black mb-4">Can't find what you're looking for?</h3>
         <p className="relative text-background/60 text-sm max-w-xl mx-auto mb-8 font-medium">
            Our engineering team is active on Discord and Slack. Join the community to get real-time help.
         </p>
         <button className="relative px-8 py-3 rounded-xl bg-background text-foreground text-[13px] font-bold hover:bg-background/90 transition-all shadow-xl">
            Join Developer Discord
         </button>
      </div>
    </div>
  );
}
