'use client';

import React, { Suspense, useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { GoogleAuthButton, GoogleAuthNotice } from './GoogleAuthButton';

function getSafeRedirectTarget(rawNext: string | null): string {
  if (!rawNext) return '/';
  if (!rawNext.startsWith('/') || rawNext.startsWith('//') || rawNext.startsWith('/login')) {
    return '/';
  }
  return rawNext;
}

const AuthLoadingScreen: React.FC<{ label?: string }> = ({
  label = 'Restoring session...'
}) => (
  <div className="min-h-screen flex flex-col items-center justify-center px-4 bg-[#0b0c0e] text-[#f3f4f6]">
    <div className="flex flex-col items-center gap-4 text-center">
      <progress aria-label={label} className="loading-spinner" />
      <p className="text-xs font-mono text-zinc-400">{label}</p>
    </div>
  </div>
);

const SignInScreen: React.FC = () => (
  <div className="min-h-screen flex flex-col items-center justify-center px-4 bg-[#0b0c0e] text-[#f3f4f6]">
    <div className="w-full max-w-md space-y-4">
      <div className="bg-[#121316] border border-[#23252c] rounded-2xl p-6 sm:p-8 space-y-6 shadow-2xl text-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#1a1b20] border border-[#23252c] flex items-center justify-center">
            <img src="/globe.svg" alt="Atlas Protocol" className="w-6 h-6 object-contain" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-[10px] font-mono uppercase tracking-wider text-blue-300">
            <ShieldCheck aria-hidden="true" className="w-3 h-3" />
            <span>Authentication Required</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Sign in to Atlas
          </h1>
          <p className="text-xs text-zinc-400 leading-relaxed max-w-sm">
            Continue with your Google account to access the trading terminal, saved strategies, order history, and escrow controls.
          </p>
        </div>

        <div className="flex justify-center pt-1">
          <GoogleAuthButton variant="mobile" />
        </div>
      </div>

      <GoogleAuthNotice />
    </div>
  </div>
);

const LoginSuccessRedirect: React.FC = () => {
  const searchParams = useSearchParams();
  const router = useRouter();
  const nextTarget = getSafeRedirectTarget(searchParams.get('next'));

  useEffect(() => {
    router.replace(nextTarget);
  }, [nextTarget, router]);

  return <AuthLoadingScreen label="Redirecting to workspace..." />;
};

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isInitializing } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const isPublicRoute = pathname === '/';

  useEffect(() => {
    if (isInitializing || isPublicRoute) return;

    if (!user && pathname !== '/login') {
      const currentSearch = typeof window !== 'undefined' ? window.location.search : '';
      const requestedPath = `${pathname}${currentSearch}`;
      router.replace(`/login?next=${encodeURIComponent(requestedPath)}`);
    }
  }, [isInitializing, isPublicRoute, user, pathname, router]);

  if (isPublicRoute) {
    return <>{children}</>;
  }

  if (isInitializing) {
    return <AuthLoadingScreen label="Restoring session..." />;
  }

  if (!user) {
    return <SignInScreen />;
  }

  if (pathname === '/login') {
    return (
      <Suspense fallback={<AuthLoadingScreen label="Redirecting to workspace..." />}>
        <LoginSuccessRedirect />
      </Suspense>
    );
  }

  return <>{children}</>;
};
