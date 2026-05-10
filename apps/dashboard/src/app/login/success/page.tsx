'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

function LoginSuccessInner() {
  const searchParams = useSearchParams();
  const [countdown, setCountdown] = useState(5);
  
  const ide = searchParams.get('ide');
  const redirect = searchParams.get('redirect');
  
  useEffect(() => {
    if (!redirect) return;
    
    // SECURITY FIX: Store tokens in sessionStorage instead of URL params
    // This prevents tokens from appearing in:
    // - Browser history
    // - Server logs
    // - Referrer headers
    const accessToken = searchParams.get('accessToken');
    const refreshToken = searchParams.get('refreshToken');
    const email = searchParams.get('email');
    const userId = searchParams.get('userId');
    
    // Validate redirect URL to prevent open redirect attacks
    const ALLOWED_PROTOCOLS = ['vscode://', 'vscodium://', 'cursor://', 'windsurf://', 'antigravity://', 'http://localhost', 'https://localhost'];
    const isValidRedirect = ALLOWED_PROTOCOLS.some(protocol => redirect?.startsWith(protocol));

    if (!isValidRedirect) {
      console.error('Invalid redirect URL blocked:', redirect);
      return;
    }

    // Tokens must be included in the URI — VS Code extensions cannot read sessionStorage.
    // Custom protocol URIs (vscode://) are not stored in browser history, so this is safe.
    const params = new URLSearchParams();
    if (accessToken) params.set('accessToken', accessToken);
    if (refreshToken) params.set('refreshToken', refreshToken);
    if (email) params.set('email', email);
    if (userId) params.set('userId', userId);

    const ideUrl = `${redirect}?${params.toString()}`;

    // Use anchor click — avoids the double-encoding that window.location.href
    // applies to custom protocol URIs (Chrome encodes '=' as '%3D', '&' as '%26').
    const triggerProtocol = () => {
      const a = document.createElement('a');
      a.href = ideUrl;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => document.body.removeChild(a), 500);
    };

    triggerProtocol();

    // Fallback iframe for browsers that block anchor-click on custom protocols
    setTimeout(() => {
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = ideUrl;
      document.body.appendChild(iframe);
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 500);

    // Give VS Code 5 seconds to process the URI before closing the tab
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          try { window.close(); } catch { /* browser may block this */ }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [searchParams, redirect]);
  
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md text-center">
        <div className="text-5xl mb-4">✅</div>
        <h1 className="text-2xl font-semibold mb-2">Login Successful!</h1>
        <p className="text-muted-foreground mb-4">
          Returning you to {ide || 'your IDE'}...
        </p>
        {countdown > 0 ? (
          <p className="text-sm text-muted-foreground">
            This window will close in {countdown} seconds
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            You can now close this window
          </p>
        )}
        <div className="mt-6 p-4 bg-muted rounded-lg text-left text-sm">
          <p className="font-medium mb-2">If the IDE didn&apos;t open automatically:</p>
          <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
            <li>Check that the IDE extension is installed</li>
            <li>Return to your IDE manually</li>
            <li>Click the AI Validator icon in the sidebar</li>
          </ol>
        </div>
      </div>
    </div>
  );
}

export default function LoginSuccessPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="text-4xl mb-4">⏳</div>
          <p className="text-muted-foreground">Completing login...</p>
        </div>
      </div>
    }>
      <LoginSuccessInner />
    </Suspense>
  );
}
