import { createHash, randomBytes } from 'node:crypto';
import type { Collection } from 'mongodb';
import {
  ForbiddenError,
  getIndexedCollection,
  StorageUnavailableError
} from './mongoClient.js';

export type McpPermission =
  | 'read:strategies'
  | 'read:orders'
  | 'read:portfolio'
  | 'read:market'
  | 'read:audit'
  | 'write:paper'
  | 'write:strategies'
  | 'write:orders';

export const MCP_READ_PERMISSIONS: readonly McpPermission[] = [
  'read:strategies',
  'read:orders'
] as const;

export const ALL_MCP_PERMISSIONS: readonly McpPermission[] = [
  'read:strategies',
  'read:orders',
  'read:portfolio',
  'read:market',
  'read:audit',
  'write:paper',
  'write:strategies',
  'write:orders'
] as const;

export const MCP_TOKEN_PREFIX = 'atlas_mcp_';

const DEFAULT_TOKEN_TTL_DAYS = 30;
const MIN_TOKEN_TTL_DAYS = 1;
const MAX_TOKEN_TTL_DAYS = 90;
const MAX_ACTIVE_TOKENS_PER_USER = 10;

export interface McpTokenDocument {
  id: string;
  firebaseUid: string;
  tokenHash: string;
  tokenHint: string;
  label: string;
  permissions: McpPermission[];
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

export interface McpTokenMetadata {
  id: string;
  tokenHint: string;
  label: string;
  permissions: McpPermission[];
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  status: 'active' | 'revoked' | 'expired';
}

export interface CreatedMcpToken {
  token: string;
  metadata: McpTokenMetadata;
}

export type VerifyMcpTokenResult =
  | {
      ok: true;
      firebaseUid: string;
      tokenId: string;
      permissions: McpPermission[];
    }
  | {
      ok: false;
      reason: 'invalid' | 'revoked' | 'expired' | 'forbidden';
    };

export interface McpTokenCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<McpTokenDocument | null>;
  find(filter: Record<string, unknown>): {
    sort(sort: Record<string, 1 | -1>): {
      limit(n: number): {
        toArray(): Promise<McpTokenDocument[]>;
      };
      toArray(): Promise<McpTokenDocument[]>;
    };
    toArray(): Promise<McpTokenDocument[]>;
  };
  insertOne(doc: McpTokenDocument): Promise<unknown>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { returnDocument?: 'after' | 'before' }
  ): Promise<McpTokenDocument | null>;
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ): Promise<unknown>;
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function isMcpConnectionToken(token: string): boolean {
  return token.startsWith(MCP_TOKEN_PREFIX);
}

export function hashMcpToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function validateMcpPermissions(rawPermissions: unknown): McpPermission[] {
  if (!Array.isArray(rawPermissions) || rawPermissions.length === 0) {
    throw new ValidationError('permissions must be a non-empty array of valid MCP permissions');
  }

  const deduped: McpPermission[] = [];
  for (const item of rawPermissions) {
    if (
      typeof item !== 'string' ||
      !(ALL_MCP_PERMISSIONS as readonly string[]).includes(item)
    ) {
      throw new ValidationError(
        `Invalid MCP permission: ${String(item)}. Allowed permissions: ${ALL_MCP_PERMISSIONS.join(', ')}`
      );
    }
    const perm = item as McpPermission;
    if (!deduped.includes(perm)) {
      deduped.push(perm);
    }
  }
  return deduped;
}

function deriveStatus(doc: McpTokenDocument, nowMs = Date.now()): 'active' | 'revoked' | 'expired' {
  if (doc.revokedAt) return 'revoked';
  if (doc.expiresAt.getTime() <= nowMs) return 'expired';
  return 'active';
}

function toMcpTokenMetadata(doc: McpTokenDocument): McpTokenMetadata {
  return {
    id: doc.id,
    tokenHint: doc.tokenHint,
    label: doc.label,
    permissions: [...doc.permissions],
    createdAt: doc.createdAt.toISOString(),
    expiresAt: doc.expiresAt.toISOString(),
    revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
    lastUsedAt: doc.lastUsedAt ? doc.lastUsedAt.toISOString() : null,
    status: deriveStatus(doc)
  };
}

async function getMcpTokensCollection(): Promise<Collection<McpTokenDocument>> {
  return getIndexedCollection<McpTokenDocument>('mcp_tokens', async (col) => {
    await col.createIndex({ tokenHash: 1 }, { unique: true });
    await col.createIndex({ id: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, createdAt: -1 });
  });
}

