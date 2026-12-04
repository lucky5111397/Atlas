import { NextRequest, NextResponse } from 'next/server';
import {
  findCryptoAsset,
  getBackpackFeedSymbol,
  isBackpackSupportedSymbol
} from '@/lib/cryptoAssets';
import { requireServerFirebaseAuth } from '@/lib/verifyServerAuth';

type DepthPair = [string, string];

function normalizeDepth(
  rawBids: unknown[],
  rawAsks: unknown[]
): { bids: DepthPair[]; asks: DepthPair[] } {
  const toValid = (arr: unknown[]): DepthPair[] =>
    arr.filter(
      (item): item is DepthPair =>
        Array.isArray(item) &&
        item.length >= 2 &&
        Number.isFinite(parseFloat(String(item[0]))) &&
        Number.isFinite(parseFloat(String(item[1]))) &&
        parseFloat(String(item[1])) > 0
    );

  // Backpack returns bids ascending (lowest first); always sort bids DESC and asks ASC before slicing.
  const bids = toValid(rawBids)
    .sort((a, b) => parseFloat(b[0]) - parseFloat(a[0]))
    .slice(0, 60);
  const asks = toValid(rawAsks)
    .sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]))
    .slice(0, 60);

  return { bids, asks };
}

export async function GET(req: NextRequest) {
  const authError = await requireServerFirebaseAuth(req);
  if (authError) return authError;
  const searchParams = req.nextUrl.searchParams;
  const symbol = searchParams.get('symbol') || 'ETH_USDC';
  const cleanSymbol = symbol.replace('BINANCE:', '').replace('USDT', '_USDC').toUpperCase();
  const asset = findCryptoAsset(cleanSymbol);
  const feedSymbol = getBackpackFeedSymbol(asset);

  // 1. Try Backpack API depth for natively supported spot & perp markets
  if (isBackpackSupportedSymbol(feedSymbol)) {
    try {
      const bpParams = new URLSearchParams({ symbol: feedSymbol });
      const res = await fetch(`https://api.backpack.exchange/api/v1/depth?${bpParams.toString()}`, {
        headers: { 'User-Agent': 'Atlas-Client/1.0' },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000)
      });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.bids) && Array.isArray(data.asks) && data.bids.length > 0) {
          return NextResponse.json({
            ...normalizeDepth(data.bids, data.asks),
            source: 'backpack',
            feedSymbol
          });
        }
      }
    } catch {}
  }

  // 2. Fallback to Binance Spot depth if Backpack unavailable
  try {
    const binanceParams = new URLSearchParams({ symbol: `${asset.id}USDT`, limit: '50' });
    const bRes = await fetch(`https://api.binance.com/api/v3/depth?${binanceParams.toString()}`, {
      headers: { 'User-Agent': 'Atlas-Client/1.0' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });
    if (bRes.ok) {
      const bData = await bRes.json();
      if (bData && Array.isArray(bData.bids) && Array.isArray(bData.asks) && bData.bids.length > 0) {
        return NextResponse.json({
          ...normalizeDepth(bData.bids, bData.asks),
          source: 'binance',
          feedSymbol
        });
      }
    }
  } catch {}

  // 3. Fallback synthetic depth levels if offline
  const mid = asset.defaultPrice;
  const step = mid * 0.0006;
  const decimals = mid < 0.2 ? 5 : mid < 1 ? 4 : mid < 100 ? 3 : 2;
  const bids: DepthPair[] = [];
  const asks: DepthPair[] = [];

  for (let i = 1; i <= 15; i++) {
    const bidPrice = (mid - i * step).toFixed(decimals);
    const askPrice = (mid + i * step).toFixed(decimals);
    const bidQty = (0.4 + ((i * 7) % 10) * 0.25).toFixed(4);
    const askQty = (0.4 + ((i * 5) % 10) * 0.25).toFixed(4);
    bids.push([bidPrice, bidQty]);
    asks.push([askPrice, askQty]);
  }

  return NextResponse.json({ bids, asks, source: 'fallback', feedSymbol });
}
