import { randomBytes } from 'node:crypto';
import type { AgentConfig } from '../../../shared/types/agentConfig.js';
import {
  ForbiddenError,
  getIndexedCollection,
  StorageUnavailableError
} from './mongoClient.js';

export interface StrategyDocument extends Omit<AgentConfig, 'createdAt'> {
  firebaseUid: string;
  id: string;
  executionMode?: 'PAPER' | 'VAULT';
  createdAt: Date;
  updatedAt: Date;
}

export interface PersistedStrategy extends AgentConfig {
  id: string;
  firebaseUid: string;
  executionMode?: 'PAPER' | 'VAULT';
  createdAt: number;
  updatedAt: number;
}

export interface StrategyCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<StrategyDocument | null>;
  find(filter: Record<string, unknown>): {
    sort(sort: Record<string, 1 | -1>): {
      limit(n: number): {
        next(): Promise<StrategyDocument | null>;
        toArray(): Promise<StrategyDocument[]>;
      };
      toArray(): Promise<StrategyDocument[]>;
    };
    toArray(): Promise<StrategyDocument[]>;
  };
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { upsert?: boolean; returnDocument?: 'after' | 'before' }
  ): Promise<StrategyDocument | null>;
  updateMany(
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ): Promise<{ modifiedCount: number }>;
  deleteOne(filter: Record<string, unknown>): Promise<{ deletedCount: number }>;
}

export class AmbiguousStrategyNameError extends Error {
  public readonly code = 'AMBIGUOUS_STRATEGY_NAME' as const;
  public readonly httpStatus = 409 as const;
  public readonly matches: Array<{ id: string; name: string }>;

  constructor(name: string, matches: Array<{ id: string; name: string }>) {
    super(
      `Multiple strategies match exact name "${name}". Specify strategy id instead (${matches
        .map((m) => m.id)
        .join(', ')}).`
    );
    this.name = 'AmbiguousStrategyNameError';
    this.matches = matches;
  }
}

async function getStrategiesCollection() {
  return getIndexedCollection<StrategyDocument>('strategies', async (col) => {
    await col.createIndex({ firebaseUid: 1, id: 1 }, { unique: true });
    await col.createIndex({ id: 1 });
    await col.createIndex({ firebaseUid: 1, updatedAt: -1 });
  });
}

function resolveExecutionMode(
  doc: Pick<StrategyDocument, 'executionMode' | 'vaultAddress'>
): 'PAPER' | 'VAULT' {
  if (doc.executionMode === 'PAPER') return 'PAPER';
  if (doc.executionMode === 'VAULT') return 'VAULT';
  return doc.vaultAddress && doc.vaultAddress.trim() ? 'VAULT' : 'PAPER';
}

function toPersistedStrategy(doc: StrategyDocument): PersistedStrategy {
  const executionMode = resolveExecutionMode(doc);
  return {
    id: doc.id,
    firebaseUid: doc.firebaseUid,
    name: doc.name,
    assetPair: doc.assetPair,
    trigger: doc.trigger,
    spendingCap: doc.spendingCap,
    approvalThreshold: doc.approvalThreshold,
    action: doc.action,
    tradeAmount: doc.tradeAmount,
    active: doc.active,
    executionMode,
    vaultAddress: executionMode === 'PAPER' ? '' : doc.vaultAddress || '',
    createdAt: doc.createdAt.getTime(),
    updatedAt: doc.updatedAt.getTime()
  };
}

export function getDefaultConfigForUser(firebaseUid: string): AgentConfig {
  const envVault = process.env.VAULT_ADDRESS?.trim() || '';
  return {
    id: `eth-momentum-guard-${firebaseUid.slice(0, 8)}`,
    name: 'ETH Momentum Guard',
    assetPair: 'ETH/USDC',
    trigger: {
      asset: 'ETH/USDC',
      type: 'PRICE_BELOW',
      targetPrice: 3050.0
    },
    spendingCap: {
      maxTotalSpend: 5.0,
      maxPerTradeSpend: 1.5,
      currentTotalSpend: 0
    },
    approvalThreshold: {
      thresholdAmount: 0.5
    },
    action: 'BUY',
    tradeAmount: 0.4,
    active: false,
    executionMode: envVault ? 'VAULT' : 'PAPER',
    vaultAddress: envVault
  };
}

