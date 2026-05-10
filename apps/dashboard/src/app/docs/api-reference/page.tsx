'use client';

import Link from 'next/link';
import { CheckIcon, ArrowRightIcon, DocumentTextIcon, KeyIcon, CpuChipIcon } from '@heroicons/react/24/outline';

export default function APIReferencePage() {
  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-12">
      <div className="prose prose-slate max-w-none">
        <h1 className="text-3xl font-bold text-foreground mb-8">API Reference</h1>
        
        <div className="mb-12">
          <h2 className="text-2xl font-semibold text-foreground mb-6">🚀 Quick Start</h2>
          
          <div className="rounded-xl border border-border bg-secondary/30 p-6 mb-6">
            <h3 className="font-medium text-foreground mb-4">Base URL</h3>
            <div className="rounded-lg bg-background border border-border p-4">
              <code className="text-sm">https://api.ai-validator.com/v1</code>
            </div>
            <p className="text-sm text-muted-foreground mt-3">
              All API requests should be made to this base URL. Secure HTTPS is required.
            </p>
          </div>

          <div className="rounded-xl border border-border bg-secondary/30 p-6">
            <h3 className="font-medium text-foreground mb-4">Authentication</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Include your API key in Authorization header for all requests:
            </p>
            <div className="rounded-lg bg-background border border-border p-4">
              <code className="text-sm">Authorization: Bearer YOUR_API_KEY</code>
            </div>
            <div className="text-sm text-muted-foreground">
              <p className="mb-2">Get your API key from: <Link href="/settings/api-keys" className="text-blue-500 hover:underline">Settings → API Keys</Link></p>
              <p>API keys are encrypted and stored securely.</p>
            </div>
          </div>
        </div>

        <div className="mb-12">
          <h2 className="text-2xl font-semibold text-foreground mb-6">📡 Core Endpoints</h2>
          
          <div className="space-y-8">
            <div className="rounded-xl border border-border bg-secondary/30 p-6">
              <div className="flex items-center gap-3 mb-4">
                <DocumentTextIcon className="h-6 w-6 text-blue-500" />
                <h3 className="text-lg font-semibold text-foreground">POST /validate</h3>
              </div>
              
              <p className="text-sm text-muted-foreground mb-4">
                Validate code content and receive analysis results.
              </p>
              
              <div className="space-y-4">
                <div>
                  <h4 className="font-medium text-foreground mb-2">Request Body</h4>
                  <div className="rounded-lg bg-background border border-border p-4 overflow-x-auto">
                    <pre className="text-sm">
                      <code>{`{
  "content": "string",
  "fileName": "string",
  "language": "string",
  "autoFix": false,
  "provider": "claude"
}`}</code>
                    </pre>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-secondary/30 p-6">
              <div className="flex items-center gap-3 mb-4">
                <CpuChipIcon className="h-6 w-6 text-green-500" />
                <h3 className="text-lg font-semibold text-foreground">POST /validate/sync</h3>
              </div>
              
              <p className="text-sm text-muted-foreground mb-4">
                Synchronous validation that waits for completion and returns full results.
              </p>
              
              <div className="space-y-4">
                <div>
                  <h4 className="font-medium text-foreground mb-2">Use Cases</h4>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    <li>• Real-time validation in applications</li>
                    <li>• CI/CD pipeline integration</li>
                    <li>• Automated testing workflows</li>
                    <li>• When immediate results are required</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="mb-12">
          <h2 className="text-2xl font-semibold text-foreground mb-6">⚙️ Parameters</h2>
          
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-4">
              <h3 className="text-lg font-semibold text-foreground">Required</h3>
              <div className="space-y-3">
                <div className="rounded-lg bg-background border border-border p-4">
                  <div className="font-medium text-foreground mb-1">content</div>
                  <div className="text-sm text-muted-foreground">string - The code content to validate</div>
                </div>
                
                <div className="rounded-lg bg-background border border-border p-4">
                  <div className="font-medium text-foreground mb-1">fileName</div>
                  <div className="text-sm text-muted-foreground">string - Name of file being validated</div>
                </div>
                
                <div className="rounded-lg bg-background border border-border p-4">
                  <div className="font-medium text-foreground mb-1">language</div>
                  <div className="text-sm text-muted-foreground">string - Programming language (javascript, typescript, python, etc.)</div>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-lg font-semibold text-foreground">Optional</h3>
              <div className="space-y-3">
                <div className="rounded-lg bg-background border border-border p-4">
                  <div className="font-medium text-foreground mb-1">autoFix</div>
                  <div className="text-sm text-muted-foreground">boolean - Apply auto-fixes automatically (default: false)</div>
                </div>
                
                <div className="rounded-lg bg-background border border-border p-4">
                  <div className="font-medium text-foreground mb-1">provider</div>
                  <div className="text-sm text-muted-foreground">string - AI provider: 'claude', 'gpt', 'auto' (default: 'auto')</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-secondary/30 p-8">
          <h2 className="text-xl font-semibold text-foreground mb-6">🎯 Ready to Build?</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <Link
              href="/docs/getting-started"
              className="flex items-center justify-between rounded-lg border border-border bg-background p-4 hover:border-foreground/20 transition-colors"
            >
              <div>
                <div className="font-medium text-foreground">Getting Started Guide</div>
                <div className="text-sm text-muted-foreground">Step-by-step setup</div>
              </div>
              <ArrowRightIcon className="h-5 w-5 text-muted-foreground" />
            </Link>
            
            <Link
              href="/settings/api-keys"
              className="flex items-center justify-between rounded-lg border border-border bg-background p-4 hover:border-foreground/20 transition-colors"
            >
              <div>
                <div className="font-medium text-foreground">Get API Keys</div>
                <div className="text-sm text-muted-foreground">Manage your credentials</div>
              </div>
              <ArrowRightIcon className="h-5 w-5 text-muted-foreground" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
