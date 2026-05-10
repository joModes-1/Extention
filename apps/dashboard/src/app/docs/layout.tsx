'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { 
  BookOpenIcon, 
  CommandLineIcon, 
  DocumentTextIcon, 
  QuestionMarkCircleIcon,
  MagnifyingGlassIcon,
  ChartBarIcon,
  HomeIcon,
  ChevronRightIcon
} from '@heroicons/react/24/outline';
import clsx from 'clsx';

export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  const navigation = [
    {
      group: 'Overview',
      items: [
        { name: 'Documentation Home', href: '/docs', icon: HomeIcon, current: pathname === '/docs' },
        { name: 'Getting Started', href: '/docs/getting-started', icon: BookOpenIcon, current: pathname === '/docs/getting-started' },
      ]
    },
    {
      group: 'Product Guides',
      items: [
        { name: 'VS Code Extension', href: '/docs/vscode-extension', icon: CommandLineIcon, current: pathname === '/docs/vscode-extension' },
        { name: 'Auto-Fix Engine', href: '/docs/vscode-extension#auto-fix', icon: ChartBarIcon, current: false },
        { name: 'Rules & Logic', href: '/docs/vscode-extension#rules', icon: DocumentTextIcon, current: false },
      ]
    },
    {
      group: 'Reference',
      items: [
        { name: 'API Documentation', href: '/docs/api-reference', icon: DocumentTextIcon, current: pathname === '/docs/api-reference' },
        { name: 'Error Codes', href: '/docs/api-reference#errors', icon: QuestionMarkCircleIcon, current: false },
        { name: 'Troubleshooting', href: '/docs/getting-started#troubleshooting', icon: QuestionMarkCircleIcon, current: false },
      ]
    }
  ];

  return (
    <div className="min-h-screen bg-background selection:bg-blue-500/30">
      {/* Search Header (Internal Docs) */}
      <div className="sticky top-[64px] z-40 glass border-b border-border py-4">
         <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex items-center justify-between">
            <div className="flex items-center gap-3">
               <Link href="/" className="flex items-center gap-2 group">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-foreground group-hover:scale-105 transition-transform">
                     <ChartBarIcon className="h-4 w-4 text-background" />
                  </div>
                  <span className="text-sm font-black tracking-tighter text-foreground uppercase italic">Villa Code</span>
               </Link>
               <div className="h-4 w-[1px] bg-border mx-2" />
               <span className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Documentation</span>
            </div>
            
            <div className="hidden md:flex items-center gap-4">
               <div className="relative">
                  <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input 
                     type="text" 
                     placeholder="Search docs..." 
                     className="pl-9 pr-4 py-1.5 rounded-lg border border-border bg-secondary/50 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 transition-all w-64"
                  />
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground border border-border rounded px-1 py-0.5 bg-background">⌘K</div>
               </div>
               <Link href="/dashboard" className="text-xs font-bold text-foreground hover:text-blue-500 transition-colors">Go to Dashboard →</Link>
            </div>
         </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex">
          {/* Sidebar */}
          <aside className="hidden lg:block w-72 shrink-0 border-r border-border h-[calc(100vh-65px)] sticky top-[65px] overflow-y-auto py-10 pr-6 custom-scrollbar">
            {navigation.map((group, groupIdx) => (
               <div key={groupIdx} className="mb-10">
                  <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground/60 mb-6 px-4">
                     {group.group}
                  </h4>
                  <ul className="space-y-1.5">
                     {group.items.map((item, itemIdx) => (
                        <li key={itemIdx}>
                           <Link
                              href={item.href}
                              className={clsx(
                                 "flex items-center gap-3 px-4 py-2 text-[13px] font-bold rounded-xl transition-all",
                                 item.current 
                                    ? "bg-foreground text-background shadow-lg shadow-foreground/10" 
                                    : "text-muted-foreground hover:text-foreground hover:bg-secondary"
                              )}
                           >
                              <item.icon className="h-4 w-4 shrink-0" />
                              {item.name}
                              {item.current && <ChevronRightIcon className="h-3 w-3 ml-auto" />}
                           </Link>
                        </li>
                     ))}
                  </ul>
               </div>
            ))}
            
            <div className="mt-20 p-6 rounded-3xl bg-blue-500/5 border border-blue-500/10">
               <h5 className="text-xs font-bold text-blue-500 mb-2">Need Help?</h5>
               <p className="text-[11px] text-muted-foreground leading-relaxed mb-4">Our engineering team is available for architectural reviews.</p>
               <button className="w-full py-2 rounded-xl bg-blue-500 text-white text-[11px] font-bold shadow-lg shadow-blue-500/20">Contact Support</button>
            </div>
          </aside>

          {/* Main Content */}
          <main className="flex-1 min-w-0 py-10 lg:pl-12">
            <div className="max-w-4xl">
               {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