export interface UpsertStrategyOptions {
  generateIdIfMissing?: boolean;
  forcePaperMode?: boolean;
}

export function createStrategyRepository(
  getCollection: () => Promise<StrategyCollectionLike> = getStrategiesCollection
) {
  async function upsertStrategy(
    firebaseUid: string,
    incoming: Partial<AgentConfig>,
    options: UpsertStrategyOptions = {}
  ): Promise<PersistedStrategy> {
    try {
      const col = await getCollection();
      const defaults = getDefaultConfigForUser(firebaseUid);
      const strategyId =
        incoming.id?.trim() ||
        (options.generateIdIfMissing
          ? `strat-${Date.now()}-${randomBytes(4).toString('hex')}`
          : defaults.id!);

      const existingWithId = await col.findOne({ id: strategyId });
      if (existingWithId && existingWithId.firebaseUid !== firebaseUid) {
        throw new ForbiddenError('Forbidden: strategy belongs to another user');
      }

      const base = existingWithId ? toPersistedStrategy(existingWithId) : defaults;
      const now = new Date();

      const forcePaper = options.forcePaperMode === true || incoming.executionMode === 'PAPER';
      let executionMode: 'PAPER' | 'VAULT';
      let vaultAddress: string;

      if (forcePaper) {
        executionMode = 'PAPER';
        vaultAddress = '';
      } else if (incoming.executionMode === 'VAULT') {
        executionMode = 'VAULT';
        vaultAddress = (incoming.vaultAddress ?? base.vaultAddress ?? '').trim();
      } else if (typeof incoming.vaultAddress === 'string') {
        const trimmedVault = incoming.vaultAddress.trim();
        vaultAddress = trimmedVault;
        executionMode = trimmedVault ? 'VAULT' : 'PAPER';
      } else if (existingWithId) {
        executionMode = resolveExecutionMode(existingWithId);
        vaultAddress = executionMode === 'PAPER' ? '' : existingWithId.vaultAddress || '';
      } else {
        vaultAddress = (base.vaultAddress ?? '').trim();
        executionMode = vaultAddress ? 'VAULT' : 'PAPER';
      }

      const merged = {
        name: incoming.name ?? base.name,
        assetPair: incoming.assetPair ?? base.assetPair,
        trigger: incoming.trigger ?? base.trigger,
        spendingCap: incoming.spendingCap ?? base.spendingCap,
        approvalThreshold: incoming.approvalThreshold ?? base.approvalThreshold,
        action: incoming.action ?? base.action,
        tradeAmount:
          typeof incoming.tradeAmount === 'number' ? incoming.tradeAmount : base.tradeAmount,
        active: typeof incoming.active === 'boolean' ? incoming.active : base.active,
        executionMode,
        vaultAddress
      };

      const updated = await col.findOneAndUpdate(
        { firebaseUid, id: strategyId },
        {
          $set: {
            ...merged,
            updatedAt: now
          },
          $setOnInsert: {
            firebaseUid,
            id: strategyId,
            createdAt: now
          }
        },
        { upsert: true, returnDocument: 'after' }
      );

      if (!updated) {
        throw new StorageUnavailableError('Failed to persist strategy configuration');
      }

      return toPersistedStrategy(updated);
    } catch (err) {
      if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function findLatestStrategyByUid(
    firebaseUid: string
  ): Promise<PersistedStrategy | null> {
    try {
      const col = await getCollection();
      const doc = await col.find({ firebaseUid }).sort({ updatedAt: -1 }).limit(1).next();
      return doc ? toPersistedStrategy(doc) : null;
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function listStrategiesByUid(
    firebaseUid: string
  ): Promise<PersistedStrategy[]> {
    try {
      const col = await getCollection();
      const docs = await col.find({ firebaseUid }).sort({ updatedAt: -1 }).toArray();
      return docs.map(toPersistedStrategy);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function findStrategyByIdForUser(
    firebaseUid: string,
    strategyId: string
  ): Promise<PersistedStrategy | null> {
    try {
      const col = await getCollection();
      const doc = await col.findOne({ id: strategyId });
      if (!doc) return null;
      if (doc.firebaseUid !== firebaseUid) {
        throw new ForbiddenError('Forbidden: strategy belongs to another user');
      }
      return toPersistedStrategy(doc);
    } catch (err) {
      if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function resolveStrategyByIdOrNameForUser(
    firebaseUid: string,
    idOrName: string
  ): Promise<PersistedStrategy | null> {
    const key = idOrName.trim();
    if (!key) return null;

    try {
      const col = await getCollection();
      const byId = await col.findOne({ id: key });
      if (byId) {
        if (byId.firebaseUid !== firebaseUid) {
          throw new ForbiddenError('Forbidden: strategy belongs to another user');
        }
        return toPersistedStrategy(byId);
      }

      const byName = await col.find({ firebaseUid, name: key }).toArray();
      if (byName.length === 0) return null;
      if (byName.length > 1) {
        throw new AmbiguousStrategyNameError(
          key,
          byName.map((d) => ({ id: d.id, name: d.name }))
        );
      }
      return toPersistedStrategy(byName[0]);
    } catch (err) {
      if (
        err instanceof ForbiddenError ||
        err instanceof AmbiguousStrategyNameError ||
        err instanceof StorageUnavailableError
      ) {
        throw err;
      }
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function setStrategyActiveForUser(
    firebaseUid: string,
    idOrName: string,
    active: boolean,
    options: { requirePaper?: boolean } = {}
  ): Promise<PersistedStrategy | null> {
    const resolved = await resolveStrategyByIdOrNameForUser(firebaseUid, idOrName);
    if (!resolved) return null;

    if (options.requirePaper && (resolved.executionMode === 'VAULT' || Boolean(resolved.vaultAddress))) {
      throw new ForbiddenError('Forbidden: MCP tokens can only pause or resume PAPER strategies');
    }

    try {
      const col = await getCollection();
      const updated = await col.findOneAndUpdate(
        { firebaseUid, id: resolved.id },
        { $set: { active, updatedAt: new Date() } },
        { returnDocument: 'after' }
      );
      return updated ? toPersistedStrategy(updated) : null;
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function deactivateAllStrategiesForUser(
    firebaseUid: string
  ): Promise<PersistedStrategy[]> {
    try {
      const col = await getCollection();
      const now = new Date();
      const activeDocs = await col.find({ firebaseUid, active: true }).toArray();
      if (activeDocs.length > 0) {
        await col.updateMany(
          { firebaseUid, active: true },
          { $set: { active: false, updatedAt: now } }
        );
      }
      const allDocs = await col.find({ firebaseUid }).sort({ updatedAt: -1 }).toArray();
      return allDocs.map(toPersistedStrategy);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function deleteStrategyForUser(
    firebaseUid: string,
    strategyId: string
  ): Promise<boolean> {
    try {
      const col = await getCollection();
      const doc = await col.findOne({ id: strategyId });
      if (!doc) return false;
      if (doc.firebaseUid !== firebaseUid) {
        throw new ForbiddenError('Forbidden: strategy belongs to another user');
      }
      const res = await col.deleteOne({ id: strategyId, firebaseUid });
      return res.deletedCount > 0;
    } catch (err) {
      if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function listActiveStrategies(): Promise<PersistedStrategy[]> {
    try {
      const col = await getCollection();
      const docs = await col.find({ active: true }).toArray();
      return docs.map(toPersistedStrategy);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  return {
    upsertStrategy,
    findLatestStrategyByUid,
    listStrategiesByUid,
    findStrategyByIdForUser,
    resolveStrategyByIdOrNameForUser,
    setStrategyActiveForUser,
    deactivateAllStrategiesForUser,
    deleteStrategyForUser,
    listActiveStrategies
  };
}

const defaultRepo = createStrategyRepository();

export const upsertStrategy = defaultRepo.upsertStrategy;
export const findLatestStrategyByUid = defaultRepo.findLatestStrategyByUid;
export const listStrategiesByUid = defaultRepo.listStrategiesByUid;
export const findStrategyByIdForUser = defaultRepo.findStrategyByIdForUser;
export const resolveStrategyByIdOrNameForUser = defaultRepo.resolveStrategyByIdOrNameForUser;
export const setStrategyActiveForUser = defaultRepo.setStrategyActiveForUser;
export const deactivateAllStrategiesForUser = defaultRepo.deactivateAllStrategiesForUser;
export const deleteStrategyForUser = defaultRepo.deleteStrategyForUser;
export const listActiveStrategies = defaultRepo.listActiveStrategies;
