import type { Request, Response, NextFunction } from 'express';
import { getFirebaseAdminApp, verifyFirebaseIdToken } from '../auth/firebaseAdmin.js';

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
    }
  }
}

/**
 * Express middleware that requires and verifies a Firebase ID token in Authorization: Bearer <token>.
 */
export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    res.status(401).json({ error: 'Unauthorized: missing Authorization header' });
    return;
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: invalid Authorization Bearer format' });
    return;
  }

  if (!getFirebaseAdminApp()) {
    res.status(503).json({ error: 'Authentication service is not configured yet' });
    return;
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    req.auth = {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' && decoded.email.length > 0 ? decoded.email : null,
      displayName: typeof decoded.name === 'string' && decoded.name.length > 0 ? decoded.name : null,
      photoURL: typeof decoded.picture === 'string' && decoded.picture.length > 0 ? decoded.picture : null
    };
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized: invalid or expired Firebase ID token' });
  }
}
