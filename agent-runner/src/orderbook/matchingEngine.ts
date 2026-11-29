import { EventEmitter } from 'node:events';
import type {
  Order,
  OrderSide,
  OrderType,
  TradeFill,
  OrderBookLevel,
  MarketDepth,
  CreateOrderParams,
  OrderPreviewEstimation
} from './types.js';

export const SUPPORTED_LOCAL_BOOK_SYMBOL = 'ETH/USDC';

export class LocalBookValidationError extends Error {
  public readonly code: string;
  constructor(message: string, code = 'LOCAL_BOOK_VALIDATION_ERROR') {
    super(message);
    this.name = 'LocalBookValidationError';
    this.code = code;
  }
}

export function normalizeLocalBookSymbol(raw?: string): string {
  if (!raw || !raw.trim()) {
    return SUPPORTED_LOCAL_BOOK_SYMBOL;
  }
  const normalized = raw.trim().toUpperCase().replace(/[\s_-]+/g, '/');
  if (normalized === 'ETH') return SUPPORTED_LOCAL_BOOK_SYMBOL;
  return normalized;
}

export class MatchingEngine extends EventEmitter {
  public symbol: string;
  private bids: Map<number, Order[]> = new Map(); // price -> FIFO orders
  private asks: Map<number, Order[]> = new Map(); // price -> FIFO orders
  private orders: Map<string, Order> = new Map();
  private trades: TradeFill[] = [];
  private lastPrice: number;
  private orderCounter = 1;
  private tradeCounter = 1;

  constructor(symbol = SUPPORTED_LOCAL_BOOK_SYMBOL, initialPrice = 3045.0) {
    super();
    this.symbol = normalizeLocalBookSymbol(symbol);
    this.lastPrice = initialPrice;
    this.seedLiquidity(initialPrice);
  }

  public getLastPrice(): number {
    return this.lastPrice;
  }

  public setLastPrice(price: number): void {
    this.lastPrice = price;
  }

  public getRecentTrades(limit = 50): TradeFill[] {
    return this.trades.slice(-limit).reverse();
  }

  public getOrderById(orderId: string): Order | undefined {
    const order = this.orders.get(orderId);
    return order ? { ...order } : undefined;
  }

  public assertSupportedSymbol(rawSymbol?: string): string {
    const normalized = normalizeLocalBookSymbol(rawSymbol);
    if (normalized !== this.symbol) {
      throw new LocalBookValidationError(
        `Local order book supports only ${this.symbol} (received ${rawSymbol}).`,
        'UNSUPPORTED_LOCAL_BOOK_SYMBOL'
      );
    }
    return normalized;
  }

  public previewOrder(params: {
    symbol?: string;
    side: OrderSide;
    type?: OrderType;
    price?: number;
    quantity: number;
  }): OrderPreviewEstimation {
    const symbol = this.assertSupportedSymbol(params.symbol);
    const side = params.side;
    if (side !== 'BUY' && side !== 'SELL') {
      throw new LocalBookValidationError('Order side must be BUY or SELL');
    }
    const type: OrderType = params.type || 'LIMIT';
    if (type !== 'LIMIT' && type !== 'MARKET') {
      throw new LocalBookValidationError('Order type must be LIMIT or MARKET');
    }
    const quantity = Number(params.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new LocalBookValidationError('Quantity must be greater than 0');
    }

    let price = params.price !== undefined ? Number(params.price) : this.lastPrice;
    if (type === 'LIMIT' && (!Number.isFinite(price) || price <= 0)) {
      throw new LocalBookValidationError('Price must be greater than 0 for limit orders');
    }
    if (type === 'MARKET' && (!Number.isFinite(price) || price <= 0)) {
      price = this.lastPrice;
    }

    const roundedPrice = Number(price.toFixed(2));
    const roundedQty = Number(quantity.toFixed(4));
    if (roundedQty <= 0) {
      throw new LocalBookValidationError('Quantity too small after 4-decimal rounding');
    }

    const isBuy = side === 'BUY';
    const counterBook = isBuy ? this.asks : this.bids;
    const sortedPrices = Array.from(counterBook.keys()).sort((a, b) => (isBuy ? a - b : b - a));

    let remaining = roundedQty;
    let filled = 0;
    let totalCost = 0;
    let fillsCount = 0;

    for (const levelPrice of sortedPrices) {
      if (remaining <= 0) break;
      if (type === 'LIMIT') {
        if (isBuy && levelPrice > roundedPrice) break;
        if (!isBuy && levelPrice < roundedPrice) break;
      }

      const levelOrders = counterBook.get(levelPrice) || [];
      for (const maker of levelOrders) {
        if (remaining <= 0) break;
        if (maker.remainingQuantity <= 0) continue;
        const matchQty = Number(Math.min(remaining, maker.remainingQuantity).toFixed(4));
        if (matchQty <= 0) continue;
        filled = Number((filled + matchQty).toFixed(4));
        remaining = Number(Math.max(0, remaining - matchQty).toFixed(4));
        totalCost += matchQty * levelPrice;
        fillsCount++;
      }
    }

    const avgFillPrice = filled > 0 ? Number((totalCost / filled).toFixed(4)) : null;
    const estimatedRestingQuantity = type === 'LIMIT' ? remaining : 0;
    const estimatedCancelledRemainder = type === 'MARKET' ? remaining : 0;
    const estimatedNotionalUsd =
      filled > 0
        ? Number(totalCost.toFixed(4))
        : Number((roundedQty * roundedPrice).toFixed(4));

    return {
      symbol,
      side,
      type,
      price: roundedPrice,
      quantity: roundedQty,
      estimatedFilledQuantity: filled,
      estimatedRestingQuantity,
      estimatedCancelledRemainder,
      estimatedAvgFillPrice: avgFillPrice,
      estimatedNotionalUsd,
      estimatedFillsCount: fillsCount,
      wouldCrossBook: fillsCount > 0,
      bookLastPrice: this.lastPrice
    };
  }

