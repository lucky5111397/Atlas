import { NextRequest, NextResponse } from 'next/server';
import { CRYPTO_ASSETS, getBackpackFeedSymbol } from '@/lib/cryptoAssets';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export interface NormalizedTickerRow {
  bpSymbol: string;
  feedSymbol: string;
  marketType: 'SPOT' | 'PERP';
  lastPrice: number;
  priceChange: number;
  priceChangePercent: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  quoteVolume24h: number;
  trades: number;
  source: 'backpack' | 'binance';
}

export async function GET(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;

  const bySymbol: Record<string, NormalizedTickerRow> = {};

  // 1. Backpack Exchange bulk tickers (covers Spot *_USDC + Perp *_USDC_PERP across all L1/L2/AI/DeFi assets)
  try {
    const bpRes = await fetch('https://api.backpack.exchange/api/v1/tickers', {
      headers: { 'User-Agent': 'Atlas-Client/1.0' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });
    if (bpRes.ok) {
      const rows = await bpRes.json();
      if (Array.isArray(rows)) {
        const assetByFeed = new Map<string, (typeof CRYPTO_ASSETS)[number]>();
        for (const a of CRYPTO_ASSETS) {
          assetByFeed.set(getBackpackFeedSymbol(a), a);
          assetByFeed.set(a.bpSymbol, a);
        }

        for (const r of rows) {
          const matched = assetByFeed.get(String(r.symbol || ''));
          if (!matched) continue;
          const lastPrice = parseFloat(r.lastPrice);
          const firstPrice = parseFloat(r.firstPrice);
          if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

          const priceChange =
            Number.isFinite(firstPrice) && firstPrice > 0
              ? lastPrice - firstPrice
              : parseFloat(r.priceChange) || 0;
          const pct =
            Number.isFinite(firstPrice) && firstPrice > 0
              ? (priceChange / firstPrice) * 100
              : (parseFloat(r.priceChangePercent) || 0) * 100;

          bySymbol[matched.bpSymbol] = {
            bpSymbol: matched.bpSymbol,
            feedSymbol: String(r.symbol),
            marketType: String(r.symbol).endsWith('_PERP') ? 'PERP' : 'SPOT',
            lastPrice,
            priceChange,
            priceChangePercent: pct,
            high24h: parseFloat(r.high) || lastPrice,
            low24h: parseFloat(r.low) || lastPrice,
            volume24h: parseFloat(r.volume) || 0,
            quoteVolume24h: parseFloat(r.quoteVolume) || 0,
            trades: parseInt(r.trades, 10) || 0,
            source: 'backpack'
          };
        }
      }
    }
  } catch {}

  // 2. Supplement any asset unavailable on Backpack via Binance 24hr tickers
  const missingAssets = CRYPTO_ASSETS.filter((a) => !bySymbol[a.bpSymbol]);
  if (missingAssets.length > 0) {
    try {
      const syms = missingAssets.map((a) => `${a.unit}USDT`);
      const binRes = await fetch(
        `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`,
        {
          headers: { 'User-Agent': 'Atlas-Client/1.0' },
          cache: 'no-store',
          signal: AbortSignal.timeout(5000)
        }
      );
      if (binRes.ok) {
        const rows = await binRes.json();
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const unit = typeof row.symbol === 'string' ? row.symbol.replace(/USDT$/, '') : '';
            const matched = missingAssets.find((a) => a.unit === unit);
            if (!matched) continue;
            const lastPrice = parseFloat(row.lastPrice);
            if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

            const pct = parseFloat(row.priceChangePercent) || 0;
            bySymbol[matched.bpSymbol] = {
              bpSymbol: matched.bpSymbol,
              feedSymbol: getBackpackFeedSymbol(matched),
              marketType: 'SPOT',
              lastPrice,
              priceChange: parseFloat(row.priceChange) || 0,
              priceChangePercent: pct,
              high24h: parseFloat(row.highPrice) || lastPrice,
              low24h: parseFloat(row.lowPrice) || lastPrice,
              volume24h: parseFloat(row.volume) || 0,
              quoteVolume24h: parseFloat(row.quoteVolume) || 0,
              trades: parseInt(row.count, 10) || 0,
              source: 'binance'
            };
          }
        }
      }
    } catch {}
  }

  return NextResponse.json({ tickers: bySymbol });
}
