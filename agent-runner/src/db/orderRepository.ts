import type { Order } from '../orderbook/types.js';
import {
  ForbiddenError,
  getIndexedCollection,
  StorageUnavailableError
} from './mongoClient.js';

export interface OrderDocument extends Order {
  firebaseUid: string;
  createdAt: Date;
  updatedAt: Date;
}

async function getOrdersCollection() {
  return getIndexedCollection<OrderDocument>('orders', async (col) => {
    await col.createIndex({ id: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, timestamp: -1 });
  });
}

function toOrder(doc: OrderDocument): Order {
  return {
    id: doc.id,
    userId: doc.userId,
    symbol: doc.symbol,
    side: doc.side,
    type: doc.type,
    price: doc.price,
    quantity: doc.quantity,
    filledQuantity: doc.filledQuantity,
    remainingQuantity: doc.remainingQuantity,
    status: doc.status,
    timestamp: doc.timestamp
  };
}

/**
 * Persists a user-owned order to MongoDB Atlas, preserving createdAt on updates.
 */
export async function saveUserOrder(firebaseUid: string, order: Order): Promise<Order> {
  try {
    const col = await getOrdersCollection();
    const existing = await col.findOne({ id: order.id });
    if (existing && existing.firebaseUid !== firebaseUid) {
      throw new ForbiddenError('Forbidden: order belongs to another user');
    }

    const now = new Date();
    const updated = await col.findOneAndUpdate(
      { id: order.id, firebaseUid },
      {
        $set: {
          userId: firebaseUid,
          symbol: order.symbol,
          side: order.side,
          type: order.type,
          price: order.price,
          quantity: order.quantity,
          filledQuantity: order.filledQuantity,
          remainingQuantity: order.remainingQuantity,
          status: order.status,
          timestamp: order.timestamp,
          updatedAt: now
        },
        $setOnInsert: {
          id: order.id,
          firebaseUid,
          createdAt: now
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    if (!updated) {
      throw new StorageUnavailableError('Failed to persist order');
    }
    return toOrder(updated);
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function updateExistingOrderState(order: Order): Promise<void> {
  try {
    const col = await getOrdersCollection();
    await col.updateOne(
      { id: order.id },
      {
        $set: {
          filledQuantity: order.filledQuantity,
          remainingQuantity: order.remainingQuantity,
          status: order.status,
          updatedAt: new Date()
        }
      }
    );
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function listOpenOrdersByUid(firebaseUid: string): Promise<Order[]> {
  try {
    const col = await getOrdersCollection();
    const docs = await col
      .find({
        firebaseUid,
        status: { $in: ['OPEN', 'PARTIALLY_FILLED'] }
      })
      .sort({ timestamp: -1 })
      .toArray();
    return docs.map(toOrder);
  } catch (err) {
    if (err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}

export async function cancelOrderForUser(
  firebaseUid: string,
  orderId: string
): Promise<'CANCELLED' | 'NOT_FOUND'> {
  try {
    const col = await getOrdersCollection();
    const doc = await col.findOne({ id: orderId });
    if (!doc) return 'NOT_FOUND';
    if (doc.firebaseUid !== firebaseUid) {
      throw new ForbiddenError('Forbidden: order belongs to another user');
    }
    if (doc.status === 'FILLED' || doc.status === 'CANCELLED') {
      return 'NOT_FOUND';
    }
    await col.updateOne(
      { id: orderId, firebaseUid },
      { $set: { status: 'CANCELLED', updatedAt: new Date() } }
    );
    return 'CANCELLED';
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
    throw new StorageUnavailableError((err as Error).message);
  }
}
