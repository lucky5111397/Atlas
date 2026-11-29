import { randomBytes } from 'node:crypto';
import { getIndexedCollection, StorageUnavailableError } from './mongoClient.js';

export type IdempotencyScope = 'paper_execute' | 'orderbook_execute';

export interface IdempotencyRecord {
  id: string;
  firebaseUid: string;
  scope: IdempotencyScope;
  idempotencyKey: string;
  previewId: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  responseStatus?: number;
  responseBody?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface IdempotencyDocument extends IdempotencyRecord {
  createdAtDate: Date;
  updatedAtDate: Date;
}

export interface IdempotencyCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<IdempotencyDocument | null>;
  insertOne(doc: IdempotencyDocument): Promise<unknown>;
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { returnDocument?: 'after' | 'before' }
  ): Promise<IdempotencyDocument | null>;
  deleteOne(filter: Record<string, unknown>): Promise<unknown>;
}

export type ClaimIdempotencyResult =
  | { state: 'CLAIMED'; record: IdempotencyRecord }
  | { state: 'REPLAY'; record: IdempotencyRecord }
  | { state: 'CONFLICT'; record: IdempotencyRecord }
  | { state: 'IN_PROGRESS'; record: IdempotencyRecord };

async function getIdempotencyCollection() {
  return getIndexedCollection<IdempotencyDocument>('idempotency_records', async (col) => {
    await col.createIndex(
      { firebaseUid: 1, scope: 1, idempotencyKey: 1 },
      { unique: true }
    );
    await col.createIndex({ createdAtDate: 1 }, { expireAfterSeconds: 86_400 });
  });
}

function toRecord(doc: IdempotencyDocument): IdempotencyRecord {
  return {
    id: doc.id,
    firebaseUid: doc.firebaseUid,
    scope: doc.scope,
    idempotencyKey: doc.idempotencyKey,
    previewId: doc.previewId,
    status: doc.status,
    responseStatus: doc.responseStatus,
    responseBody: doc.responseBody,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg = String((err as { message?: unknown }).message || '');
  return code === 11000 || /duplicate key/i.test(msg);
}

export function createIdempotencyRepository(
  getCollection: () => Promise<IdempotencyCollectionLike> = getIdempotencyCollection
) {
  return {
    async claimOrLookup(
      firebaseUid: string,
      scope: IdempotencyScope,
      idempotencyKey: string,
      previewId: string
    ): Promise<ClaimIdempotencyResult> {
      try {
        const col = await getCollection();
        const existing = await col.findOne({ firebaseUid, scope, idempotencyKey });
        if (existing) {
          const rec = toRecord(existing);
          if (rec.status === 'COMPLETED') {
            if (rec.previewId !== previewId) {
              return { state: 'CONFLICT', record: rec };
            }
            return { state: 'REPLAY', record: rec };
          }
          return { state: 'IN_PROGRESS', record: rec };
        }

        const now = Date.now();
        const doc: IdempotencyDocument = {
          id: `idem_${now}_${randomBytes(6).toString('hex')}`,
          firebaseUid,
          scope,
          idempotencyKey,
          previewId,
          status: 'IN_PROGRESS',
          createdAt: now,
          updatedAt: now,
          createdAtDate: new Date(now),
          updatedAtDate: new Date(now)
        };

        try {
          await col.insertOne(doc);
          return { state: 'CLAIMED', record: toRecord(doc) };
        } catch (insertErr) {
          if (!isDuplicateKeyError(insertErr)) {
            throw insertErr;
          }
          const raced = await col.findOne({ firebaseUid, scope, idempotencyKey });
          if (!raced) {
            throw insertErr;
          }
          const rec = toRecord(raced);
          if (rec.status === 'COMPLETED') {
            return rec.previewId === previewId
              ? { state: 'REPLAY', record: rec }
              : { state: 'CONFLICT', record: rec };
          }
          return { state: 'IN_PROGRESS', record: rec };
        }
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async markCompleted(
      firebaseUid: string,
      scope: IdempotencyScope,
      idempotencyKey: string,
      responseStatus: number,
      responseBody: Record<string, unknown>
    ): Promise<void> {
      try {
        const col = await getCollection();
        const now = Date.now();
        await col.findOneAndUpdate(
          { firebaseUid, scope, idempotencyKey },
          {
            $set: {
              status: 'COMPLETED',
              responseStatus,
              responseBody,
              updatedAt: now,
              updatedAtDate: new Date(now)
            }
          },
          { returnDocument: 'after' }
        );
      } catch (err) {
        if (err instanceof StorageUnavailableError) throw err;
        throw new StorageUnavailableError((err as Error).message);
      }
    },

    async releaseClaim(
      firebaseUid: string,
      scope: IdempotencyScope,
      idempotencyKey: string
    ): Promise<void> {
      try {
        const col = await getCollection();
        await col.deleteOne({
          firebaseUid,
          scope,
          idempotencyKey,
          status: 'IN_PROGRESS'
        });
      } catch {
        // Best-effort cleanup
      }
    }
  };
}

const defaultRepo = createIdempotencyRepository();

export const claimOrLookupIdempotency = defaultRepo.claimOrLookup;
export const markIdempotencyCompleted = defaultRepo.markCompleted;
export const releaseIdempotencyClaim = defaultRepo.releaseClaim;
