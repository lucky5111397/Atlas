'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, LogOut, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { AtlasBrandIcon } from './AtlasBrandIcon';
import { useAuth } from '../context/AuthContext';

const GoogleMark: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 shrink-0">
    <path
      fill="#EA4335"
      d="M12 5.04c1.62 0 3.07.56 4.21 1.65l3.15-3.15C17.45 1.77 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.04 12 5.04z"
    />
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.73 2.9c2.18-2.01 3.69-4.97 3.69-8.72z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
    />
    <path
      fill="#34A853"
      d="M12 23c3.24 0 5.95-1.08 7.93-2.91l-3.73-2.9c-1.08.72-2.45 1.16-4.2 1.16-2.86 0-5.29-2.27-6.16-5.26H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
  </svg>
);

export const Navbar: React.FC = () => {
  const pathname = usePathname();
  const router = useRouter();
  const {
    user,
    profile,
    isConfigured,
    isInitializing,
    isSigningIn,
    isSyncingProfile,
    authError,
    syncError,
    signInWithGoogle,
    signOut,
    retryProfileSync,
    clearErrors
  } = useAuth();

  const [isFirebaseModalOpen, setIsFirebaseModalOpen] = useState(false);
  const [redirectOnSignIn, setRedirectOnSignIn] = useState(false);
  const [pendingRoute, setPendingRoute] = useState<string | null>(null);
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);
  const prevUserUidRef = useRef<string | null>(null);

  useEffect(() => {
    const prevUid = prevUserUidRef.current;
    const currentUid = user?.uid ?? null;
    prevUserUidRef.current = currentUid;

    if (redirectOnSignIn && currentUid && prevUid !== currentUid) {
      setRedirectOnSignIn(false);
      setIsFirebaseModalOpen(false);
      const target = pendingRoute || '/terminal';
      setPendingRoute(null);
      setPendingLabel(null);
      router.push(target);
    }
  }, [user, redirectOnSignIn, pendingRoute, router]);

  useEffect(() => {
    if (!isFirebaseModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFirebaseModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFirebaseModalOpen]);

  useEffect(() => {
    const handleExternalOpen = () => {
      clearErrors();
      setPendingRoute(null);
      setPendingLabel(null);
      setIsFirebaseModalOpen(true);
    };
    window.addEventListener('atlas:open-firebase-auth', handleExternalOpen);
    return () => window.removeEventListener('atlas:open-firebase-auth', handleExternalOpen);
  }, [clearErrors]);

  const handleOpenFirebasePrompt = () => {
    clearErrors();
    setPendingRoute(null);
    setPendingLabel(null);
    setIsFirebaseModalOpen(true);
  };

  const handleProtectedNavClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    label: string
  ) => {
    if (!user) {
      e.preventDefault();
      clearErrors();
      setPendingRoute(href);
      setPendingLabel(label);
      setIsFirebaseModalOpen(true);
    }
  };

  const handleFirebaseGoogleContinue = async () => {
    setRedirectOnSignIn(true);
    await signInWithGoogle();
  };

  const displayName =
    profile?.displayName || user?.displayName || user?.email || 'Atlas Member';
  const avatarUrl = profile?.photoURL || user?.photoURL || null;

  return (
    <>
      {/* Fixed Centered Floating Frosted-Glass Pill Navbar */}
      <header className="fixed top-4 sm:top-5 left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-24px)]">
        <nav
          aria-label="Primary Navigation"
          className="flex items-center gap-1.5 sm:gap-4 px-2 sm:px-2.5 py-1.5 rounded-full bg-white/75 backdrop-blur-xl border border-white/90 shadow-[0_10px_32px_rgba(20,28,20,0.08),inset_0_1px_0_rgba(255,255,255,0.95)]"
        >
          {/* Atlas SiAircall logo mark */}
          <Link
            href="/"
            aria-label="Atlas Home"
            className="inline-flex items-center justify-center rounded-lg shrink-0 transition-transform duration-200 hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6B9F6E]"
          >
            <AtlasBrandIcon sizeClass="w-8 h-8" />
          </Link>

          {/* Navigation Links: Markets · Terminal · Vault · MCP · How it Works */}
          <div className="flex items-center gap-0.5 sm:gap-1.5 text-[12px] sm:text-[13px] font-medium tracking-[-0.01em] text-stone-600">
            <Link
              href="/markets"
              onClick={(e) => handleProtectedNavClick(e, '/markets', 'Markets')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-full whitespace-nowrap transition-colors duration-150 ${
                pathname === '/markets' || pathname?.startsWith('/markets/')
                  ? 'text-stone-950 bg-black/[0.05]'
                  : 'hover:text-stone-950 hover:bg-black/[0.035]'
              }`}
            >
              Markets
            </Link>
            <Link
              href="/terminal"
              onClick={(e) => handleProtectedNavClick(e, '/terminal', 'Terminal')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-full whitespace-nowrap transition-colors duration-150 ${
                pathname === '/terminal'
                  ? 'text-stone-950 bg-black/[0.05]'
                  : 'hover:text-stone-950 hover:bg-black/[0.035]'
              }`}
            >
              Terminal
            </Link>
            <Link
              href="/vault"
              onClick={(e) => handleProtectedNavClick(e, '/vault', 'Escrow Vault')}
              className={`hidden sm:inline-flex px-2 sm:px-2.5 py-1.5 rounded-full whitespace-nowrap transition-colors duration-150 ${
                pathname === '/vault'
                  ? 'text-stone-950 bg-black/[0.05]'
                  : 'hover:text-stone-950 hover:bg-black/[0.035]'
              }`}
            >
              Vault
            </Link>
            <Link
              href="/mcp"
              onClick={(e) => handleProtectedNavClick(e, '/mcp', 'MCP Console')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-full whitespace-nowrap transition-colors duration-150 ${
                pathname === '/mcp'
                  ? 'text-stone-950 bg-black/[0.05]'
                  : 'hover:text-stone-950 hover:bg-black/[0.035]'
              }`}
            >
              MCP
            </Link>
            <Link
              href="/how-it-works"
              onClick={(e) => handleProtectedNavClick(e, '/how-it-works', 'How it Works')}
              className={`px-2 sm:px-2.5 py-1.5 rounded-full whitespace-nowrap transition-colors duration-150 ${
                pathname === '/how-it-works'
                  ? 'text-stone-950 bg-black/[0.05]'
                  : 'hover:text-stone-950 hover:bg-black/[0.035]'
              }`}
            >
              How it Works
            </Link>
          </div>

          {/* "Get started" pill button with white fill and thin green outline/glow */}
          <button
            type="button"
            onClick={handleOpenFirebasePrompt}
            className="ml-0.5 sm:ml-1 px-3.5 sm:px-4 py-1.5 rounded-full bg-white text-[#121412] text-[12px] sm:text-[13px] font-medium tracking-[-0.01em] whitespace-nowrap shrink-0 border border-[#6EA274]/80 shadow-[0_0_0_2px_rgba(110,162,116,0.12),0_0_16px_rgba(110,162,116,0.32)] hover:border-[#4D8553] hover:shadow-[0_0_0_3px_rgba(110,162,116,0.18),0_0_22px_rgba(77,133,83,0.42)] active:scale-[0.98] transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4D8553]"
          >
            Get started
          </button>
        </nav>
      </header>

      {/* Firebase Authentication Modal triggered by "Get started" */}
      <AnimatePresence>
        {isFirebaseModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setIsFirebaseModalOpen(false)}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-stone-950/25 backdrop-blur-md"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="firebase-modal-title"
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-md rounded-[24px] bg-white/90 backdrop-blur-2xl border border-white shadow-[0_24px_80px_rgba(18,24,18,0.18)] p-6 sm:p-8 text-stone-900"
            >
              <button
                type="button"
                onClick={() => setIsFirebaseModalOpen(false)}
                aria-label="Close authentication modal"
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-stone-100/80 hover:bg-stone-200/80 text-stone-600 hover:text-stone-900 flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex flex-col items-center text-center space-y-4">
                <AtlasBrandIcon sizeClass="w-11 h-11" />

                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFF5EE] border border-[#6EA274]/40 text-[11px] font-mono text-[#3B6B40] tracking-wide uppercase">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Firebase App Authentication</span>
                </div>

                <h2
                  id="firebase-modal-title"
                  className="text-2xl font-semibold tracking-[-0.03em] text-stone-900"
                >
                  {user
                    ? 'Account connected'
                    : pendingLabel
                    ? `Sign in to access ${pendingLabel}`
                    : 'Get started with Atlas'}
                </h2>

                <p className="text-xs sm:text-sm text-stone-500 leading-relaxed max-w-sm">
                  {user
                    ? 'Your Firebase session is active. You can now use all navigation options or switch Google accounts.'
                    : pendingLabel
                    ? `Sign in with Google via Firebase first to access ${pendingLabel} and all Atlas tools.`
                    : 'Sign in with Google via Firebase first to unlock Markets, Terminal, Vault, MCP, and How it Works.'}
                </p>
              </div>

              {(authError || syncError) && (
                <div
                  role="alert"
                  className="mt-5 flex items-start justify-between gap-2.5 p-3 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{authError || syncError}</span>
                  </div>
                  {syncError && (
                    <button
                      type="button"
                      onClick={() => void retryProfileSync()}
                      disabled={isSyncingProfile}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-100 hover:bg-amber-200 font-medium shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncingProfile ? 'animate-spin' : ''}`} />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              {!isConfigured && (
                <div className="mt-5 p-3 rounded-2xl bg-stone-100 border border-stone-200 text-xs text-stone-600 text-center">
                  Firebase web client keys are not configured in the frontend environment yet.
                </div>
              )}

              <div className="mt-6 space-y-3">
                {!user ? (
                  <button
                    type="button"
                    onClick={() => void handleFirebaseGoogleContinue()}
                    disabled={isSigningIn || isInitializing || !isConfigured}
                    className="w-full py-3 px-5 rounded-full bg-white hover:bg-stone-50 text-[#121412] text-sm font-medium border border-[#6EA274]/80 shadow-[0_0_0_2px_rgba(110,162,116,0.12),0_8px_24px_rgba(110,162,116,0.22)] hover:shadow-[0_0_0_3px_rgba(110,162,116,0.18),0_10px_28px_rgba(77,133,83,0.3)] flex items-center justify-center gap-2.5 transition-all disabled:opacity-50"
                  >
                    {isSigningIn ? (
                      <span
                        aria-hidden="true"
                        className="w-4 h-4 border-2 border-stone-800 border-t-transparent rounded-full animate-spin"
                      />
                    ) : (
                      <GoogleMark />
                    )}
                    <span>
                      {isSigningIn ? 'Waiting for Firebase...' : 'Continue with Google via Firebase'}
                    </span>
                  </button>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-[#F6F8F5] border border-stone-200/80">
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt={displayName}
                          className="w-9 h-9 rounded-full object-cover border border-white shadow-sm shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-stone-900 text-white text-xs font-semibold flex items-center justify-center shrink-0 uppercase">
                          {displayName.slice(0, 1)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1 text-left">
                        <div className="text-sm font-medium text-stone-900 truncate flex items-center gap-1.5">
                          <span>{displayName}</span>
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#4D8553] shrink-0" />
                        </div>
                        {user.email && (
                          <div className="text-[11px] text-stone-500 truncate">{user.email}</div>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void handleFirebaseGoogleContinue()}
                        disabled={isSigningIn}
                        className="py-2.5 px-3 rounded-full bg-white hover:bg-stone-50 border border-stone-200 text-xs font-medium text-stone-700 flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                      >
                        <GoogleMark />
                        <span>{isSigningIn ? 'Switching...' : 'Switch account'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className="py-2.5 px-3 rounded-full bg-stone-100/80 hover:bg-stone-200/70 text-xs font-medium text-stone-600 hover:text-stone-900 flex items-center justify-center gap-1.5 transition"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
