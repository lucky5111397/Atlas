import { getIndexedCollection, StorageUnavailableError } from './mongoClient.js';

export const ORDERBOOK_PREVIEW_TTL_MS = 60_000;

export interface OrderbookPreviewRecord {
  previewId: string;
  firebaseUid: string;
  mode: 'LOCAL_BOOK';
  symbol: 'ETH/USDC';
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET';
  price: number;
  quantity: number;
  estimatedFilledQuantity: number;
  estimatedRestingQuantity: number;
  estimatedCancelledRemainder: number;
  estimatedAvgFillPrice: number | null;
  estimatedNotionalUsd: number;
  bookLastPrice: number;
  correlationId: string;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
}

export interface OrderbookPreviewDocument extends OrderbookPreviewRecord {
  expiresAtDate: Date;
}

export interface OrderbookPreviewCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<OrderbookPreviewDocument | null>;
  insertOne(doc: OrderbookPreviewDocument): Promise<unknown>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { returnDocument?: 'after' | 'before' }
  ): Promise<OrderbookPreviewDocument | null>;
}

async function getOrderbookPreviewsCollection() {
  return getIndexedCollection<OrderbookPreviewDocument>('orderbook_previews', async (col) => {
    await col.createIndex({ previewId: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, createdAt: -1 });
    await col.createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 300 });
  });
}

function toRecord(doc: OrderbookPreviewDocument): OrderbookPreviewRecord {
  return {
    previewId: doc.previewId,
    firebaseUid: doc.firebaseUid,
    mode: 'LOCAL_BOOK',
    symbol: 'ETH/USDC',
    side: doc.side,
    type: doc.type,
    price: doc.price,
    quantity: doc.quantity,
    estimatedFilledQuantity: doc.estimatedFilledQuantity,
    estimatedRestingQuantity: doc.estimatedRestingQuantity,
    estimatedCancelledRemainder: doc.estimatedCancelledRemainder,
    estimatedAvgFillPrice: doc.estimatedAvgFillPrice,
    estimatedNotionalUsd: doc.estimatedNotionalUsd,
    bookLastPrice: doc.bookLastPrice,
    correlationId: doc.correlationId,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    consumedAt: doc.consumedAt ?? null
  };
}

export function createOrderbookPreviewRepository(
  getCollection: () => Promise<OrderbookPreviewCollectionLike> = getOrderbookPreviewsCollection
) {
  return {
    async createPreview(record: OrderbookPreviewRecord): Promise<OrderbookPreviewRecord> {
      try {
        const col = await getCollection();
        const doc: OrderbookPreviewDocument = {
          ...record,
          expiresAtDate: new Date(record.expiresAt)
        };
        await col.insertOne(doc);
        return toRecord(doc);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async findPreviewById(previewId: string): Promise<OrderbookPreviewRecord | null> {
      try {
        const col = await getCollection();
        const doc = await col.findOne({ previewId });
        return doc ? toRecord(doc) : null;
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async consumePreview(
      previewId: string,
      firebaseUid: string,
      consumedAt = Date.now()
    ): Promise<OrderbookPreviewRecord | null> {
      try {
        const col = await getCollection();
        const updated = await col.findOneAndUpdate(
          { previewId, firebaseUid, consumedAt: null },
          { $set: { consumedAt } },
          { returnDocument: 'after' }
        );
        return updated ? toRecord(updated) : null;
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async unconsumePreview(previewId: string, firebaseUid: string): Promise<void> {
      try {
        const col = await getCollection();
        await col.findOneAndUpdate(
          { previewId, firebaseUid },
          { $set: { consumedAt: null } },
          { returnDocument: 'after' }
        );
      } catch {
        // Best-effort rollback
      }
    }
  };
}

const defaultRepo = createOrderbookPreviewRepository();

export const createOrderbookPreview = defaultRepo.createPreview;
export const findOrderbookPreviewById = defaultRepo.findPreviewById;
export const consumeOrderbookPreview = defaultRepo.consumePreview;
export const unconsumeOrderbookPreview = defaultRepo.unconsumePreview;
