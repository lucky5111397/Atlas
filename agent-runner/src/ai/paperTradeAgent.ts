import {
  AmdTokenLabError,
  createAmdTokenLabClient,
  type AmdTokenLabClient
} from './amdTokenLabClient.js';
import { extractJsonFromCompletion } from './strategyDraft.js';

export interface PaperTradeIntent {
  action: 'BUY' | 'SELL';
  symbol: string; // e.g. 'SOL/USDC'
  orderMode: 'MARKET' | 'LIMIT';
  quantity: number;
  targetPrice: number;
  triggerType: 'PRICE_BELOW' | 'PRICE_ABOVE';
  reasoning: string;
  modelUsed: string;
}

const SUPPORTED_PAIRS: Record<string, string> = {
  ETH: 'ETH/USDC',
  ETHEREUM: 'ETH/USDC',
  BTC: 'BTC/USDC',
  BITCOIN: 'BTC/USDC',
  SOL: 'SOL/USDC',
  SOLANA: 'SOL/USDC',
  SUI: 'SUI/USDC',
  AVAX: 'AVAX/USDC',
  AVALANCHE: 'AVAX/USDC',
  HBAR: 'HBAR/USDC',
  HEDERA: 'HBAR/USDC',
  ARB: 'ARB/USDC',
  ARBITRUM: 'ARB/USDC',
  OP: 'OP/USDC',
  OPTIMISM: 'OP/USDC',
  STRK: 'STRK/USDC',
  STARKNET: 'STRK/USDC',
  POL: 'POL/USDC',
  POLYGON: 'POL/USDC',
  RENDER: 'RENDER/USDC',
  LINK: 'LINK/USDC',
  CHAINLINK: 'LINK/USDC',
  UNI: 'UNI/USDC',
  UNISWAP: 'UNI/USDC',
  JUP: 'JUP/USDC',
  JUPITER: 'JUP/USDC'
};

function defaultQtyForPrice(price: number): number {
  if (price >= 10000) return 0.05;
  if (price >= 500) return 0.5;
  if (price >= 20) return 5;
  if (price >= 1) return 25;
  return 100;
}

