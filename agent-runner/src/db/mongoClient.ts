import { MongoClient, type Collection, type Db, type Document } from 'mongodb';

export interface UserProfileDocument {
  firebaseUid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export class StorageUnavailableError extends Error {
  constructor(message = 'Profile storage is temporarily unavailable') {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export class ForbiddenError extends Error {
  constructor(message = 'Forbidden: you do not own this resource') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

let clientPromise: Promise<MongoClient> | null = null;
const indexPromises = new Map<string, Promise<void>>();

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

/**
 * Connects and reuses a single MongoClient instance across all requests.
 */
async function getMongoClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new StorageUnavailableError('MongoDB connection string is not configured');
  }

  if (!clientPromise) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000
    });
    clientPromise = client.connect().catch((err) => {
      clientPromise = null;
      indexPromises.clear();
      throw new StorageUnavailableError(
        `Unable to reach MongoDB Atlas: ${(err as Error).message}`
      );
    });
  }

  return clientPromise;
}

export async function getMongoDatabase(): Promise<Db> {
  const client = await getMongoClient();
  const dbName = process.env.MONGODB_DB_NAME?.trim() || 'atlas';
  return client.db(dbName);
}

/**
 * Returns a typed collection and creates its indexes once per active MongoDB connection.
 */
export async function getIndexedCollection<T extends Document>(
  name: string,
  ensureIndexes: (collection: Collection<T>) => Promise<void>
): Promise<Collection<T>> {
  const db = await getMongoDatabase();
  const collection = db.collection<T>(name);

  if (!indexPromises.has(name)) {
    const promise = ensureIndexes(collection).catch((err) => {
      indexPromises.delete(name);
      throw new StorageUnavailableError(
        `Failed to ensure ${name} indexes: ${(err as Error).message}`
      );
    });
    indexPromises.set(name, promise);
  }

  await indexPromises.get(name)!;
  return collection;
}

/**
 * Returns the users collection and ensures a unique index on firebaseUid once per connection.
 */
export async function getUsersCollection(): Promise<Collection<UserProfileDocument>> {
  return getIndexedCollection<UserProfileDocument>('users', async (col) => {
    await col.createIndex({ firebaseUid: 1 }, { unique: true });
  });
}
