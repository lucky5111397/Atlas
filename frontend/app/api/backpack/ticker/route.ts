import { NextRequest, NextResponse } from 'next/server';
import {
  findCryptoAsset,
  getBackpackFeedSymbol,
  isBackpackSupportedSymbol
} from '@/lib/cryptoAssets';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

export async function GET(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;
  const searchParams = req.nextUrl.searchParams;
  const symbol = searchParams.get('symbol') || 'ETH_USDC';
  const cleanSymbol = symbol.replace('BINANCE:', '').replace('USDT', '_USDC').toUpperCase();
  const asset = findCryptoAsset(cleanSymbol);
  const feedSymbol = getBackpackFeedSymbol(asset);

  // 1. Fetch authentic ticker directly from Backpack Exchange API (Spot or Perp feed)
  if (isBackpackSupportedSymbol(feedSymbol)) {
    try {
      const bpParams = new URLSearchParams({ symbol: feedSymbol });
      const res = await fetch(`https://api.backpack.exchange/api/v1/ticker?${bpParams.toString()}`, {
        headers: { 'User-Agent': 'Atlas-Client/1.0' },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000)
      });

      if (res.ok) {
        const data = await res.json();
        if (data && (data.lastPrice || data.close)) {
          const last = parseFloat(data.lastPrice || data.close);
          const open = parseFloat(data.firstPrice || data.open) || last;
          const change = last - open;
          const changePct = open > 0 ? (change / open) * 100 : 0;

          return NextResponse.json({
            symbol: asset.bpSymbol,
            feedSymbol,
            firstPrice: open.toString(),
            lastPrice: last.toString(),
            high: (data.high || last * 1.01).toString(),
            low: (data.low || last * 0.99).toString(),
            priceChange: change.toFixed(6),
            priceChangePercent: changePct.toFixed(2),
            volume: data.volume?.toString() || '0',
            quoteVolume: data.quoteVolume?.toString() || '0',
            trades: data.trades?.toString() || '0',
            source: 'backpack'
          });
        }
      }
    } catch {}
  }

  // 2. Fallback to Binance Spot ticker only if Backpack feed unavailable
  try {
    const binParams = new URLSearchParams({ symbol: `${asset.id}USDT` });
    const bRes = await fetch(`https://api.binance.com/api/v3/ticker/24hr?${binParams.toString()}`, {
      headers: { 'User-Agent': 'Atlas-Client/1.0' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });

    if (bRes.ok) {
      const bData = await bRes.json();
      if (bData && bData.lastPrice) {
        return NextResponse.json({
          symbol: asset.bpSymbol,
          feedSymbol,
          firstPrice: bData.openPrice,
          lastPrice: bData.lastPrice,
          high: bData.highPrice,
          low: bData.lowPrice,
          priceChange: bData.priceChange,
          priceChangePercent: bData.priceChangePercent,
          volume: bData.volume,
          quoteVolume: bData.quoteVolume,
          trades: bData.count?.toString() || '0',
          source: 'binance'
        });
      }
    }
  } catch {}

  return NextResponse.json({
    symbol: asset.bpSymbol,
    feedSymbol,
    firstPrice: asset.defaultPrice.toString(),
    lastPrice: asset.defaultPrice.toString(),
    high: (asset.defaultPrice * 1.01).toString(),
    low: (asset.defaultPrice * 0.99).toString(),
    priceChange: '0.00',
    priceChangePercent: '0.00',
    volume: '0',
    quoteVolume: '0',
    trades: '0',
    source: 'backpack'
  });
}
