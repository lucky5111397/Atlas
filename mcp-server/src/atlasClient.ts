export interface AtlasStrategySummary {
  id: string;
  name: string;
  assetPair: string;
  action: 'BUY' | 'SELL';
  tradeAmount: number;
  active: boolean;
  trigger: {
    asset: string;
    type: 'PRICE_BELOW' | 'PRICE_ABOVE';
    targetPrice: number;
  };
  spendingCap: {
    maxTotalSpend: number;
    maxPerTradeSpend: number;
    currentTotalSpend?: number;
  };
  approvalThreshold: {
    thresholdAmount: number;
  };
  vaultAddress?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface AtlasOpenOrderSummary {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET';
  price: number;
  quantity: number;
  filledQuantity: number;
  remainingQuantity: number;
  status: string;
  timestamp: number;
}

export interface AtlasClientConfig {
  apiUrl: string;
  token: string;
  timeoutMs?: number;
}

export class AtlasApiClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(config: AtlasClientConfig) {
    const trimmedUrl = config.apiUrl.trim().replace(/\/+$/, '');
    if (!trimmedUrl) {
      throw new Error('ATLAS_API_URL is required');
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmedUrl);
    } catch {
      throw new Error(`Invalid ATLAS_API_URL: ${trimmedUrl}`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported ATLAS_API_URL protocol: ${parsed.protocol}`);
    }

    const trimmedToken = config.token.trim();
    if (!trimmedToken) {
      throw new Error('ATLAS_MCP_TOKEN is required');
    }

    this.baseUrl = trimmedUrl;
    this.token = trimmedToken;
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  private async getJson<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const serverErr =
        typeof body.error === 'string' && body.error.trim()
          ? body.error.trim()
          : res.statusText || 'Request failed';
      throw new Error(`Atlas API returned HTTP ${res.status}: ${serverErr}`);
    }

    return body as T;
  }

  async listMyStrategies(): Promise<AtlasStrategySummary[]> {
    const data = await this.getJson<{ strategies?: AtlasStrategySummary[] }>('/api/strategies');
    return Array.isArray(data.strategies) ? data.strategies : [];
  }

  async listMyOpenOrders(): Promise<AtlasOpenOrderSummary[]> {
    const data = await this.getJson<{ orders?: AtlasOpenOrderSummary[] }>('/api/orderbook/orders');
    return Array.isArray(data.orders) ? data.orders : [];
  }
}

export function createAtlasClientFromEnv(
  env: NodeJS.ProcessEnv = process.env
): AtlasApiClient {
  const apiUrl = env.ATLAS_API_URL?.trim() || 'http://localhost:3001';
  const token = env.ATLAS_MCP_TOKEN?.trim() || '';
  return new AtlasApiClient({ apiUrl, token });
}