function deterministicFallbackParse(
  prompt: string,
  activeSymbol: string,
  marketPrices: Record<string, number>
): PaperTradeIntent {
  const lower = prompt.toLowerCase();
  let pair = activeSymbol.toUpperCase().replace('_', '/');
  for (const [tokenKey, mappedPair] of Object.entries(SUPPORTED_PAIRS)) {
    const rx = new RegExp(`\\b${tokenKey.toLowerCase()}\\b`, 'i');
    if (rx.test(lower)) {
      pair = mappedPair;
      break;
    }
  }
  const unit = pair.split('/')[0];
  const livePrice =
    marketPrices[pair] ||
    marketPrices[`${unit}_USDC`] ||
    marketPrices[unit] ||
    100;

  const isSell = /\b(sell|short|exit|bech|becho|take profit)\b/i.test(lower);
  const isBuy = /\b(buy|long|accumulate|purchase|kharid|le)\b/i.test(lower);
  const action: 'BUY' | 'SELL' = isSell && !isBuy ? 'SELL' : 'BUY';

  let parsedPrice: number | null = null;
  const priceRxList = [
    /(?:@|at|below|under|above|over|<=|>=|drops to|rises to|price)\s*\$?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i,
    /\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i,
    /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:dollars?|usd|usdc|usdt)\b/i
  ];
  for (const rx of priceRxList) {
    const m = prompt.match(rx);
    if (m?.[1]) {
      const p = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(p) && p > 0) {
        parsedPrice = p;
        break;
      }
    }
  }

  let qty: number | null = null;
  const unitQtyMatch = prompt.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}\\b`, 'i'));
  if (unitQtyMatch?.[1]) {
    const q = parseFloat(unitQtyMatch[1]);
    if (Number.isFinite(q) && q > 0) qty = q;
  }
  if (qty === null) {
    const usdWorthMatch = prompt.match(
      /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:dollars?|usd|usdc)\s+(?:worth\s+)?(?:of\s+)?/i
    );
    if (usdWorthMatch?.[1] && !/at\s+\$?\s*\d+/i.test(usdWorthMatch[0])) {
      const usdVal = parseFloat(usdWorthMatch[1].replace(/,/g, ''));
      const refP = parsedPrice || livePrice;
      if (Number.isFinite(usdVal) && usdVal > 0 && refP > 0) {
        qty = Number((usdVal / refP).toFixed(4));
      }
    }
  }
  if (qty === null) {
    const actionQty = prompt.match(
      /\b(?:buy|sell|long|short)\s+(\d+(?:\.\d+)?)\b(?!\s*(?:dollars?|usd|usdc|usdt))/i
    );
    if (actionQty?.[1]) {
      const q = parseFloat(actionQty[1]);
      if (Number.isFinite(q) && q > 0 && q !== parsedPrice) qty = q;
    }
  }

  const resolvedQty = qty ?? defaultQtyForPrice(livePrice);
  const mentionsLimit = parsedPrice !== null && !/\bmarket\b|\bnow\b|\bimmediately\b/i.test(lower);
  const targetPrice = parsedPrice ?? livePrice;

  const mentionsAbove = /\b(above|over|rises|breakout|>=)\b/i.test(lower);
  const mentionsBelow = /\b(below|under|drops|dip|<=)\b/i.test(lower);
  const triggerType: 'PRICE_BELOW' | 'PRICE_ABOVE' =
    mentionsAbove && !mentionsBelow
      ? 'PRICE_ABOVE'
      : mentionsBelow && !mentionsAbove
      ? 'PRICE_BELOW'
      : action === 'SELL' && targetPrice >= livePrice
      ? 'PRICE_ABOVE'
      : 'PRICE_BELOW';

  const isImmediatelyExecutable =
    !mentionsLimit ||
    (triggerType === 'PRICE_BELOW' && livePrice <= targetPrice * 1.002) ||
    (triggerType === 'PRICE_ABOVE' && livePrice >= targetPrice * 0.998);

  return {
    action,
    symbol: pair,
    orderMode: isImmediatelyExecutable ? 'MARKET' : 'LIMIT',
    quantity: resolvedQty,
    targetPrice: isImmediatelyExecutable ? livePrice : targetPrice,
    triggerType,
    reasoning: isImmediatelyExecutable
      ? `Executing ${action} ${resolvedQty} ${unit} at live market $${livePrice}.`
      : `Arming conditional ${action} ${resolvedQty} ${unit} trigger at $${targetPrice} (current $${livePrice}).`,
    modelUsed: 'Atlas-Rule-Fallback'
  };
}

export async function interpretPaperTradeWithAi(
  params: {
    prompt: string;
    activeSymbol: string;
    marketPrices: Record<string, number>;
    cashBalanceUsd: number;
    openPositionsSummary: string;
  },
  client: AmdTokenLabClient = createAmdTokenLabClient()
): Promise<PaperTradeIntent> {
  const cleanPrompt = params.prompt.trim();
  if (!cleanPrompt) {
    throw new AmdTokenLabError('INVALID_INPUT', 400, 'Instruction prompt cannot be empty.');
  }

  const priceLines = Object.entries(params.marketPrices)
    .slice(0, 16)
    .map(([sym, p]) => `${sym}: $${p}`)
    .join(', ');

  const systemPrompt = `You are the Atlas AI Paper Trading Agent running on ${client.model}.
Your job is to convert the user's natural language trade command (English or Hinglish) into a single structured paper order JSON object using real-time prices.

Current Live Market Prices: ${priceLines}
Default Active Pair: ${params.activeSymbol}
User Paper Cash Available: $${params.cashBalanceUsd.toFixed(2)} USD
Open Paper Positions: ${params.openPositionsSummary || 'None'}

