import { ValidationError } from './db/mcpTokenRepository.js';

export const BACKPACK_NATIVE_SYMBOLS = new Set<string>([
  'ETH_USDC',
  'BTC_USDC',
  'SOL_USDC',
  'SUI_USDC',
  'STRK_USDC',
  'POL_USDC',
  'RENDER_USDC',
  'LINK_USDC',
  'UNI_USDC',
  'JUP_USDC'
]);

export interface LiveQuote {
  symbol: string;
  price: number;
  priceSource: 'backpack' | 'binance';
  timestamp: number;
}

export interface QuoteOverrideInput {
  price: number;
  priceSource?: 'backpack' | 'binance';
  timestamp?: number;
}

export class QuoteUnavailableError extends Error {
  public readonly code = 'QUOTE_UNAVAILABLE' as const;
  public readonly httpStatus = 503 as const;
  public readonly symbol: string;

  constructor(symbol: string, message?: string) {
    super(message || `Live market quote unavailable for ${symbol}`);
    this.name = 'QuoteUnavailableError';
    this.symbol = symbol;
  }
}

export function normalizeQuoteSymbol(raw: string): string {
  if (typeof raw !== 'string') {
    throw new ValidationError('symbol must be a non-empty string');
  }
  const trimmed = raw.trim().toUpperCase().replace(/[\s_-]+/g, '/');
  if (!trimmed) {
    throw new ValidationError('symbol is required');
  }

  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length === 1) {
    const base = parts[0];
    if (!/^[A-Z0-9]{2,12}$/.test(base)) {
      throw new ValidationError(`Invalid market symbol: ${raw}`);
    }
    return `${base}/USDC`;
  }

  if (parts.length === 2) {
    const [base, quote] = parts;
    if (!/^[A-Z0-9]{2,12}$/.test(base) || !/^(USDC|USD)$/.test(quote)) {
      throw new ValidationError(`Unsupported market pair: ${raw}. Expected BASE/USDC.`);
    }
    return `${base}/USDC`;
  }

  throw new ValidationError(`Invalid market symbol format: ${raw}`);
}

export interface MarketQuoteServiceOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  overrideQuotes?:
    | Record<string, QuoteOverrideInput | null>
    | ((symbol: string) => QuoteOverrideInput | null | undefined | Promise<QuoteOverrideInput | null | undefined>);
}

export interface MarketQuoteService {
  getQuote(symbol: string): Promise<LiveQuote>;
  getQuotes(symbols: string[]): Promise<{
    quotes: Record<string, LiveQuote>;
    errors: Record<string, string>;
  }>;
  setTestQuoteOverride(symbol: string, override: QuoteOverrideInput | null): void;
  clearTestQuoteOverrides(): void;
}

const BACKPACK_API_BASE = 'https://api.backpack.exchange/api/v1';
const BINANCE_API_BASE = 'https://api.binance.com/api/v3';
const DEFAULT_QUOTE_TIMEOUT_MS = 5000;

export function createMarketQuoteService(
  options: MarketQuoteServiceOptions = {}
): MarketQuoteService {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : DEFAULT_QUOTE_TIMEOUT_MS;

  const mapOverrides = new Map<string, QuoteOverrideInput | null>();
  if (options.overrideQuotes && typeof options.overrideQuotes === 'object') {
    for (const [key, val] of Object.entries(options.overrideQuotes)) {
      mapOverrides.set(normalizeQuoteSymbol(key), val);
    }
  }
  const fnOverride =
    typeof options.overrideQuotes === 'function' ? options.overrideQuotes : null;

  async function fetchBackpackPrice(bpSymbol: string): Promise<number | null> {
    try {
      const res = await fetchImpl(
        `${BACKPACK_API_BASE}/ticker?symbol=${encodeURIComponent(bpSymbol)}`,
        { signal: AbortSignal.timeout(timeoutMs) }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { lastPrice?: unknown; price?: unknown };
      const parsed = Number(data?.lastPrice ?? data?.price);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  async function fetchBinanceUsdtPrice(baseUnit: string): Promise<number | null> {
    try {
      const res = await fetchImpl(
        `${BINANCE_API_BASE}/ticker/price?symbol=${encodeURIComponent(`${baseUnit}USDT`)}`,
        { signal: AbortSignal.timeout(timeoutMs) }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { price?: unknown };
      const parsed = Number(data?.price);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  async function getQuote(rawSymbol: string): Promise<LiveQuote> {
    const symbol = normalizeQuoteSymbol(rawSymbol);

    if (mapOverrides.has(symbol)) {
      const override = mapOverrides.get(symbol);
      if (!override || !Number.isFinite(override.price) || override.price <= 0) {
        throw new QuoteUnavailableError(symbol);
      }
      return {
        symbol,
        price: override.price,
        priceSource: override.priceSource ?? 'backpack',
        timestamp: override.timestamp ?? Date.now()
      };
    }

    if (fnOverride) {
      const override = await fnOverride(symbol);
      if (override === null) {
        throw new QuoteUnavailableError(symbol);
      }
      if (override !== undefined) {
        if (!Number.isFinite(override.price) || override.price <= 0) {
          throw new QuoteUnavailableError(symbol);
        }
        return {
          symbol,
          price: override.price,
          priceSource: override.priceSource ?? 'backpack',
          timestamp: override.timestamp ?? Date.now()
        };
      }
    }

    const bpSymbol = symbol.replace('/', '_');
    const baseUnit = symbol.split('/')[0];

    if (BACKPACK_NATIVE_SYMBOLS.has(bpSymbol)) {
      const bpPrice = await fetchBackpackPrice(bpSymbol);
      if (bpPrice !== null) {
        return {
          symbol,
          price: bpPrice,
          priceSource: 'backpack',
          timestamp: Date.now()
        };
      }
    }

    const binancePrice = await fetchBinanceUsdtPrice(baseUnit);
    if (binancePrice !== null) {
      return {
        symbol,
        price: binancePrice,
        priceSource: 'binance',
        timestamp: Date.now()
      };
    }

    throw new QuoteUnavailableError(
      symbol,
      `Live server-side quote unavailable for ${symbol} from Backpack or Binance`
    );
  }

  return {
    getQuote,

    async getQuotes(symbols: string[]) {
      const unique = Array.from(new Set(symbols.map((s) => normalizeQuoteSymbol(s))));
      const quotes: Record<string, LiveQuote> = {};
      const errors: Record<string, string> = {};

      await Promise.all(
        unique.map(async (sym) => {
          try {
            quotes[sym] = await getQuote(sym);
          } catch (err) {
            errors[sym] = (err as Error).message || `Quote unavailable for ${sym}`;
          }
        })
      );

      return { quotes, errors };
    },

    setTestQuoteOverride(symbol: string, override: QuoteOverrideInput | null): void {
      mapOverrides.set(normalizeQuoteSymbol(symbol), override);
    },

    clearTestQuoteOverrides(): void {
      mapOverrides.clear();
    }
  };
}

export const defaultMarketQuoteService = createMarketQuoteService();
