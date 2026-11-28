import type { AgentConfig, TriggerType } from '../../shared/types/agentConfig';
import { CRYPTO_ASSETS, findCryptoAsset, type CryptoAsset } from './cryptoAssets';

export interface ParsedPromptStrategy {
  asset: CryptoAsset;
  config: AgentConfig;
  summary: string;
  explicitTokenFound: boolean;
  explicitPriceFound: boolean;
}

function getDefaultQtyForPrice(price: number): number {
  if (price >= 10000) return 0.02;
  if (price >= 500) return 0.4;
  if (price >= 20) return 1.0;
  if (price >= 1) return 10;
  return 50;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectAssetFromPrompt(prompt: string, fallbackAsset: CryptoAsset): {
  asset: CryptoAsset;
  explicit: boolean;
} {
  const lower = prompt.toLowerCase();

  for (const asset of CRYPTO_ASSETS) {
    const unitPattern = new RegExp(`\\b${escapeRegExp(asset.unit.toLowerCase())}\\b`, 'i');
    const namePattern = new RegExp(`\\b${escapeRegExp(asset.name.toLowerCase())}\\b`, 'i');
    if (unitPattern.test(lower) || namePattern.test(lower)) {
      return { asset, explicit: true };
    }
  }

  return { asset: fallbackAsset, explicit: false };
}

/**
 * Parses natural-language trading instructions (e.g. "Buy 2 SOL at $71",
 * "Sell 0.5 ETH when price rises above 2600") into a complete AgentConfig.
 */
export function parseNaturalLanguageStrategy(
  rawPrompt: string,
  fallbackAsset: CryptoAsset,
  livePriceMap: Record<string, number>,
  existingConfig?: AgentConfig | null
): ParsedPromptStrategy {
  const prompt = rawPrompt.trim();
  const lower = prompt.toLowerCase();

  const { asset, explicit: explicitTokenFound } = detectAssetFromPrompt(prompt, fallbackAsset);
  const pair = `${asset.unit}/USDC`;
  const marketPrice = livePriceMap[asset.bpSymbol] || asset.defaultPrice;

  // Action detection
  const sellMatch = /\b(sell|short|exit|close|dump|bech|becho|take profit|tp)\b/i.test(lower);
  const buyMatch = /\b(buy|long|accumulate|purchase|dip|kharid|kharido|le|lo)\b/i.test(lower);
  const action: 'BUY' | 'SELL' = sellMatch && !buyMatch ? 'SELL' : 'BUY';

  // Detect explicit USD spend first so "$2500 of ETH" isn't treated as a target price
  let usdSpend: number | null = null;
  const usdSpendPatterns: RegExp[] = [
    /(?:\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)|(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:dollars?|usd|usdc|usdt))\s+(?:worth\s+)?(?:of|in|into|on)\b/i,
    /\b(?:spend|invest|put|allocate|use)\s+\$?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i,
    /\b(?:buy|sell|long|short)\s+\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b(?!\s*(?:at|@|below|under|above|over))/i
  ];
  for (const rx of usdSpendPatterns) {
    const m = prompt.match(rx);
    const raw = m?.[1] || m?.[2];
    if (raw) {
      const usdAmt = parseFloat(raw.replace(/,/g, ''));
      if (Number.isFinite(usdAmt) && usdAmt > 0) {
        usdSpend = usdAmt;
        break;
      }
    }
  }

  // Target price detection (matches "@ 71", "at $71", "below 71", "71 dollars", "71$", "$71")
  let targetPrice: number | null = null;
  const pricePatterns: RegExp[] = [
    /(?:@|at|below|under|above|over|<=|>=|<|>|drops to|rises to|hits|reach|price)\s*\$?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\$?/i,
    /(\d+(?:,\d{3})*(?:\.\d+)?)\s*\$(?!\s*(?:worth\s+)?(?:of|in|into|on)\b)/i
  ];
  if (usdSpend === null) {
    pricePatterns.push(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
    pricePatterns.push(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:dollars?|usd|usdc|usdt)\b/i);
  }
  for (const rx of pricePatterns) {
    const m = prompt.match(rx);
    if (m && m[1]) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0) {
        targetPrice = val;
        break;
      }
    }
  }

  // Fallback: if no explicit price keyword, use live market price when spending USD or current reference
  const explicitPriceFound = targetPrice !== null;
  const resolvedPrice =
    targetPrice ??
    Number(
      marketPrice.toFixed(marketPrice >= 100 ? 2 : marketPrice >= 1 ? 2 : 4)
    );

  // Trigger direction
  const mentionsBelow = /\b(below|under|drop|drops|dip|dips|fall|falls|neeche)\b|<=/i.test(lower);
  const mentionsAbove = /\b(above|over|rise|rises|breakout|pump|upar)\b|>=/i.test(lower);
  let triggerType: TriggerType = 'PRICE_BELOW';
  if (mentionsAbove && !mentionsBelow) {
    triggerType = 'PRICE_ABOVE';
  } else if (mentionsBelow && !mentionsAbove) {
    triggerType = 'PRICE_BELOW';
  } else if (action === 'SELL') {
    triggerType = resolvedPrice >= marketPrice ? 'PRICE_ABOVE' : 'PRICE_BELOW';
  } else {
    triggerType = resolvedPrice > marketPrice * 1.01 ? 'PRICE_ABOVE' : 'PRICE_BELOW';
  }

  // Trade quantity detection: "<qty> SOL", "buy <qty>", or "$2500 of ETH"
  let tradeAmount: number | null = null;
  const unitTokenRx = new RegExp(
    `(\\d+(?:\\.\\d+)?)\\s*(?:${escapeRegExp(asset.unit)}|${escapeRegExp(asset.name)})\\b`,
    'i'
  );
  const unitQtyMatch = prompt.match(unitTokenRx);
  if (unitQtyMatch && unitQtyMatch[1]) {
    const q = parseFloat(unitQtyMatch[1]);
    if (Number.isFinite(q) && q > 0) tradeAmount = q;
  }

  if (tradeAmount === null && usdSpend !== null && resolvedPrice > 0) {
    tradeAmount = Number((usdSpend / resolvedPrice).toFixed(4));
  }

  if (tradeAmount === null) {
    const actionQtyMatch = prompt.match(
      /\b(?:buy|sell|long|short|order|size|amount)\s+(\d+(?:\.\d+)?)\b(?!\s*(?:dollars?|usd|usdc|usdt|\$))/i
    );
    if (actionQtyMatch && actionQtyMatch[1]) {
      const q = parseFloat(actionQtyMatch[1]);
      if (Number.isFinite(q) && q > 0 && q !== targetPrice) {
        tradeAmount = q;
      }
    }
  }

  const resolvedAmount = tradeAmount ?? getDefaultQtyForPrice(resolvedPrice);

  // Optional cap overrides from text
  const maxPerTradeMatch = prompt.match(/max\s*(?:per\s*trade|single)?\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const maxTotalMatch = prompt.match(/(?:total|budget)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const approvalMatch = prompt.match(/(?:approv(?:al|e)\s*(?:above|over|>)?)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);

  const parsedPerTrade = maxPerTradeMatch ? parseFloat(maxPerTradeMatch[1]) : NaN;
  const parsedTotal = maxTotalMatch ? parseFloat(maxTotalMatch[1]) : NaN;
  const parsedApproval = approvalMatch ? parseFloat(approvalMatch[1]) : NaN;

  const maxPerTradeSpend =
    Number.isFinite(parsedPerTrade) && parsedPerTrade >= resolvedAmount
      ? parsedPerTrade
      : Number((resolvedAmount * 2).toFixed(4));
  const maxTotalSpend =
    Number.isFinite(parsedTotal) && parsedTotal >= maxPerTradeSpend
      ? parsedTotal
      : Number((maxPerTradeSpend * 4).toFixed(4));
  const thresholdAmount =
    Number.isFinite(parsedApproval) && parsedApproval >= 0
      ? parsedApproval
      : Number((resolvedAmount * 1.5).toFixed(4));

  const name = `${asset.unit} ${action === 'BUY' ? 'Buy' : 'Sell'} ${
    triggerType === 'PRICE_BELOW' ? '<=' : '>='
  } $${resolvedPrice}`;

  const config: AgentConfig = {
    id: existingConfig?.id || `strategy-${asset.unit.toLowerCase()}`,
    name,
    assetPair: pair,
    trigger: {
      asset: pair,
      type: triggerType,
      targetPrice: resolvedPrice
    },
    spendingCap: {
      maxTotalSpend,
      maxPerTradeSpend,
      currentTotalSpend: existingConfig?.spendingCap?.currentTotalSpend ?? 0
    },
    approvalThreshold: {
      thresholdAmount
    },
    action,
    tradeAmount: resolvedAmount,
    active: true,
    vaultAddress: existingConfig?.vaultAddress ?? ''
  };

  const summary = `${action} ${resolvedAmount} ${asset.unit} when ${pair} ${
    triggerType === 'PRICE_BELOW' ? '<=' : '>='
  } $${resolvedPrice}`;

  return {
    asset: findCryptoAsset(asset.bpSymbol),
    config,
    summary,
    explicitTokenFound,
    explicitPriceFound
  };
}
