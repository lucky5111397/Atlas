import { getIndexedCollection, StorageUnavailableError } from './mongoClient.js';

export interface OrderFillRecord {
  tradeId: string;
  makerOrderId: string;
  takerOrderId: string;
  makerUid: string;
  takerUid: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  timestamp: number;
  correlationId?: string;
}

export interface OrderFillDocument extends OrderFillRecord {
  createdAt: Date;
}

export interface OrderFillCollectionLike {
  insertMany(docs: OrderFillDocument[], options?: { ordered?: boolean }): Promise<unknown>;
  find(filter: Record<string, unknown>): {
    sort(sort: Record<string, 1 | -1>): {
      limit(n: number): {
        toArray(): Promise<OrderFillDocument[]>;
      };
      toArray(): Promise<OrderFillDocument[]>;
    };
    toArray(): Promise<OrderFillDocument[]>;
  };
}

async function getOrderFillsCollection() {
  return getIndexedCollection<OrderFillDocument>('order_fills', async (col) => {
    await col.createIndex({ tradeId: 1 }, { unique: true });
    await col.createIndex({ takerUid: 1, timestamp: -1 });
    await col.createIndex({ makerUid: 1, timestamp: -1 });
    await col.createIndex({ correlationId: 1 });
  });
}

function toOrderFillRecord(doc: OrderFillDocument): OrderFillRecord {
  return {
    tradeId: doc.tradeId,
    makerOrderId: doc.makerOrderId,
    takerOrderId: doc.takerOrderId,
    makerUid: doc.makerUid,
    takerUid: doc.takerUid,
    symbol: doc.symbol,
    side: doc.side,
    price: doc.price,
    quantity: doc.quantity,
    timestamp: doc.timestamp,
    ...(doc.correlationId ? { correlationId: doc.correlationId } : {})
  };
}

export function createFillRepository(
  getCollection: () => Promise<OrderFillCollectionLike> = getOrderFillsCollection
) {
  return {
    async saveOrderFills(fills: OrderFillRecord[]): Promise<OrderFillRecord[]> {
      if (fills.length === 0) return [];
      try {
        const col = await getCollection();
        const now = new Date();
        const docs: OrderFillDocument[] = fills.map((f) => ({
          ...f,
          createdAt: now
        }));
        await col.insertMany(docs, { ordered: true });
        return fills;
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async listFillsByUid(uid: string, limit = 100): Promise<OrderFillRecord[]> {
      try {
        const col = await getCollection();
        const docs = await col
          .find({ $or: [{ takerUid: uid }, { makerUid: uid }] })
          .sort({ timestamp: -1 })
          .limit(limit)
          .toArray();
        return docs.map(toOrderFillRecord);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async listFillsForOrderOrCorrelation(lookupId: string): Promise<OrderFillRecord[]> {
      try {
        const col = await getCollection();
        const docs = await col
          .find({
            $or: [
              { tradeId: lookupId },
              { makerOrderId: lookupId },
              { takerOrderId: lookupId },
              { correlationId: lookupId }
            ]
          })
          .sort({ timestamp: 1 })
          .toArray();
        return docs.map(toOrderFillRecord);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    }
  };
}

const defaultRepo = createFillRepository();

export const saveOrderFills = defaultRepo.saveOrderFills;
export const listFillsByUid = defaultRepo.listFillsByUid;
export const listFillsForOrderOrCorrelation = defaultRepo.listFillsForOrderOrCorrelation;