Supported pairs: ETH/USDC, BTC/USDC, SOL/USDC, SUI/USDC, AVAX/USDC, HBAR/USDC, ARB/USDC, OP/USDC, STRK/USDC, POL/USDC, RENDER/USDC, LINK/USDC, UNI/USDC, JUP/USDC.

Rules:
1. Extract "action": "BUY" or "SELL".
2. Extract "symbol": one of the supported pairs above (e.g. "SOL/USDC").
3. Extract "quantity": positive number of base tokens. If the user specifies a USD spend (e.g. "$1000 of SOL"), divide by targetPrice/livePrice. If quantity is omitted (e.g. "buy sol at 71"), pick a sensible position size within the $100,000 paper balance (e.g. 10 SOL, 1 ETH, 0.05 BTC).
4. Determine "orderMode":
   - Use "MARKET" if the user asks to buy/sell now/at market, OR if no target price is given, OR if the user's target price is already met by current live market price (e.g. "buy sol at 71" when SOL live price is <= 71, or "sell sol at 70" when live price is >= 70).
   - Use "LIMIT" ONLY if the user specifies a target price that has NOT been reached yet (e.g. "buy sol when it drops to 65" when SOL is 70).
5. Set "targetPrice": for MARKET orders, use the exact live market price of that symbol; for LIMIT orders, use the user's target price.
6. Set "triggerType": "PRICE_BELOW" (for buying dips / drops <= target) or "PRICE_ABOVE" (for breakouts / taking profit >= target).
7. Set "reasoning": 1 crisp sentence explaining the trade and paper USD impact.
8. Return ONLY raw JSON (no markdown fences):
{
  "action": "BUY" | "SELL",
  "symbol": "SOL/USDC",
  "orderMode": "MARKET" | "LIMIT",
  "quantity": number,
  "targetPrice": number,
  "triggerType": "PRICE_BELOW" | "PRICE_ABOVE",
  "reasoning": "..."
}`;

  if (!client.isConfigured()) {
    return deterministicFallbackParse(cleanPrompt, params.activeSymbol, params.marketPrices);
  }

  try {
    const raw = await client.createChatCompletion([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: cleanPrompt }
    ]);
    const parsed = extractJsonFromCompletion(raw) as Record<string, unknown>;

    const rawSym = String(parsed.symbol || params.activeSymbol).toUpperCase().replace('_', '/');
    const unit = rawSym.split('/')[0];
    const resolvedPair = SUPPORTED_PAIRS[unit] || (rawSym.includes('/') ? rawSym : params.activeSymbol);
    const livePrice =
      params.marketPrices[resolvedPair] ||
      params.marketPrices[`${unit}_USDC`] ||
      params.marketPrices[unit] ||
      100;

    const action: 'BUY' | 'SELL' = parsed.action === 'SELL' ? 'SELL' : 'BUY';
    const quantity = Number(parsed.quantity);
    const targetPrice = Number(parsed.targetPrice);
    const orderMode: 'MARKET' | 'LIMIT' = parsed.orderMode === 'LIMIT' ? 'LIMIT' : 'MARKET';
    const triggerType: 'PRICE_BELOW' | 'PRICE_ABOVE' =
      parsed.triggerType === 'PRICE_ABOVE' ? 'PRICE_ABOVE' : 'PRICE_BELOW';

    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(targetPrice) || targetPrice <= 0) {
      return deterministicFallbackParse(cleanPrompt, params.activeSymbol, params.marketPrices);
    }

    return {
      action,
      symbol: resolvedPair,
      orderMode,
      quantity: Number(quantity.toFixed(4)),
      targetPrice: orderMode === 'MARKET' ? livePrice : targetPrice,
      triggerType,
      reasoning:
        typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
          ? parsed.reasoning.trim()
          : `${client.model} parsed ${action} ${quantity} ${unit}.`,
      modelUsed: client.model
    };
  } catch (err) {
    console.warn('[ai-paper-agent] Falling back to deterministic parser:', (err as Error).message);
    return deterministicFallbackParse(cleanPrompt, params.activeSymbol, params.marketPrices);
  }
}
