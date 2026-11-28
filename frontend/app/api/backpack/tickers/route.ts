import { NextRequest, NextResponse } from 'next/server';
import { CRYPTO_ASSETS } from '@/lib/cryptoAssets';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export interface NormalizedTickerRow {
  bpSymbol: string;
  lastPrice: number;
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

  // 1. Backpack Exchange bulk tickers (priceChangePercent is returned by Backpack as ratio, e.g. -0.0094 = -0.94%)
  try {
    const bpRes = await fetch('https://api.backpack.exchange/api/v1/tickers', {
      headers: { 'User-Agent': 'Atlas-Client/1.0' },
      cache: 'no-store'
    });
    if (bpRes.ok) {
      const rows = await bpRes.json();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const matched = CRYPTO_ASSETS.find((a) => a.bpSymbol === r.symbol);
          if (!matched) continue;
          const lastPrice = parseFloat(r.lastPrice);
          const firstPrice = parseFloat(r.firstPrice);
          if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

          const pct =
            Number.isFinite(firstPrice) && firstPrice > 0
              ? ((lastPrice - firstPrice) / firstPrice) * 100
              : (parseFloat(r.priceChangePercent) || 0) * 100;

          bySymbol[matched.bpSymbol] = {
            bpSymbol: matched.bpSymbol,
            lastPrice,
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

  // 2. Supplement any assets not listed on Backpack (AVAX, HBAR, ARB, OP) via Binance 24hr tickers
  const missingAssets = CRYPTO_ASSETS.filter((a) => !bySymbol[a.bpSymbol]);
  if (missingAssets.length > 0) {
    try {
      const syms = missingAssets.map((a) => `${a.unit}USDT`);
      const binRes = await fetch(
        `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`,
        {
          headers: { 'User-Agent': 'Atlas-Client/1.0' },
          cache: 'no-store'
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

            // Binance priceChangePercent is already in percentage units (e.g. "-0.94" = -0.94%)
            const pct = parseFloat(row.priceChangePercent) || 0;
            bySymbol[matched.bpSymbol] = {
              bpSymbol: matched.bpSymbol,
              lastPrice,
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
