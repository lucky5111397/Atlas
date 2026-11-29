import type { Request, Response, NextFunction } from 'express';
import { getFirebaseAdminApp, verifyFirebaseIdToken } from '../auth/firebaseAdmin.js';
import {
  isMcpConnectionToken,
  verifyMcpToken,
  type McpPermission,
  type VerifyMcpTokenResult
} from '../db/mcpTokenRepository.js';
import { StorageUnavailableError } from '../db/mongoClient.js';

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  authType?: 'firebase' | 'mcp_token';
  mcpTokenId?: string;
  mcpPermissions?: McpPermission[];
}

export interface AuthMiddlewareDeps {
  isFirebaseConfigured?: () => boolean;
  verifyFirebaseToken?: (
    token: string
  ) => Promise<{ uid: string; email?: string; name?: string; picture?: string }>;
  verifyMcpConnectionToken?: (
    rawToken: string,
    requiredPermission: McpPermission
  ) => Promise<VerifyMcpTokenResult>;
  verifyMcpConnectionTokenAny?: (
    rawToken: string,
    requiredPermissions: readonly McpPermission[]
  ) => Promise<VerifyMcpTokenResult>;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
    }
  }
}

function extractBearerToken(req: Request, res: Response): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    res.status(401).json({ error: 'Unauthorized: missing Authorization header' });
    return null;
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: invalid Authorization Bearer format' });
    return null;
  }

  return token;
}

async function authenticateWithFirebase(
  token: string,
  req: Request,
  res: Response,
  next: NextFunction,
  deps: AuthMiddlewareDeps
): Promise<void> {
  if (isMcpConnectionToken(token)) {
    res.status(401).json({
      error: 'Unauthorized: MCP connection tokens cannot access this endpoint'
    });
    return;
  }

  const isConfigured = deps.isFirebaseConfigured
    ? deps.isFirebaseConfigured()
    : Boolean(getFirebaseAdminApp());
  if (!isConfigured) {
    res.status(503).json({ error: 'Authentication service is not configured yet' });
    return;
  }

  const verifyFn = deps.verifyFirebaseToken ?? verifyFirebaseIdToken;
  try {
    const decoded = await verifyFn(token);
    req.auth = {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' && decoded.email.length > 0 ? decoded.email : null,
      displayName: typeof decoded.name === 'string' && decoded.name.length > 0 ? decoded.name : null,
      photoURL:
        typeof decoded.picture === 'string' && decoded.picture.length > 0 ? decoded.picture : null,
      authType: 'firebase'
    };
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized: invalid or expired Firebase ID token' });
  }
}

async function resolveMcpTokenAuth(
  token: string,
  requiredPermissions: readonly McpPermission[],
  deps: AuthMiddlewareDeps
): Promise<VerifyMcpTokenResult> {
  if (deps.verifyMcpConnectionTokenAny) {
    return deps.verifyMcpConnectionTokenAny(token, requiredPermissions);
  }
  if (deps.verifyMcpConnectionToken) {
    if (requiredPermissions.length === 1) {
      return deps.verifyMcpConnectionToken(token, requiredPermissions[0]);
    }
    for (const perm of requiredPermissions) {
      const result = await deps.verifyMcpConnectionToken(token, perm);
      if (result.ok) {
        return result;
      }
      if (result.reason !== 'forbidden') {
        return result;
      }
    }
    return { ok: false, reason: 'forbidden' };
  }
  return verifyMcpToken(token, requiredPermissions);
}

/**
 * Factory for Firebase-only authentication middleware (supports test injection).
 */
export function createRequireFirebaseAuth(deps: AuthMiddlewareDeps = {}) {
  return async function requireFirebaseAuthMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const token = extractBearerToken(req, res);
    if (!token) return;
    await authenticateWithFirebase(token, req, res, next, deps);
  };
}

/**
 * Middleware allowing either a Firebase ID token or a scoped MCP connection token
 * holding the required permission (or any of the provided permissions).
 */
export function createRequireFirebaseOrMcpAuth(
  requiredPermission: McpPermission | readonly McpPermission[],
  deps: AuthMiddlewareDeps = {}
) {
  const requiredList = Array.isArray(requiredPermission)
    ? requiredPermission
    : [requiredPermission];

  return async function requireFirebaseOrMcpAuthMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const token = extractBearerToken(req, res);
    if (!token) return;

    if (!isMcpConnectionToken(token)) {
      await authenticateWithFirebase(token, req, res, next, deps);
      return;
    }

    try {
      const result = await resolveMcpTokenAuth(token, requiredList, deps);
      if (!result.ok) {
        if (result.reason === 'forbidden') {
          res.status(403).json({
            error: `Forbidden: MCP token lacks required permission (${requiredList.join(' or ')})`
          });
          return;
        }
        res.status(401).json({
          error: 'Unauthorized: invalid, expired, or revoked MCP connection token'
        });
        return;
      }

      req.auth = {
        uid: result.firebaseUid,
        email: null,
        displayName: null,
        photoURL: null,
        authType: 'mcp_token',
        mcpTokenId: result.tokenId,
        mcpPermissions: result.permissions
      };
      next();
    } catch (err) {
      if (err instanceof StorageUnavailableError) {
        res.status(503).json({ error: 'Authentication storage is temporarily unavailable' });
        return;
      }
      res.status(401).json({ error: 'Unauthorized: failed to verify MCP connection token' });
    }
  };
}

/**
 * Middleware allowing either a Firebase ID token or an MCP token with ANY of the listed permissions.
 */
export function createRequireFirebaseOrMcpAnyAuth(
  requiredPermissions: readonly McpPermission[],
  deps: AuthMiddlewareDeps = {}
) {
  return createRequireFirebaseOrMcpAuth(requiredPermissions, deps);
}

/**
 * Backward-compatible alias for single-permission Firebase-or-MCP middleware.
 */
export function createRequireFirebaseOrMcpReadAuth(
  requiredPermission: McpPermission,
  deps: AuthMiddlewareDeps = {}
) {
  return createRequireFirebaseOrMcpAuth(requiredPermission, deps);
}

/**
 * Express middleware that requires and verifies a Firebase ID token in Authorization: Bearer <token>.
 */
export const requireFirebaseAuth = createRequireFirebaseAuth();
