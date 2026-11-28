import type { TradeEventPayload } from '../../../shared/types/agentConfig.js';
import {
  ForbiddenError,
  getIndexedCollection,
  StorageUnavailableError
} from './mongoClient.js';

export interface TradeEventDocument extends TradeEventPayload {
  firebaseUid: string;
  createdAt: Date;
  updatedAt: Date;
}

async function getTradeEventsCollection() {
  return getIndexedCollection<TradeEventDocument>('trade_events', async (col) => {
    await col.createIndex({ firebaseUid: 1, tradeId: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, timestamp: -1 });
  });
}

function toTradeEvent(doc: TradeEventDocument): TradeEventPayload {
  const payload: TradeEventPayload = {
    tradeId: doc.tradeId,
    timestamp: doc.timestamp,
    status: doc.status,
    asset: doc.asset,
    action: doc.action,
    amount: doc.amount,
    price: doc.price
  };
  if (doc.txHash) payload.txHash = doc.txHash;
  if (doc.reason) payload.reason = doc.reason;
  return payload;
}

/**
 * Atomically persists a trade execution/approval/rejection event scoped to firebaseUid.
 */
export async function upsertTradeEvent(
  firebaseUid: string,
  event: TradeEventPayload
): Promise<TradeEventPayload> {
  try {
    const col = await getTradeEventsCollection();
    const now = new Date();

    const updated = await col.findOneAndUpdate(
      { firebaseUid, tradeId: event.tradeId },
      {
        $set: {
          timestamp: event.timestamp,
          status: event.status,
          asset: event.asset,
          action: event.action,
          amount: event.amount,
          price: event.price,
          ...(event.txHash ? { txHash: event.txHash } : {}),
          ...(event.reason ? { reason: event.reason } : {}),
          updatedAt: now
        },
        $setOnInsert: {
          firebaseUid,
          tradeId: event.tradeId,
          createdAt: now
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    if (!updated) {
      throw new StorageUnavailableError('Failed to persist trade event');
    }
    return toTradeEvent(updated);
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function listTradeEventsByUid(
  firebaseUid: string,
  limit = 100
): Promise<TradeEventPayload[]> {
  try {
    const col = await getTradeEventsCollection();
    const docs = await col
      .find({ firebaseUid })
      .sort({ timestamp: -1 })
      .limit(limit)
      .toArray();
    return docs.map(toTradeEvent);
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function findTradeEventForUser(
  firebaseUid: string,
  tradeId: string
): Promise<TradeEventPayload | null> {
  try {
    const col = await getTradeEventsCollection();
    const ownDoc = await col.findOne({ firebaseUid, tradeId });
    if (ownDoc) {
      return toTradeEvent(ownDoc);
    }

    const anyOwnerDoc = await col.findOne({ tradeId });
    if (anyOwnerDoc && anyOwnerDoc.firebaseUid !== firebaseUid) {
      throw new ForbiddenError('Forbidden: trade event belongs to another user');
    }

    return null;
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}
