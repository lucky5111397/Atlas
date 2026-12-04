export interface BackpackTicker {
  symbol: string;
  firstPrice: string;
  lastPrice: string;
  high: string;
  low: string;
  volume: string;
  quoteVolume: string;
  priceChange: string;
  priceChangePercent: string;
  trades: string;
}

export interface BackpackDepth {
  asks: [string, string][];
  bids: [string, string][];
}

export interface BackpackKline {
  start: string;
  end: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  quoteVolume: string;
  trades: string;
}

export interface BackpackTrade {
  id: number;
  price: string;
  quantity: string;
  quoteQuantity: string;
  timestamp: number;
  isBuyerMaker: boolean;
}

const BACKPACK_API_BASE = 'https://api.backpack.exchange/api/v1';
const VALID_SYMBOL_RE = /^[A-Z0-9_]{3,20}$/;
const VALID_INTERVALS = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w']);
const REQUEST_TIMEOUT_MS = 5000;

function validateSymbol(symbol: string): string {
  const normalized = String(symbol || '').trim().toUpperCase();
  if (!VALID_SYMBOL_RE.test(normalized)) {
    throw new Error('Invalid market symbol');
  }
  return normalized;
}

function validateInterval(interval: string): string {
  const normalized = String(interval || '').trim();
  if (!VALID_INTERVALS.has(normalized)) {
    throw new Error('Invalid kline interval');
  }
  return normalized;
}

export class BackpackClient {
  /**
   * Fetch 24-hour ticker statistics for a market pair
   */
  async getTicker(symbol: string = 'ETH_USDC'): Promise<BackpackTicker> {
    const safeSymbol = validateSymbol(symbol);
    const params = new URLSearchParams({ symbol: safeSymbol });
    const res = await fetch(`${BACKPACK_API_BASE}/ticker?${params.toString()}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      throw new Error(`Backpack ticker fetch failed: ${res.statusText}`);
    }
    return res.json();
  }

  /**
   * Fetch live Level 2 order book depth
   */
  async getDepth(symbol: string = 'ETH_USDC'): Promise<BackpackDepth> {
    const safeSymbol = validateSymbol(symbol);
    const params = new URLSearchParams({ symbol: safeSymbol });
    const res = await fetch(`${BACKPACK_API_BASE}/depth?${params.toString()}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      throw new Error(`Backpack depth fetch failed: ${res.statusText}`);
    }
    return res.json();
  }

  /**
   * Fetch historical OHLC klines/candlesticks
   */
  async getKlines(
    symbol: string = 'ETH_USDC',
    interval: string = '1h',
    startTimeSeconds?: number,
    endTimeSeconds?: number
  ): Promise<BackpackKline[]> {
    const safeSymbol = validateSymbol(symbol);
    const safeInterval = validateInterval(interval);
    const now = Math.floor(Date.now() / 1000);
    const endTime = Number.isFinite(endTimeSeconds) && (endTimeSeconds as number) > 0
      ? Math.trunc(endTimeSeconds as number)
      : now;
    let span = 86400 * 3;
    if (safeInterval === '1m') span = 3600 * 12; // 12 hours (720 candles)
    else if (safeInterval === '15m') span = 86400 * 3; // 3 days (288 candles)
    else if (safeInterval === '1h') span = 86400 * 7; // 7 days (168 candles)
    else if (safeInterval === '1d') span = 86400 * 60; // 60 days (60 candles)

    const startTime = Number.isFinite(startTimeSeconds) && (startTimeSeconds as number) > 0
      ? Math.trunc(startTimeSeconds as number)
      : endTime - span;
    const params = new URLSearchParams({
      symbol: safeSymbol,
      interval: safeInterval,
      startTime: String(startTime),
      endTime: String(endTime)
    });
    const res = await fetch(`${BACKPACK_API_BASE}/klines?${params.toString()}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Backpack klines fetch failed (${res.status}): ${errText}`);
    }
    return res.json();
  }

  /**
   * Fetch recent publicly executed trades
   */
  async getTrades(symbol: string = 'ETH_USDC', limit: number = 20): Promise<BackpackTrade[]> {
    const safeSymbol = validateSymbol(symbol);
    const parsedLimit = Math.trunc(Number(limit));
    const safeLimit = Number.isFinite(parsedLimit) ? Math.min(Math.max(1, parsedLimit), 1000) : 20;
    const params = new URLSearchParams({
      symbol: safeSymbol,
      limit: String(safeLimit)
    });
    const res = await fetch(`${BACKPACK_API_BASE}/trades?${params.toString()}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      throw new Error(`Backpack trades fetch failed: ${res.statusText}`);
    }
    return res.json();
  }
}

export const backpackClient = new BackpackClient();
