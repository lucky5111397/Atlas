import { NextRequest, NextResponse } from 'next/server';
import {
  findCryptoAsset,
  getBackpackFeedSymbol,
  isBackpackSupportedSymbol
} from '@/lib/cryptoAssets';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export interface NormalizedKlineBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const VALID_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w']);

// Keep spans strictly within Backpack API range limits (especially 1m!)
const INTERVAL_SPAN_SECONDS: Record<string, number> = {
  '1m': 60 * 180,
  '5m': 300 * 180,
  '15m': 900 * 180,
  '1h': 3600 * 168,
  '4h': 14400 * 180,
  '1d': 86400 * 180,
  '1w': 86400 * 7 * 104
};

function parseStartTimeSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  const str = String(raw || '').trim();
  if (!str) return NaN;
  const iso = str.includes('T')
    ? str.endsWith('Z')
      ? str
      : `${str}Z`
    : `${str.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

function finalizeCandles(bars: NormalizedKlineBar[]): NormalizedKlineBar[] {
  const byTime = new Map<number, NormalizedKlineBar>();
  for (const bar of bars) {
    if (
      Number.isFinite(bar.time) &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close) &&
      bar.open > 0 &&
      bar.close > 0
    ) {
      byTime.set(bar.time, bar);
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export async function GET(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;

  const searchParams = req.nextUrl.searchParams;
  const rawSymbol = searchParams.get('symbol') || 'ETH_USDC';
  const rawInterval = searchParams.get('interval') || '1d';
  const interval = VALID_INTERVALS.has(rawInterval) ? rawInterval : '1d';
  const cleanSymbol = rawSymbol.replace('BINANCE:', '').replace('USDT', '_USDC').toUpperCase();
  const asset = findCryptoAsset(cleanSymbol);
  const feedSymbol = getBackpackFeedSymbol(asset);

  const now = Math.floor(Date.now() / 1000);
  const span = INTERVAL_SPAN_SECONDS[interval] || 86400 * 180;
  const startTime = now - span;

  // 1. Backpack API klines for native spot & perp markets
  if (isBackpackSupportedSymbol(feedSymbol)) {
    try {
      const bpParams = new URLSearchParams({
        symbol: feedSymbol,
        interval,
        startTime: String(startTime),
        endTime: String(now)
      });
      const bpRes = await fetch(
        `https://api.backpack.exchange/api/v1/klines?${bpParams.toString()}`,
        {
          headers: { 'User-Agent': 'Atlas-Client/1.0' },
          cache: 'no-store',
          signal: AbortSignal.timeout(5000)
        }
      );
      if (bpRes.ok) {
        const raw = await bpRes.json();
        if (Array.isArray(raw) && raw.length > 0) {
          const candles = finalizeCandles(
            raw.map((k: Record<string, unknown>) => ({
              time: parseStartTimeSeconds(k.start),
              open: parseFloat(String(k.open)),
              high: parseFloat(String(k.high)),
              low: parseFloat(String(k.low)),
              close: parseFloat(String(k.close)),
              volume: parseFloat(String(k.volume || '0'))
            }))
          );
          if (candles.length > 0) {
            return NextResponse.json({ candles, source: 'backpack', feedSymbol });
          }
        }
      }
    } catch {}
  }

  // 2. Binance Spot klines fallback
  try {
    const binParams = new URLSearchParams({
      symbol: `${asset.id}USDT`,
      interval,
      limit: '180'
    });
    const binRes = await fetch(
      `https://api.binance.com/api/v3/klines?${binParams.toString()}`,
      {
        headers: { 'User-Agent': 'Atlas-Client/1.0' },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000)
      }
    );
    if (binRes.ok) {
      const raw = await binRes.json();
      if (Array.isArray(raw) && raw.length > 0) {
        const candles = finalizeCandles(
          raw.map((k: unknown[]) => ({
            time: Math.floor(Number(k[0]) / 1000),
            open: parseFloat(String(k[1])),
            high: parseFloat(String(k[2])),
            low: parseFloat(String(k[3])),
            close: parseFloat(String(k[4])),
            volume: parseFloat(String(k[5] || '0'))
          }))
        );
        if (candles.length > 0) {
          return NextResponse.json({ candles, source: 'binance', feedSymbol });
        }
      }
    }
  } catch {}

  return NextResponse.json({ candles: [], source: 'none', feedSymbol });
}
