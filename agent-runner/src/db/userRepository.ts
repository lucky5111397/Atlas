import type { AuthenticatedUser } from '../middleware/requireFirebaseAuth.js';
import {
  getUsersCollection,
  StorageUnavailableError,
  type UserProfileDocument
} from './mongoClient.js';

export interface UserProfile {
  firebaseUid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  createdAt: string;
  updatedAt: string;
}

function toUserProfile(doc: UserProfileDocument): UserProfile {
  return {
    firebaseUid: doc.firebaseUid,
    email: doc.email ?? null,
    displayName: doc.displayName ?? null,
    photoURL: doc.photoURL ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString()
  };
}

/**
 * Atomically inserts or updates a user's profile keyed by firebaseUid, preserving createdAt.
 */
export async function upsertUserProfile(authUser: AuthenticatedUser): Promise<UserProfile> {
  try {
    const users = await getUsersCollection();
    const now = new Date();

    const updated = await users.findOneAndUpdate(
      { firebaseUid: authUser.uid },
      {
        $set: {
          email: authUser.email,
          displayName: authUser.displayName,
          photoURL: authUser.photoURL,
          updatedAt: now
        },
        $setOnInsert: {
          firebaseUid: authUser.uid,
          createdAt: now
        }
      },
      {
        upsert: true,
        returnDocument: 'after'
      }
    );

    if (!updated) {
      throw new StorageUnavailableError('Failed to persist user profile');
    }

    return toUserProfile(updated);
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

/**
 * Fetches an authenticated user's stored profile by firebaseUid.
 */
export async function findUserProfileByUid(firebaseUid: string): Promise<UserProfile | null> {
  try {
    const users = await getUsersCollection();
    const doc = await users.findOne({ firebaseUid });
    return doc ? toUserProfile(doc) : null;
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}
