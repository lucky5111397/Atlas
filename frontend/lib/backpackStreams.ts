import type { OrderBookEntry } from '../../shared/types/agentConfig';

export interface LiveCandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ChartTf = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

/** Merges incremental Backpack depth delta pairs into sorted Level 2 book levels. */
export function mergeDepthSide(
  current: OrderBookEntry[],
  deltas: [string, string][],
  isAsk: boolean
): OrderBookEntry[] {
  const map = new Map<number, number>();
  for (const row of current) {
    map.set(row.price, row.amount);
  }
  for (const [pStr, qStr] of deltas) {
    const price = parseFloat(pStr);
    const amount = parseFloat(qStr);
    if (!Number.isFinite(price)) continue;
    if (!Number.isFinite(amount) || amount <= 1e-8) {
      map.delete(price);
    } else {
      map.set(price, amount);
    }
  }
  const merged: OrderBookEntry[] = [];
  map.forEach((amount, price) => {
    merged.push({ price, amount, total: price * amount });
  });
  merged.sort((a, b) => (isAsk ? a.price - b.price : b.price - a.price));
  return merged.slice(0, 60);
}

/** Normalizes snapshot bid/ask string tuples into sorted OrderBookEntry arrays. */
export function normalizeSnapshotSide(arr: [string, string][], isAsk: boolean): OrderBookEntry[] {
  return arr
    .map(([p, q]) => {
      const price = parseFloat(p);
      const amount = parseFloat(q);
      return { price, amount, total: price * amount };
    })
    .filter((r) => Number.isFinite(r.price) && Number.isFinite(r.amount) && r.amount > 0)
    .sort((a, b) => (isAsk ? a.price - b.price : b.price - a.price))
    .slice(0, 60);
}

/** Patches the active candle bar on incoming trade or live ticker prints. */
export function patchLatestCandle(
  prev: LiveCandleBar[],
  tradePrice: number,
  tradeQty = 0
): LiveCandleBar[] {
  if (prev.length === 0 || !Number.isFinite(tradePrice) || tradePrice <= 0) return prev;
  const copy = [...prev];
  const last = copy[copy.length - 1];
  copy[copy.length - 1] = {
    ...last,
    close: tradePrice,
    high: Math.max(last.high, tradePrice),
    low: Math.min(last.low, tradePrice),
    volume: last.volume + (Number.isFinite(tradeQty) ? Math.max(0, tradeQty) : 0)
  };
  return copy;
}

export interface ParsedBackpackTickerPayload {
  lastPrice: number;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  quoteVolume24h?: number;
  priceChange?: number;
  priceChangePercent?: number;
  trades?: number;
}

/** Extracts normalized 24h ticker stats from a Backpack WS `ticker.<sym>` frame. */
export function parseBackpackTickerFrame(
  d: Record<string, unknown>
): ParsedBackpackTickerPayload | null {
  const nextPrice = parseFloat(String(d.c ?? ''));
  if (!Number.isFinite(nextPrice) || nextPrice <= 0) return null;

  const open = parseFloat(String(d.o ?? ''));
  const high = parseFloat(String(d.h ?? ''));
  const low = parseFloat(String(d.l ?? ''));
  const vol = parseFloat(String(d.v ?? ''));
  const quoteVol = parseFloat(String(d.V ?? ''));
  const trades = parseInt(String(d.n ?? ''), 10);

  const validOpen = Number.isFinite(open) && open > 0 ? open : nextPrice;
  const priceChange = nextPrice - validOpen;
  const priceChangePercent = validOpen > 0 ? (priceChange / validOpen) * 100 : 0;

  return {
    lastPrice: nextPrice,
    high24h: Number.isFinite(high) && high > 0 ? high : undefined,
    low24h: Number.isFinite(low) && low > 0 ? low : undefined,
    volume24h: Number.isFinite(vol) ? vol : undefined,
    quoteVolume24h: Number.isFinite(quoteVol) ? quoteVol : undefined,
    priceChange,
    priceChangePercent,
    trades: Number.isFinite(trades) ? trades : undefined
  };
}
