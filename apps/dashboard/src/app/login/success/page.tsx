'use client';
export const dynamic = 'force-dynamic';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

function LoginSuccessInner() {
  const searchParams = useSearchParams();
  const ide = searchParams.get('ide');
  const redirect = searchParams.get('redirect');
  
  useEffect(() => {
    if (!redirect) return;
    
    const accessToken = searchParams.get('accessToken');
    const refreshToken = searchParams.get('refreshToken');
    const email = searchParams.get('email');
    const userId = searchParams.get('userId');
    
    // Validate redirect URL
    const ALLOWED_PROTOCOLS = ['vscode://', 'vscodium://', 'cursor://', 'windsurf://', 'antigravity://', 'http://localhost', 'https://localhost'];
    const isValidRedirect = ALLOWED_PROTOCOLS.some(protocol => redirect?.startsWith(protocol));

    if (!isValidRedirect) {
      console.error('Invalid redirect URL blocked:', redirect);
      return;
    }

    const params = new URLSearchParams();
    if (accessToken) params.set('accessToken', accessToken);
    if (refreshToken) params.set('refreshToken', refreshToken);
    if (email) params.set('email', email);
    if (userId) params.set('userId', userId);

    const ideUrl = `${redirect}?${params.toString()}`;

    const triggerProtocol = () => {
      const a = document.createElement('a');
      a.href = ideUrl;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => document.body.removeChild(a), 500);
    };

    triggerProtocol();

    setTimeout(() => {
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = ideUrl;
      document.body.appendChild(iframe);
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 500);

  }, [searchParams, redirect]);
  
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0a0a0a] overflow-hidden relative">
      {/* Background Gradients */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-500/10 blur-[120px] rounded-full animate-pulse" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-500/10 blur-[120px] rounded-full animate-pulse" style={{ animationDelay: '1s' }} />

      <div className="w-full max-w-lg relative z-10 px-6">
        <div className="bg-[#111] border border-white/10 rounded-3xl p-8 shadow-2xl backdrop-blur-xl transition-all duration-700 hover:border-white/20">
          <div className="flex flex-col items-center text-center">
            
            {/* Animated Success Icon */}
            <div className="relative mb-8 group">
              <div className="absolute inset-0 bg-green-500/20 blur-2xl rounded-full scale-110 animate-pulse" />
              <div className="relative w-20 h-20 bg-green-500 rounded-full flex items-center justify-center shadow-[0_0_40px_rgba(34,197,94,0.3)] transform transition-transform duration-500 group-hover:scale-110">
                <svg className="w-10 h-10 text-black animate-[check_0.6s_ease-in-out_forwards]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              </div>
            </div>

            <h1 className="text-3xl font-bold text-white mb-3 tracking-tight opacity-0 animate-[fadeInUp_0.5s_ease-out_0.2s_forwards]">
              Authenticated Successfully
            </h1>
            
            <p className="text-gray-400 text-lg mb-8 opacity-0 animate-[fadeInUp_0.5s_ease-out_0.3s_forwards]">
              Returning you to <span className="text-blue-400 font-medium">{ide || 'your IDE'}</span>
            </p>

            <div className="w-full h-px bg-gradient-to-r from-transparent via-white/10 to-transparent mb-8 opacity-0 animate-[fadeIn_1s_ease-out_0.5s_forwards]" />

            <div className="w-full space-y-4 opacity-0 animate-[fadeInUp_0.5s_ease-out_0.4s_forwards]">
              <div className="bg-white/5 rounded-2xl p-4 text-left border border-white/5 transition-colors hover:bg-white/10">
                <p className="text-sm font-medium text-white mb-2 flex items-center">
                  <span className="w-1.5 h-1.5 bg-blue-400 rounded-full mr-2" />
                  What happens next?
                </p>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Your IDE should open automatically. If nothing happens, you can manually return to your workspace and the extension will be active.
                </p>
              </div>

              <button 
                onClick={() => window.close()}
                className="w-full py-3 px-4 rounded-xl bg-white text-black font-semibold text-sm transition-all hover:bg-gray-200 active:scale-95 flex items-center justify-center"
              >
                Close this tab
              </button>
            </div>
          </div>
        </div>

        {/* Support Link */}
        <p className="text-center mt-8 text-sm text-gray-600 opacity-0 animate-[fadeIn_1s_ease-out_1s_forwards]">
          Need help? <a href="/docs" className="text-gray-400 hover:text-white transition-colors">View Documentation</a>
        </p>
      </div>

      <style jsx>{`
        @keyframes check {
          0% { stroke-dasharray: 0 100; opacity: 0; transform: scale(0.5); }
          50% { opacity: 1; transform: scale(1.1); }
          100% { stroke-dasharray: 100 100; opacity: 1; transform: scale(1); }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
      `}</style>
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
