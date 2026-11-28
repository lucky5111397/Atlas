import { getFirebaseAuth } from './firebase';

/**
 * Returns the signed-in user's current Firebase ID token, or null if unauthenticated.
 */
export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  const user = getFirebaseAuth()?.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

/**
 * Fetch wrapper that attaches the Firebase Authorization Bearer header and disables caching.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getCurrentIdToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
    cache: 'no-store'
  });
}