  public createOrder(params: CreateOrderParams): { order: Order; fills: TradeFill[] } {
    const symbol = this.assertSupportedSymbol(params.symbol);
    const side = params.side;
    if (side !== 'BUY' && side !== 'SELL') {
      throw new LocalBookValidationError('Order side must be BUY or SELL');
    }
    const type: OrderType = params.type || 'LIMIT';
    if (type !== 'LIMIT' && type !== 'MARKET') {
      throw new LocalBookValidationError('Order type must be LIMIT or MARKET');
    }
    const quantity = Number(params.quantity);
    let price = params.price !== undefined ? Number(params.price) : this.lastPrice;

    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new LocalBookValidationError('Quantity must be greater than 0');
    }
    if (type === 'LIMIT' && (!Number.isFinite(price) || price <= 0)) {
      throw new LocalBookValidationError('Price must be greater than 0 for limit orders');
    }
    if (!Number.isFinite(price) || price <= 0) {
      price = this.lastPrice;
    }

    price = Number(price.toFixed(2));
    const roundedQty = Number(quantity.toFixed(4));
    if (roundedQty <= 0) {
      throw new LocalBookValidationError('Quantity too small after 4-decimal rounding');
    }

    const orderId = `ord-${Date.now()}-${this.orderCounter++}`;
    const order: Order = {
      id: orderId,
      userId: params.userId || 'trader-1',
      symbol,
      side,
      type,
      price,
      quantity: roundedQty,
      filledQuantity: 0,
      remainingQuantity: roundedQty,
      status: 'OPEN',
      timestamp: Date.now()
    };

    const fills = this.matchOrder(order);

    if (order.remainingQuantity > 0 && order.type === 'LIMIT') {
      this.addOrderToBook(order);
    } else if (order.remainingQuantity === 0) {
      order.status = 'FILLED';
    } else if (order.type === 'MARKET') {
      // Unfilled MARKET remainder is finalized/cancelled immediately and never rests in the book
      order.unfilledCancelledQuantity = order.remainingQuantity;
      order.remainingQuantity = 0;
      order.finalizedReason = 'UNFILLED_MARKET_REMAINDER_CANCELLED';
      order.status = order.filledQuantity > 0 ? 'PARTIALLY_FILLED' : 'CANCELLED';
    }

    this.orders.set(order.id, order);

    this.emit('orderCreated', order);
    if (fills.length > 0) {
      this.emit('trades', fills);
      this.emit('depth', this.getDepth(10));
    }

