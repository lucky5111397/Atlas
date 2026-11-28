import { initializeApp, getApps, getApp, cert, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

interface FirebaseAdminConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

let hasWarnedMissingConfig = false;

/**
 * Normalizes a PEM private key from env, supporting surrounding quotes and escaped \n sequences.
 */
function normalizePrivateKey(raw?: string): string {
  if (!raw) return '';
  let key = raw.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

function getFirebaseAdminConfig(): FirebaseAdminConfig | null {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  return { projectId, clientEmail, privateKey };
}

/**
 * Returns true when all required Firebase Admin credentials are present in env.
 */
export function isFirebaseAdminConfigured(): boolean {
  return getFirebaseAdminConfig() !== null;
}

/**
 * Lazily initializes and reuses a single Firebase Admin app instance.
 */
export function getFirebaseAdminApp(): App | null {
  if (getApps().length > 0) {
    return getApp();
  }

  const config = getFirebaseAdminConfig();
  if (!config) {
    if (!hasWarnedMissingConfig) {
      hasWarnedMissingConfig = true;
      console.warn('[auth] Firebase Admin credentials missing in agent-runner/.env; protected routes will reject unauthenticated/unverified calls.');
    }
    return null;
  }

  return initializeApp({
    credential: cert({
      projectId: config.projectId,
      clientEmail: config.clientEmail,
      privateKey: config.privateKey
    })
  });
}

/**
 * Verifies a Firebase ID token and returns its decoded claims.
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const app = getFirebaseAdminApp();
  if (!app) {
    throw new Error('FIREBASE_ADMIN_UNCONFIGURED');
  }
  return getAuth(app).verifyIdToken(idToken);
}
