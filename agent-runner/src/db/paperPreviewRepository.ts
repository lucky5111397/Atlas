import { randomBytes } from 'node:crypto';
import { getIndexedCollection, StorageUnavailableError } from './mongoClient.js';

export const PAPER_PREVIEW_TTL_MS = 60_000;

export interface PaperPreviewRecord {
  previewId: string;
  firebaseUid: string;
  mode: 'PAPER';
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET';
  quantity: number;
  price: number;
  priceSource: 'backpack' | 'binance';
  quoteTimestamp: number;
  portfolioVersionBefore: number;
  portfolioUpdatedAt: number;
  cashBalanceBeforeUsd: number;
  positionQtyBefore: number;
  correlationId: string;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
}

export interface PaperPreviewDocument extends PaperPreviewRecord {
  expiresAtDate: Date;
}

export interface PaperPreviewCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<PaperPreviewDocument | null>;
  insertOne(doc: PaperPreviewDocument): Promise<unknown>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { returnDocument?: 'after' | 'before' }
  ): Promise<PaperPreviewDocument | null>;
}

async function getPaperPreviewsCollection() {
  return getIndexedCollection<PaperPreviewDocument>('paper_previews', async (col) => {
    await col.createIndex({ previewId: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, createdAt: -1 });
    await col.createIndex({ expiresAtDate: 1 }, { expireAfterSeconds: 300 });
  });
}

function toPreviewRecord(doc: PaperPreviewDocument): PaperPreviewRecord {
  return {
    previewId: doc.previewId,
    firebaseUid: doc.firebaseUid,
    mode: 'PAPER',
    symbol: doc.symbol,
    side: doc.side,
    orderType: 'MARKET',
    quantity: doc.quantity,
    price: doc.price,
    priceSource: doc.priceSource,
    quoteTimestamp: doc.quoteTimestamp,
    portfolioVersionBefore: doc.portfolioVersionBefore,
    portfolioUpdatedAt: doc.portfolioUpdatedAt,
    cashBalanceBeforeUsd: doc.cashBalanceBeforeUsd,
    positionQtyBefore: doc.positionQtyBefore,
    correlationId: doc.correlationId,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    consumedAt: doc.consumedAt ?? null
  };
}

export function generatePreviewId(prefix = 'prv'): string {
  return `${prefix}_${Date.now()}_${randomBytes(6).toString('hex')}`;
}

export function generateCorrelationId(): string {
  return `cor_${Date.now()}_${randomBytes(6).toString('hex')}`;
}

export function createPaperPreviewRepository(
  getCollection: () => Promise<PaperPreviewCollectionLike> = getPaperPreviewsCollection
) {
  return {
    async createPreview(record: PaperPreviewRecord): Promise<PaperPreviewRecord> {
      try {
        const col = await getCollection();
        const doc: PaperPreviewDocument = {
          ...record,
          expiresAtDate: new Date(record.expiresAt)
        };
        await col.insertOne(doc);
        return toPreviewRecord(doc);
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async findPreviewById(previewId: string): Promise<PaperPreviewRecord | null> {
      try {
        const col = await getCollection();
        const doc = await col.findOne({ previewId });
        return doc ? toPreviewRecord(doc) : null;
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async consumePreview(
      previewId: string,
      firebaseUid: string,
      consumedAt = Date.now()
    ): Promise<PaperPreviewRecord | null> {
      try {
        const col = await getCollection();
        const updated = await col.findOneAndUpdate(
          { previewId, firebaseUid, consumedAt: null },
          { $set: { consumedAt } },
          { returnDocument: 'after' }
        );
        return updated ? toPreviewRecord(updated) : null;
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

const defaultRepo = createPaperPreviewRepository();

export const createPaperPreview = defaultRepo.createPreview;
export const findPaperPreviewById = defaultRepo.findPreviewById;
export const consumePaperPreview = defaultRepo.consumePreview;
export const unconsumePaperPreview = defaultRepo.unconsumePreview;