    return { order, fills };
  }

  /**
   * Restores a persisted resting LIMIT order into the in-memory book on startup without matching.
   */
  public hydrateRestingOrder(order: Order): boolean {
    if (order.type !== 'LIMIT') return false;
    if (order.status !== 'OPEN' && order.status !== 'PARTIALLY_FILLED') return false;
    if (!Number.isFinite(order.remainingQuantity) || order.remainingQuantity <= 0) return false;
    if (normalizeLocalBookSymbol(order.symbol) !== this.symbol) return false;
    if (this.orders.has(order.id)) return false;

    const hydrated: Order = {
      ...order,
      symbol: this.symbol,
      price: Number(Number(order.price).toFixed(2)),
      quantity: Number(Number(order.quantity).toFixed(4)),
      filledQuantity: Number(Number(order.filledQuantity).toFixed(4)),
      remainingQuantity: Number(Number(order.remainingQuantity).toFixed(4))
    };

    this.orders.set(hydrated.id, hydrated);
    const book = hydrated.side === 'BUY' ? this.bids : this.asks;
    if (!book.has(hydrated.price)) {
      book.set(hydrated.price, []);
    }
    book.get(hydrated.price)!.push(hydrated);
    return true;
  }

  private matchOrder(takerOrder: Order): TradeFill[] {
    const fills: TradeFill[] = [];
    const isBuy = takerOrder.side === 'BUY';

    while (takerOrder.remainingQuantity > 0) {
      const bestPrice = isBuy ? this.getLowestAskPrice() : this.getHighestBidPrice();
      if (bestPrice === null) break;

      if (takerOrder.type === 'LIMIT') {
        if (isBuy && bestPrice > takerOrder.price) break;
        if (!isBuy && bestPrice < takerOrder.price) break;
      }

      const book = isBuy ? this.asks : this.bids;
      const levelOrders = book.get(bestPrice);
      if (!levelOrders || levelOrders.length === 0) {
        book.delete(bestPrice);
        continue;
      }

      const makerOrder = levelOrders[0];
      const matchQty = Number(
        Math.min(takerOrder.remainingQuantity, makerOrder.remainingQuantity).toFixed(4)
      );

      if (matchQty <= 0) break;

      const fill: TradeFill = {
        tradeId: `trd-${Date.now()}-${this.tradeCounter++}`,
        makerOrderId: makerOrder.id,
        takerOrderId: takerOrder.id,
        makerUserId: makerOrder.userId,
        takerUserId: takerOrder.userId,
        symbol: takerOrder.symbol,
        side: takerOrder.side,
        price: bestPrice,
        quantity: matchQty,
        timestamp: Date.now()
      };

      fills.push(fill);
      this.trades.push(fill);
      this.lastPrice = bestPrice;

      takerOrder.filledQuantity = Number((takerOrder.filledQuantity + matchQty).toFixed(4));
      takerOrder.remainingQuantity = Number(
        Math.max(0, takerOrder.remainingQuantity - matchQty).toFixed(4)
      );
      takerOrder.status = takerOrder.remainingQuantity === 0 ? 'FILLED' : 'PARTIALLY_FILLED';

      makerOrder.filledQuantity = Number((makerOrder.filledQuantity + matchQty).toFixed(4));
      makerOrder.remainingQuantity = Number(
        Math.max(0, makerOrder.remainingQuantity - matchQty).toFixed(4)
      );
      makerOrder.status = makerOrder.remainingQuantity === 0 ? 'FILLED' : 'PARTIALLY_FILLED';

      if (makerOrder.remainingQuantity === 0) {
        levelOrders.shift();
      }

      if (levelOrders.length === 0) {
        book.delete(bestPrice);
      }
    }

    return fills;
  }

  private addOrderToBook(order: Order): void {
    const book = order.side === 'BUY' ? this.bids : this.asks;
    if (!book.has(order.price)) {
      book.set(order.price, []);
    }
    book.get(order.price)!.push(order);
    this.emit('depth', this.getDepth(10));
  }

  public cancelOrder(orderId: string): boolean {
    const order = this.orders.get(orderId);
    if (
      !order ||
      order.type === 'MARKET' ||
      order.status === 'FILLED' ||
      order.status === 'CANCELLED' ||
      order.remainingQuantity <= 0
    ) {
      return false;
    }

    const book = order.side === 'BUY' ? this.bids : this.asks;
    const levelOrders = book.get(order.price);
    if (levelOrders) {
      const idx = levelOrders.findIndex((o) => o.id === orderId);
      if (idx !== -1) {
        levelOrders.splice(idx, 1);
        if (levelOrders.length === 0) {
          book.delete(order.price);
        }
      }
    }

    order.status = 'CANCELLED';
    order.remainingQuantity = 0;
    this.emit('orderCancelled', order);
    this.emit('depth', this.getDepth(10));
    return true;
  }

  public cancelOrderForUser(
    orderId: string,
    userId: string
  ): 'CANCELLED' | 'NOT_FOUND' | 'FORBIDDEN' {
    const order = this.orders.get(orderId);
    if (!order) {
      return 'NOT_FOUND';
    }
    if (order.userId !== userId) {
      return 'FORBIDDEN';
    }
    if (
      order.type === 'MARKET' ||
      order.status === 'FILLED' ||
      order.status === 'CANCELLED' ||
      order.remainingQuantity <= 0
    ) {
      return 'NOT_FOUND';
    }
    return this.cancelOrder(orderId) ? 'CANCELLED' : 'NOT_FOUND';
  }

  public cancelAllOrdersForUser(userId: string): Order[] {
    const openOrders = this.getOpenOrders(userId);
    const cancelled: Order[] = [];
    for (const openOrder of openOrders) {
      if (this.cancelOrder(openOrder.id)) {
        const updated = this.orders.get(openOrder.id);
        if (updated) {
          updated.finalizedReason = 'KILL_SWITCH';
          cancelled.push({ ...updated });
        }
      }
    }
    return cancelled;
  }

  public getOpenOrders(userId?: string): Order[] {
    const list: Order[] = [];
    for (const order of this.orders.values()) {
      if (
        order.type === 'LIMIT' &&
        (order.status === 'OPEN' || order.status === 'PARTIALLY_FILLED') &&
        order.remainingQuantity > 0
      ) {
        if (!userId || order.userId === userId) {
          list.push({ ...order });
        }
      }
    }
    return list.sort((a, b) => b.timestamp - a.timestamp);
  }

  public getDepth(limit = 10): MarketDepth {
    const sortedBidPrices = Array.from(this.bids.keys()).sort((a, b) => b - a);
    const bids: OrderBookLevel[] = [];
    for (const price of sortedBidPrices.slice(0, limit)) {
      const orders = this.bids.get(price) || [];
      const amount = Number(orders.reduce((sum, o) => sum + o.remainingQuantity, 0).toFixed(3));
      if (amount > 0) {
        bids.push({
          price,
          amount,
          total: Number((price * amount).toFixed(2))
        });
      }
    }

    const sortedAskPrices = Array.from(this.asks.keys()).sort((a, b) => a - b);
    const asks: OrderBookLevel[] = [];
    for (const price of sortedAskPrices.slice(0, limit)) {
      const orders = this.asks.get(price) || [];
      const amount = Number(orders.reduce((sum, o) => sum + o.remainingQuantity, 0).toFixed(3));
      if (amount > 0) {
        asks.push({
          price,
          amount,
          total: Number((price * amount).toFixed(2))
        });
      }
    }

    return {
      bids,
      asks,
      lastPrice: this.lastPrice,
      timestamp: Date.now()
    };
  }

  private getLowestAskPrice(): number | null {
    if (this.asks.size === 0) return null;
    return Math.min(...this.asks.keys());
  }

  private getHighestBidPrice(): number | null {
    if (this.bids.size === 0) return null;
    return Math.max(...this.bids.keys());
  }

  public seedLiquidity(centerPrice: number): void {
    const base = Number(centerPrice.toFixed(2));
    this.bids.clear();
    this.asks.clear();

    for (let i = 1; i <= 10; i++) {
      const price = Number((base - i * 1.5).toFixed(2));
      const quantity = Number((Math.random() * 1.5 + 0.4).toFixed(3));
      this.createOrder({
        userId: 'market-maker',
        side: 'BUY',
        type: 'LIMIT',
        price,
        quantity
      });
    }

    for (let i = 1; i <= 10; i++) {
      const price = Number((base + i * 1.5).toFixed(2));
      const quantity = Number((Math.random() * 1.5 + 0.4).toFixed(3));
      this.createOrder({
        userId: 'market-maker',
        side: 'SELL',
        type: 'LIMIT',
        price,
        quantity
      });
    }

    this.lastPrice = base;
  }
}
