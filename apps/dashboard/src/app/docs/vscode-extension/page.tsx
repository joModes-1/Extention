'use client';

import Link from 'next/link';
import { CheckIcon, ArrowRightIcon, CommandLineIcon, BoltIcon, CpuChipIcon } from '@heroicons/react/24/outline';

export default function VSCodeExtensionPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-12">
      <div className="prose prose-slate max-w-none">
        <h1 className="text-3xl font-bold text-foreground mb-8">VS Code Extension Guide</h1>
        
        <div className="mb-12">
          <h2 className="text-2xl font-semibold text-foreground mb-6">📦 Installation</h2>
          
          <div className="grid gap-6 lg:grid-cols-2 mb-8">
            <div className="space-y-4">
              <h3 className="text-lg font-semibold text-foreground">From VS Code Marketplace</h3>
              <ol className="space-y-2 text-sm text-muted-foreground">
                <li>1. Open VS Code</li>
                <li>2. Press <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+X</kbd></li>
                <li>3. Search for "AI Validator"</li>
                <li>4. Click <strong>Install</strong> on extension</li>
                <li>5. Click <strong>Enable</strong> when prompted</li>
              </ol>
            </div>

            <div className="space-y-4">
              <h3 className="text-lg font-semibold text-foreground">Direct Download</h3>
              <ol className="space-y-2 text-sm text-muted-foreground">
                <li>1. Download from <Link href="/extensions" className="text-blue-500 hover:underline">extension page</Link></li>
                <li>2. Extract ZIP file</li>
                <li>3. In VS Code: <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+P</kbd> → "Extensions: Install from VSIX"</li>
                <li>4. Select the downloaded <code className="px-2 py-1 bg-secondary rounded text-xs">.vsix</code> file</li>
              </ol>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-secondary/30 p-6">
            <h4 className="font-medium text-foreground mb-3 flex items-center gap-2">
              <CheckIcon className="h-4 w-4 text-green-500" />
              Verification
            </h4>
            <p className="text-sm text-muted-foreground mb-3">
              After installation, verify it's working by opening Command Palette (<kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+P</kbd>) and typing "AI Validator". You should see the extension commands appear.
            </p>
          </div>
        </div>

        <div className="mb-12">
          <h2 className="text-2xl font-semibold text-foreground mb-6">⚡ Essential Commands</h2>
          
          <div className="space-y-6">
            <div className="rounded-xl border border-border bg-secondary/30 p-6">
              <h3 className="font-medium text-foreground mb-4 flex items-center gap-2">
                <CommandLineIcon className="h-5 w-5 text-blue-500" />
                Core Commands
              </h3>
              
              <div className="space-y-4">
                <div className="border-l-2 border-blue-200 pl-4">
                  <h4 className="font-medium text-foreground mb-2">Validate Selected Code</h4>
                  <div className="space-y-2 text-sm">
                    <div><strong>Command:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">AI Validator: Validate Selected Code</kbd></div>
                    <div><strong>Shortcut:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+V</kbd></div>
                    <div><strong>When to use:</strong> Select code in editor, then run command</div>
                  </div>
                </div>

                <div className="border-l-2 border-green-200 pl-4">
                  <h4 className="font-medium text-foreground mb-2">Validate Current File</h4>
                  <div className="space-y-2 text-sm">
                    <div><strong>Command:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">AI Validator: Validate Current File</kbd></div>
                    <div><strong>Shortcut:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+F</kbd></div>
                    <div><strong>When to use:</strong> Open file, then run command</div>
                  </div>
                </div>

                <div className="border-l-2 border-amber-200 pl-4">
                  <h4 className="font-medium text-foreground mb-2">Validate Workspace</h4>
                  <div className="space-y-2 text-sm">
                    <div><strong>Command:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">AI Validator: Validate Workspace</kbd></div>
                    <div><strong>Shortcut:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+W</kbd></div>
                    <div><strong>When to use:</strong> Analyze entire project</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-6">
              <h3 className="font-medium text-foreground mb-4 flex items-center gap-2">
                <BoltIcon className="h-5 w-5 text-green-500" />
                Quick Actions
              </h3>
              
              <div className="space-y-4">
                <div className="border-l-2 border-purple-200 pl-4">
                  <h4 className="font-medium text-foreground mb-2">Auto-Fix Issues</h4>
                  <div className="space-y-2 text-sm">
                    <div><strong>Command:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">AI Validator: Auto-Fix Issues</kbd></div>
                    <div><strong>Shortcut:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+A</kbd></div>
                    <div><strong>What it does:</strong> Automatically applies suggested fixes</div>
                  </div>
                </div>

                <div className="border-l-2 border-red-200 pl-4">
                  <h4 className="font-medium text-foreground mb-2">Show Validation History</h4>
                  <div className="space-y-2 text-sm">
                    <div><strong>Command:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">AI Validator: Show History</kbd></div>
                    <div><strong>Shortcut:</strong> <kbd className="px-2 py-1 bg-secondary rounded text-xs">Ctrl+Shift+H</kbd></div>
                    <div><strong>What it shows:</strong> Recent validation results</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-secondary/30 p-8">
          <h2 className="text-xl font-semibold text-foreground mb-6">🎯 Ready to Master AI Validator?</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <Link
              href="/docs/api-reference"
              className="flex items-center justify-between rounded-lg border border-border bg-background p-4 hover:border-foreground/20 transition-colors"
            >
              <div>
                <div className="font-medium text-foreground">API Documentation</div>
                <div className="text-sm text-muted-foreground">REST API endpoints</div>
              </div>
              <ArrowRightIcon className="h-5 w-5 text-muted-foreground" />
            </Link>
            
            <Link
              href="/dashboard"
              className="flex items-center justify-between rounded-lg border border-border bg-background p-4 hover:border-foreground/20 transition-colors"
            >
              <div>
                <div className="font-medium text-foreground">Open Dashboard</div>
                <div className="text-sm text-muted-foreground">View analytics and settings</div>
              </div>
              <ArrowRightIcon className="h-5 w-5 text-muted-foreground" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
