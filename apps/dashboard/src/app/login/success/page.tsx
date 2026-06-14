'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, Monitor, ArrowRight, Shield } from 'lucide-react';

const ALLOWED_PROTOCOLS = ['vscode://', 'cursor://', 'windsurf://', 'antigravity://', 'vscode-insiders://'];

function LoginSuccessInner() {
  const search = useSearchParams();
  const [status, setStatus] = useState<'verifying' | 'redirecting' | 'complete'>('verifying');
  const [targetIde, setTargetIde] = useState<string>('VS Code');

  // Snapshot the params on first render via useSearchParams (reliable in App Router,
  // no SSR/window timing issues). getIdeUrl reads this snapshot so it still works
  // after we strip the tokens from the visible URL (S-10).
  const snap = useRef<{
    accessToken: string; refreshToken: string; email: string; userId: string;
    redirect: string; ide: string;
  }>({
    accessToken: search.get('accessToken') || '',
    refreshToken: search.get('refreshToken') || '',
    email: search.get('email') || '',
    userId: search.get('userId') || '',
    redirect: search.get('redirect') || '',
    ide: search.get('ide') || search.get('protocol') || 'vscode',
  });

  const getIdeUrl = () => {
    const { accessToken, refreshToken, email, userId, redirect, ide } = snap.current;
    const qs =
      `accessToken=${encodeURIComponent(accessToken)}` +
      `&refreshToken=${encodeURIComponent(refreshToken)}` +
      `&email=${encodeURIComponent(email)}` +
      `&userId=${encodeURIComponent(userId)}`;
    if (redirect) {
      return `${redirect}?${qs}`;
    }
    const baseProtocol = ALLOWED_PROTOCOLS.find(p => p.startsWith(ide)) || 'vscode://';
    return `${baseProtocol}ai-validator.villa-code/login?${qs}`;
  };

  useEffect(() => {
    const ide = snap.current.ide;
    if (ide.includes('cursor')) setTargetIde('Cursor');
    else if (ide.includes('windsurf')) setTargetIde('Windsurf');
    else if (ide.includes('antigravity')) setTargetIde('Antigravity');
    else setTargetIde('VS Code');

    // S-10: strip tokens from the visible URL once captured into the ref above.
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const timer = setTimeout(() => {
      setStatus('redirecting');
      const ideUrl = getIdeUrl();

      try {
        window.location.assign(ideUrl);
      } catch (e) {
        console.error('Redirect failed:', e);
      }

      const a = document.createElement('a');
      a.href = ideUrl;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        if (document.body.contains(a)) document.body.removeChild(a);
      }, 1000);
    }, 1500);

    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleManualLaunch = () => {
    window.location.href = getIdeUrl();
  };

  return (
    <div className="min-h-screen bg-[#050505] flex items-center justify-center p-4 overflow-hidden relative">
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/10 blur-[120px] rounded-full animate-pulse" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/10 blur-[120px] rounded-full animate-pulse" style={{ animationDelay: '1s' }} />

      <div className="max-w-md w-full relative z-10">
        <div className="bg-[#111111]/80 backdrop-blur-2xl border border-white/10 rounded-3xl p-8 shadow-2xl text-center">
          <div className="mb-8 relative flex justify-center">
            <div className="absolute inset-0 bg-emerald-500/20 blur-2xl rounded-full scale-150 animate-pulse" />
            <div className="w-20 h-20 bg-emerald-500 rounded-full flex items-center justify-center relative shadow-[0_0_40px_rgba(16,185,129,0.4)]">
              <Check className="w-10 h-10 text-white" strokeWidth={3} />
            </div>
          </div>

          <h1 className="text-3xl font-bold text-white mb-2 tracking-tight">
            Login Successful
          </h1>
          <p className="text-zinc-400 mb-8 text-sm">
            You have successfully authenticated with Villa Code.
          </p>

          <div className="space-y-4">
            <div className="p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center gap-4">
              <div className="w-10 h-10 bg-blue-500/20 rounded-xl flex items-center justify-center">
                <Monitor className="w-5 h-5 text-blue-400" />
              </div>
              <div className="text-left">
                <p className="text-sm font-medium text-white">Returning to {targetIde}</p>
                <p className="text-xs text-zinc-500">{status === 'verifying' ? 'Preparing link...' : 'Launching app...'}</p>
              </div>
            </div>

            <button
              onClick={handleManualLaunch}
              className="w-full py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 transition-all active:scale-[0.98] flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(255,255,255,0.2)]"
            >
              Open in {targetIde}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-8 pt-8 border-t border-white/5">
            <p className="text-[10px] text-zinc-500 flex items-center justify-center gap-2 mb-4 uppercase tracking-widest">
              <Shield className="w-3 h-3" />
              Secure Link Established
            </p>
            <button
              onClick={() => window.close()}
              className="text-sm text-zinc-400 hover:text-white transition-colors"
            >
              Close Tab
            </button>
          </div>
        </div>

        <div className="mt-6 text-center animate-in fade-in slide-in-from-bottom-4 duration-1000 delay-500">
          <p className="text-xs text-zinc-600 max-w-[280px] mx-auto leading-relaxed">
            If your IDE did not open, click the button above or check your browser&apos;s address bar for permission.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginSuccessPage() {
  return (
    <Suspense fallback={null}>
      <LoginSuccessInner />
    </Suspense>
  );
}
