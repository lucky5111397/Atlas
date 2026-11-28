'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User
} from 'firebase/auth';
import { BACKEND_HTTP_URL } from '../lib/contractAddress';
import { getFirebaseAuth, isFirebaseClientConfigured } from '../lib/firebase';

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface StoredUserProfile {
  firebaseUid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthContextValue {
  user: AuthUserSummary | null;
  profile: StoredUserProfile | null;
  isConfigured: boolean;
  isInitializing: boolean;
  isSigningIn: boolean;
  isSyncingProfile: boolean;
  authError: string | null;
  syncError: string | null;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  retryProfileSync: () => Promise<void>;
  clearErrors: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  profile: null,
  isConfigured: false,
  isInitializing: true,
  isSigningIn: false,
  isSyncingProfile: false,
  authError: null,
  syncError: null,
  getIdToken: async () => null,
  signInWithGoogle: async () => {},
  signOut: async () => {},
  retryProfileSync: async () => {},
  clearErrors: () => {}
});

function toUserSummary(firebaseUser: User): AuthUserSummary {
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email ?? null,
    displayName: firebaseUser.displayName ?? null,
    photoURL: firebaseUser.photoURL ?? null
  };
}

function getSignInErrorMessage(code?: string): string | null {
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return null;
  }
  if (code === 'auth/popup-blocked') {
    return 'Pop-up was blocked by your browser. Allow pop-ups for this site and click Continue with Google again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Authentication settings.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In is not enabled in Firebase Authentication yet.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while reaching Google Sign-In. Check your connection and try again.';
  }
  return 'Could not complete Google Sign-In. Please try again.';
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUserSummary | null>(null);
  const [profile, setProfile] = useState<StoredUserProfile | null>(null);
  const [isConfigured, setIsConfigured] = useState<boolean>(false);
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [isSyncingProfile, setIsSyncingProfile] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const firebaseUserRef = useRef<User | null>(null);

  const syncProfileWithBackend = useCallback(async (firebaseUser: User): Promise<void> => {
    setIsSyncingProfile(true);
    setSyncError(null);
    try {
      const idToken = await firebaseUser.getIdToken();
      const res = await fetch(`${BACKEND_HTTP_URL}/api/auth/session`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        cache: 'no-store'
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Profile storage is temporarily unavailable.');
      }

      const data = await res.json();
      if (data?.user) {
        setProfile(data.user);
      }
      setSyncError(null);
    } catch {
      // Keep the Firebase session active so the user can retry without re-authenticating.
      setSyncError('Profile storage is temporarily unavailable. You are still signed in.');
    } finally {
      setIsSyncingProfile(false);
    }
  }, []);

  useEffect(() => {
    const configured = isFirebaseClientConfigured();
    setIsConfigured(configured);

    if (!configured) {
      setIsInitializing(false);
      return;
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      setIsInitializing(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      firebaseUserRef.current = firebaseUser;
      if (!firebaseUser) {
        setUser(null);
        setProfile(null);
        setSyncError(null);
        setIsInitializing(false);
        return;
      }

      setUser(toUserSummary(firebaseUser));
      setIsInitializing(false);
      void syncProfileWithBackend(firebaseUser);
    });

    // Guard against browser back-forward cache (bfcache) revealing stale state after sign-out.
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted && !auth.currentUser) {
        firebaseUserRef.current = null;
        setUser(null);
        setProfile(null);
        setSyncError(null);
      }
    };
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      unsubscribe();
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [syncProfileWithBackend]);

  const getIdToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    const auth = getFirebaseAuth();
    const activeUser = auth?.currentUser ?? firebaseUserRef.current;
    if (!activeUser) return null;
    try {
      return await activeUser.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    const auth = getFirebaseAuth();
    if (!auth) {
      setAuthError('Firebase configuration is missing in frontend environment.');
      return;
    }

    setIsSigningIn(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err: any) {
      const msg = getSignInErrorMessage(err?.code);
      if (msg) {
        setAuthError(msg);
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const retryProfileSync = useCallback(async () => {
    const auth = getFirebaseAuth();
    const activeUser = auth?.currentUser ?? firebaseUserRef.current;
    if (!activeUser) return;
    await syncProfileWithBackend(activeUser);
  }, [syncProfileWithBackend]);

  const signOut = useCallback(async () => {
    const auth = getFirebaseAuth();
    setAuthError(null);
    setSyncError(null);
    if (auth) {
      await firebaseSignOut(auth);
    }
    firebaseUserRef.current = null;
    setUser(null);
    setProfile(null);
  }, []);

  const clearErrors = useCallback(() => {
    setAuthError(null);
    setSyncError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        isConfigured,
        isInitializing,
        isSigningIn,
        isSyncingProfile,
        authError,
        syncError,
        getIdToken,
        signInWithGoogle,
        signOut,
        retryProfileSync,
        clearErrors
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
