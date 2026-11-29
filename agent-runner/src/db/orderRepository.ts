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

export interface OrderCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<OrderDocument | null>;
  find(filter: Record<string, unknown>): {
    sort(sort: Record<string, 1 | -1>): {
      toArray(): Promise<OrderDocument[]>;
    };
    toArray(): Promise<OrderDocument[]>;
  };
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { upsert?: boolean; returnDocument?: 'after' | 'before' }
  ): Promise<OrderDocument | null>;
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ): Promise<unknown>;
}

async function getOrdersCollection() {
  return getIndexedCollection<OrderDocument>('orders', async (col) => {
    await col.createIndex({ id: 1 }, { unique: true });
    await col.createIndex({ firebaseUid: 1, timestamp: -1 });
    await col.createIndex({ type: 1, status: 1, timestamp: 1 });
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
    timestamp: doc.timestamp,
    ...(doc.unfilledCancelledQuantity !== undefined
      ? { unfilledCancelledQuantity: doc.unfilledCancelledQuantity }
      : {}),
    ...(doc.finalizedReason ? { finalizedReason: doc.finalizedReason } : {})
  };
}

export function createOrderRepository(
  getCollection: () => Promise<OrderCollectionLike> = getOrdersCollection
) {
  /**
   * Persists a user-owned order to MongoDB Atlas, preserving createdAt on updates.
   */
  async function saveUserOrder(firebaseUid: string, order: Order): Promise<Order> {
    try {
      const col = await getCollection();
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
            ...(order.unfilledCancelledQuantity !== undefined
              ? { unfilledCancelledQuantity: order.unfilledCancelledQuantity }
              : {}),
            ...(order.finalizedReason ? { finalizedReason: order.finalizedReason } : {}),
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

  async function updateExistingOrderState(order: Order): Promise<void> {
    try {
      const col = await getCollection();
      await col.updateOne(
        { id: order.id },
        {
          $set: {
            filledQuantity: order.filledQuantity,
            remainingQuantity: order.remainingQuantity,
            status: order.status,
            ...(order.unfilledCancelledQuantity !== undefined
              ? { unfilledCancelledQuantity: order.unfilledCancelledQuantity }
              : {}),
            ...(order.finalizedReason ? { finalizedReason: order.finalizedReason } : {}),
            updatedAt: new Date()
          }
        }
      );
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function listOpenOrdersByUid(firebaseUid: string): Promise<Order[]> {
    try {
      const col = await getCollection();
      const docs = await col
        .find({
          firebaseUid,
          type: 'LIMIT',
          status: { $in: ['OPEN', 'PARTIALLY_FILLED'] },
          remainingQuantity: { $gt: 0 }
        })
        .sort({ timestamp: -1 })
        .toArray();
      return docs.map(toOrder);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function listAllOrdersByUid(firebaseUid: string): Promise<Order[]> {
    try {
      const col = await getCollection();
      const docs = await col.find({ firebaseUid }).sort({ timestamp: -1 }).toArray();
      return docs.map(toOrder);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function listAllRestingLimitOrders(): Promise<Order[]> {
    try {
      const col = await getCollection();
      const docs = await col
        .find({
          type: 'LIMIT',
          status: { $in: ['OPEN', 'PARTIALLY_FILLED'] },
          remainingQuantity: { $gt: 0 }
        })
        .sort({ timestamp: 1 })
        .toArray();
      return docs.map(toOrder);
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function findOrderById(orderId: string): Promise<OrderDocument | null> {
    try {
      const col = await getCollection();
      return await col.findOne({ id: orderId });
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  async function cancelOrderForUser(
    firebaseUid: string,
    orderId: string
  ): Promise<'CANCELLED' | 'NOT_FOUND'> {
    try {
      const col = await getCollection();
      const doc = await col.findOne({ id: orderId });
      if (!doc) return 'NOT_FOUND';
      if (doc.firebaseUid !== firebaseUid) {
        throw new ForbiddenError('Forbidden: order belongs to another user');
      }
      if (
        doc.type === 'MARKET' ||
        doc.status === 'FILLED' ||
        doc.status === 'CANCELLED' ||
        doc.remainingQuantity <= 0
      ) {
        return 'NOT_FOUND';
      }
      await col.updateOne(
        { id: orderId, firebaseUid },
        { $set: { status: 'CANCELLED', remainingQuantity: 0, updatedAt: new Date() } }
      );
      return 'CANCELLED';
    } catch (err) {
      if (err instanceof ForbiddenError || err instanceof StorageUnavailableError) throw err;
      throw new StorageUnavailableError((err as Error).message);
    }
  }

  return {
    saveUserOrder,
    updateExistingOrderState,
    listOpenOrdersByUid,
    listAllOrdersByUid,
    listAllRestingLimitOrders,
    findOrderById,
    cancelOrderForUser
  };
}

const defaultRepo = createOrderRepository();

export const saveUserOrder = defaultRepo.saveUserOrder;
export const updateExistingOrderState = defaultRepo.updateExistingOrderState;
export const listOpenOrdersByUid = defaultRepo.listOpenOrdersByUid;
export const listAllOrdersByUid = defaultRepo.listAllOrdersByUid;
export const listAllRestingLimitOrders = defaultRepo.listAllRestingLimitOrders;
export const findOrderById = defaultRepo.findOrderById;
export const cancelOrderForUser = defaultRepo.cancelOrderForUser;
