'use client';

import React, { useState } from 'react';
import { LogOut, RefreshCw, AlertCircle, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface GoogleAuthButtonProps {
  variant?: 'desktop' | 'mobile';
  onAction?: () => void;
}

const GoogleMark: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    className="w-3.5 h-3.5 shrink-0"
  >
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

export const GoogleAuthButton: React.FC<GoogleAuthButtonProps> = ({
  variant = 'desktop',
  onAction
}) => {
  const {
    user,
    profile,
    isInitializing,
    isSigningIn,
    isSyncingProfile,
    syncError,
    signInWithGoogle,
    signOut,
    retryProfileSync
  } = useAuth();

  const [avatarFailed, setAvatarFailed] = useState(false);

  const displayName =
    profile?.displayName ||
    user?.displayName ||
    user?.email ||
    'Google User';
  const avatarUrl = profile?.photoURL || user?.photoURL || null;

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => void signInWithGoogle()}
        disabled={isSigningIn || isInitializing}
        className={`inline-flex items-center justify-center gap-2 rounded-full text-xs font-medium text-stone-900 bg-[#fffdf9] hover:bg-[#f3ede3] border border-stone-200 hover:border-coral/50 shadow-sm transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d95338] disabled:opacity-60 min-h-[36px] ${
          variant === 'mobile' ? 'w-full px-4 py-2.5' : 'px-3.5 py-2'
        }`}
      >
        {isSigningIn ? (
          <span
            aria-hidden="true"
            className="w-3.5 h-3.5 border-2 border-stone-700 border-t-transparent rounded-full animate-spin"
          />
        ) : (
          <GoogleMark />
        )}
        <span className="whitespace-nowrap">
          {isSigningIn ? 'Signing in...' : 'Continue with Google'}
        </span>
      </button>
    );
  }

  return (
    <div
      className={`flex items-center gap-2 min-w-0 ${
        variant === 'mobile' ? 'w-full justify-between p-2.5 rounded-xl bg-[#fffdf9] border border-stone-200 shadow-sm' : 'px-2.5 py-1 rounded-full bg-[#fffdf9] border border-stone-200 shadow-sm'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {avatarUrl && !avatarFailed ? (
          <img
            src={avatarUrl}
            alt=""
            onError={() => setAvatarFailed(true)}
            className="w-5 h-5 rounded-full object-cover shrink-0 border border-stone-200"
          />
        ) : (
          <span
            aria-hidden="true"
            className="w-5 h-5 rounded-full bg-orange-50 border border-orange-200 text-[#c24127] text-[10px] font-semibold flex items-center justify-center shrink-0 uppercase"
          >
            {displayName.slice(0, 1)}
          </span>
        )}
        <span
          className="text-xs font-medium text-stone-900 whitespace-nowrap overflow-hidden text-ellipsis min-w-0 max-w-[140px]"
          title={displayName}
        >
          {displayName}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0 pl-1.5 border-l border-stone-200">
        {syncError && (
          <button
            type="button"
            onClick={() => void retryProfileSync()}
            disabled={isSyncingProfile}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium text-amber-700 hover:text-amber-800 hover:bg-amber-50 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-60 min-h-[28px]"
            title="Retry profile sync"
          >
            <RefreshCw
              aria-hidden="true"
              className={`w-3 h-3 ${isSyncingProfile ? 'animate-spin' : ''}`}
            />
            <span>{isSyncingProfile ? 'Syncing...' : 'Retry'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            void signOut();
            onAction?.();
          }}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium text-stone-600 hover:text-stone-900 hover:bg-[#f3ede3] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d95338] min-h-[28px]"
        >
          <LogOut aria-hidden="true" className="w-3 h-3 text-stone-500" />
          <span className="whitespace-nowrap">Sign out</span>
        </button>
      </div>
    </div>
  );
};

export const GoogleAuthNotice: React.FC = () => {
  const { authError, syncError, isSyncingProfile, retryProfileSync, clearErrors } = useAuth();
  const message = authError || syncError;

  if (!message) {
    return null;
  }

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 pb-2">
      <div
        role="alert"
        aria-live="assertive"
        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs"
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertCircle aria-hidden="true" className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{message}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {syncError && (
            <button
              type="button"
              onClick={() => void retryProfileSync()}
              disabled={isSyncingProfile}
              className="px-2.5 py-1 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-60"
            >
              {isSyncingProfile ? 'Retrying...' : 'Retry sync'}
            </button>
          )}
          <button
            type="button"
            onClick={clearErrors}
            aria-label="Dismiss authentication message"
            className="p-1 rounded-full text-amber-700 hover:text-amber-950 hover:bg-amber-100 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
          >
            <X aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
