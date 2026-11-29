import type { Order } from './types.js';
import type { MatchingEngine } from './matchingEngine.js';
import { listAllRestingLimitOrders } from '../db/orderRepository.js';

/**
 * Hydrates resting OPEN / PARTIALLY_FILLED LIMIT orders from storage into the MatchingEngine.
 * Returns the count of orders restored into the in-memory book.
 */
export async function hydrateOpenOrders(
  matchingEngine: MatchingEngine,
  listOrders: () => Promise<Order[]> = listAllRestingLimitOrders
): Promise<number> {
  const restingOrders = await listOrders();
  let hydratedCount = 0;
  for (const order of restingOrders) {
    if (matchingEngine.hydrateRestingOrder(order)) {
      hydratedCount++;
    }
  }
  return hydratedCount;
}
