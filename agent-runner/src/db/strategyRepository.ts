import type { AgentConfig } from '../../../shared/types/agentConfig.js';
import {
  ForbiddenError,
  getIndexedCollection,
  StorageUnavailableError
} from './mongoClient.js';

export interface StrategyDocument extends Omit<AgentConfig, 'createdAt'> {
  firebaseUid: string;
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PersistedStrategy extends AgentConfig {
  id: string;
  firebaseUid: string;
  createdAt: number;
  updatedAt: number;
}

async function getStrategiesCollection() {
  return getIndexedCollection<StrategyDocument>('strategies', async (col) => {
    await col.createIndex({ firebaseUid: 1, id: 1 }, { unique: true });
    await col.createIndex({ id: 1 });
    await col.createIndex({ firebaseUid: 1, updatedAt: -1 });
  });
}

function toPersistedStrategy(doc: StrategyDocument): PersistedStrategy {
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
    vaultAddress: doc.vaultAddress || '',
    createdAt: doc.createdAt.getTime(),
    updatedAt: doc.updatedAt.getTime()
  };
}

export function getDefaultConfigForUser(firebaseUid: string): AgentConfig {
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
    vaultAddress: process.env.VAULT_ADDRESS || ''
  };
}

/**
 * Atomically inserts or updates a strategy owned by firebaseUid.
 * Rejects attempts to overwrite another user's strategy id.
 */
export async function upsertStrategy(
  firebaseUid: string,
  incoming: Partial<AgentConfig>
): Promise<PersistedStrategy> {
  try {
    const col = await getStrategiesCollection();
    const defaults = getDefaultConfigForUser(firebaseUid);
    const strategyId = incoming.id?.trim() || defaults.id!;

    const existingWithId = await col.findOne({ id: strategyId });
    if (existingWithId && existingWithId.firebaseUid !== firebaseUid) {
      throw new ForbiddenError('Forbidden: strategy belongs to another user');
    }

    const base = existingWithId ? toPersistedStrategy(existingWithId) : defaults;
    const now = new Date();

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
      vaultAddress: incoming.vaultAddress ?? base.vaultAddress ?? ''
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

export async function findLatestStrategyByUid(
  firebaseUid: string
): Promise<PersistedStrategy | null> {
  try {
    const col = await getStrategiesCollection();
    const doc = await col.find({ firebaseUid }).sort({ updatedAt: -1 }).limit(1).next();
    return doc ? toPersistedStrategy(doc) : null;
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function listStrategiesByUid(
  firebaseUid: string
): Promise<PersistedStrategy[]> {
  try {
    const col = await getStrategiesCollection();
    const docs = await col.find({ firebaseUid }).sort({ updatedAt: -1 }).toArray();
    return docs.map(toPersistedStrategy);
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function findStrategyByIdForUser(
  firebaseUid: string,
  strategyId: string
): Promise<PersistedStrategy | null> {
  try {
    const col = await getStrategiesCollection();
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

export async function deleteStrategyForUser(
  firebaseUid: string,
  strategyId: string
): Promise<boolean> {
  try {
    const col = await getStrategiesCollection();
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

export async function listActiveStrategies(): Promise<PersistedStrategy[]> {
  try {
    const col = await getStrategiesCollection();
    const docs = await col.find({ active: true }).toArray();
    return docs.map(toPersistedStrategy);
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}
