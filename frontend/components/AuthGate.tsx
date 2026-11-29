'use client';

import React, { Suspense, useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { AtlasBrandIcon } from './AtlasBrandIcon';
import { useAuth } from '../context/AuthContext';
import { GoogleAuthButton, GoogleAuthNotice } from './GoogleAuthButton';

function getSafeRedirectTarget(rawNext: string | null): string {
  if (!rawNext) return '/terminal';
  if (!rawNext.startsWith('/') || rawNext.startsWith('//') || rawNext.startsWith('/login')) {
    return '/terminal';
  }
  return rawNext;
}

const AuthLoadingScreen: React.FC<{ label?: string }> = ({
  label = 'Restoring session...'
}) => (
  <div className="min-h-screen flex flex-col items-center justify-center px-4 bg-[#B5C4A8] p-3 sm:p-5 text-[#141614]">
    <div
      className="w-full min-h-[calc(100vh-24px)] sm:min-h-[calc(100vh-40px)] rounded-[24px] flex flex-col items-center justify-center gap-4 text-center border border-white/75 shadow-sm"
      style={{
        background: 'linear-gradient(180deg, #FDFDFC 0%, #F5F6F4 48%, #E7EAE6 100%)'
      }}
    >
      <progress aria-label={label} className="loading-spinner" />
      <p className="text-xs font-mono text-stone-500">{label}</p>
    </div>
  </div>
);

const SignInScreen: React.FC = () => (
  <div className="min-h-screen flex flex-col items-center justify-center px-4 bg-[#B5C4A8] p-3 sm:p-5 text-[#141614]">
    <div
      className="w-full min-h-[calc(100vh-24px)] sm:min-h-[calc(100vh-40px)] rounded-[24px] flex flex-col items-center justify-center px-4 border border-white/75 shadow-[0_24px_80px_rgba(26,36,22,0.12)]"
      style={{
        background: 'linear-gradient(180deg, #FDFDFC 0%, #F5F6F4 48%, #E7EAE6 100%)'
      }}
    >
      <div className="w-full max-w-md space-y-4">
        <div className="bg-white/85 backdrop-blur-xl border border-white rounded-[24px] p-6 sm:p-8 space-y-6 shadow-[0_18px_50px_rgba(20,28,20,0.08)] text-center">
          <div className="flex flex-col items-center gap-3">
            <AtlasBrandIcon sizeClass="w-11 h-11" />
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFF5EE] border border-[#6EA274]/40 text-[10px] font-mono uppercase tracking-wider text-[#3B6B40]">
              <ShieldCheck aria-hidden="true" className="w-3 h-3" />
              <span>Firebase App Authentication</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-stone-900">
              Sign in to Atlas
            </h1>
            <p className="text-xs sm:text-sm text-stone-500 leading-relaxed max-w-sm">
              Continue with your Google account via Firebase to access live Markets, the Portfolio Terminal, and your analytics workspace.
            </p>
          </div>

          <div className="flex justify-center pt-1">
            <GoogleAuthButton variant="mobile" />
          </div>
        </div>

        <GoogleAuthNotice />
      </div>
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