export function createMcpTokenRepository(
  getCollection: () => Promise<McpTokenCollectionLike> = getMcpTokensCollection
) {
  return {
    async createToken(
      firebaseUid: string,
      options: { label?: string; ttlDays?: number; permissions?: McpPermission[] } = {}
    ): Promise<CreatedMcpToken> {
      const rawLabel = typeof options.label === 'string' ? options.label.trim() : '';
      const label = (rawLabel || 'Claude Desktop').slice(0, 64);

      const permissions =
        options.permissions !== undefined
          ? validateMcpPermissions(options.permissions)
          : [...MCP_READ_PERMISSIONS];

      let ttlDays = DEFAULT_TOKEN_TTL_DAYS;
      if (options.ttlDays !== undefined) {
        const parsed = Number(options.ttlDays);
        if (!Number.isFinite(parsed) || parsed < MIN_TOKEN_TTL_DAYS || parsed > MAX_TOKEN_TTL_DAYS) {
          throw new ValidationError(
            `Token expiry must be between ${MIN_TOKEN_TTL_DAYS} and ${MAX_TOKEN_TTL_DAYS} days`
          );
        }
        ttlDays = Math.floor(parsed);
      }

      try {
        const col = await getCollection();
        const now = new Date();
        const existing = await col.find({ firebaseUid, revokedAt: null }).toArray();
        const activeCount = existing.filter((d) => d.expiresAt.getTime() > now.getTime()).length;
        if (activeCount >= MAX_ACTIVE_TOKENS_PER_USER) {
          throw new ValidationError(
            `Maximum of ${MAX_ACTIVE_TOKENS_PER_USER} active MCP tokens reached. Revoke an unused token first.`
          );
        }

        const rawToken = `${MCP_TOKEN_PREFIX}${randomBytes(32).toString('hex')}`;
        const tokenHash = hashMcpToken(rawToken);
        const tokenHint = `${rawToken.slice(0, 14)}...${rawToken.slice(-4)}`;
        const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);

        const doc: McpTokenDocument = {
          id: `mcp_${randomBytes(8).toString('hex')}`,
          firebaseUid,
          tokenHash,
          tokenHint,
          label,
          permissions,
          createdAt: now,
          expiresAt,
          revokedAt: null,
          lastUsedAt: null
        };

        await col.insertOne(doc);
        return {
          token: rawToken,
          metadata: toMcpTokenMetadata(doc)
        };
      } catch (err) {
        if (err instanceof ValidationError || err instanceof StorageUnavailableError) {
          throw err;
        }
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async listTokensByUid(firebaseUid: string): Promise<McpTokenMetadata[]> {
      try {
        const col = await getCollection();
        const docs = await col
          .find({ firebaseUid })
          .sort({ createdAt: -1 })
          .limit(20)
          .toArray();
        return docs.map(toMcpTokenMetadata);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async revokeTokenForUser(
      firebaseUid: string,
      tokenId: string
    ): Promise<McpTokenMetadata | null> {
      try {
        const col = await getCollection();
        const existing = await col.findOne({ id: tokenId });
        if (!existing) return null;
        if (existing.firebaseUid !== firebaseUid) {
          throw new ForbiddenError('Forbidden: MCP token belongs to another user');
        }
        if (existing.revokedAt) {
          return toMcpTokenMetadata(existing);
        }

        const now = new Date();
        const updated = await col.findOneAndUpdate(
          { id: tokenId, firebaseUid },
          { $set: { revokedAt: now } },
          { returnDocument: 'after' }
        );
        return updated ? toMcpTokenMetadata(updated) : null;
      } catch (err) {
        if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) {
          throw err;
        }
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async verifyToken(
      rawToken: string,
      requiredPermission: McpPermission | readonly McpPermission[]
    ): Promise<VerifyMcpTokenResult> {
      if (!isMcpConnectionToken(rawToken)) {
        return { ok: false, reason: 'invalid' };
      }

      try {
        const col = await getCollection();
        const tokenHash = hashMcpToken(rawToken);
        const doc = await col.findOne({ tokenHash });
        if (!doc) {
          return { ok: false, reason: 'invalid' };
        }
        if (doc.revokedAt !== null) {
          return { ok: false, reason: 'revoked' };
        }
        if (doc.expiresAt.getTime() <= Date.now()) {
          return { ok: false, reason: 'expired' };
        }

        const required = Array.isArray(requiredPermission)
          ? requiredPermission
          : [requiredPermission];
        const storedPerms = Array.isArray(doc.permissions) ? doc.permissions : [];
        if (!required.some((perm) => storedPerms.includes(perm))) {
          return { ok: false, reason: 'forbidden' };
        }

        await col
          .updateOne({ id: doc.id }, { $set: { lastUsedAt: new Date() } })
          .catch(() => {});

        return {
          ok: true,
          firebaseUid: doc.firebaseUid,
          tokenId: doc.id,
          permissions: [...storedPerms]
        };
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    }
  };
}

const defaultRepo = createMcpTokenRepository();

export const createMcpTokenForUser = defaultRepo.createToken;
export const listMcpTokensByUid = defaultRepo.listTokensByUid;
export const revokeMcpTokenForUser = defaultRepo.revokeTokenForUser;
export const verifyMcpToken = defaultRepo.verifyToken;
