export interface AtlasStrategyTrigger {
  asset: string;
  type: 'PRICE_BELOW' | 'PRICE_ABOVE';
  targetPrice: number;
}

export interface AtlasStrategySpendingCap {
  maxTotalSpend: number;
  maxPerTradeSpend: number;
  currentTotalSpend?: number;
}

export interface AtlasStrategyApprovalThreshold {
  thresholdAmount: number;
}

export interface AtlasStrategySummary {
  id: string;
  name: string;
  assetPair: string;
  action: 'BUY' | 'SELL';
  tradeAmount: number;
  active: boolean;
  executionMode?: 'PAPER' | 'VAULT';
  vaultAddress?: string;
  trigger: AtlasStrategyTrigger;
  spendingCap: AtlasStrategySpendingCap;
  approvalThreshold: AtlasStrategyApprovalThreshold;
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

export interface AtlasMarketQuote {
  symbol: string;
  price: number;
  priceSource: 'backpack' | 'binance' | string;
  timestamp: number;
  [key: string]: unknown;
}

export interface PreviewPaperOrderInput {
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType?: 'MARKET' | 'LIMIT';
  quantity?: number;
  closePosition?: boolean;
}

export interface ExecuteByPreviewInput {
  previewId: string;
  idempotencyKey: string;
}

export interface SaveStrategyInput {
  id?: string;
  name?: string;
  assetPair?: string;
  action?: 'BUY' | 'SELL';
  tradeAmount?: number;
  trigger?: {
    asset?: string;
    type: 'PRICE_BELOW' | 'PRICE_ABOVE';
    targetPrice: number;
  };
  spendingCap?: {
    maxTotalSpend: number;
    maxPerTradeSpend: number;
    currentTotalSpend?: number;
  };
  approvalThreshold?: {
    thresholdAmount: number;
  };
  active?: boolean;
}

export interface PreviewLocalBookOrderInput {
  symbol?: string;
  side: 'BUY' | 'SELL';
  type?: 'LIMIT' | 'MARKET';
  price?: number;
  quantity: number;
}

export interface ListTradeEventsFilters {
  status?: string;
  outcome?: string;
  mode?: string;
  symbol?: string;
  since?: string | number;
  until?: string | number;
  tradeId?: string;
  orderId?: string;
  correlationId?: string;
  cursor?: string;
  limit?: number;
}

export interface AtlasClientConfig {
  apiUrl: string;
  token: string;
  timeoutMs?: number;
}

export class AtlasApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AtlasApiError';
    this.status = status;
    this.code =
      typeof body.code === 'string' && body.code.trim() ? body.code.trim() : undefined;
    this.body = body;
  }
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

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json'
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    const parsedBody = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const serverErr =
        typeof parsedBody.error === 'string' && parsedBody.error.trim()
          ? parsedBody.error.trim()
          : res.statusText || 'Request failed';
      throw new AtlasApiError(
        res.status,
        `Atlas API returned HTTP ${res.status}: ${serverErr}`,
        parsedBody
      );
    }

    return parsedBody as T;
  }

  private getJson<T>(path: string): Promise<T> {
    return this.requestJson<T>('GET', path);
  }

  private postJson<T>(path: string, body: unknown): Promise<T> {
    return this.requestJson<T>('POST', path, body);
  }

  private deleteJson<T>(path: string): Promise<T> {
    return this.requestJson<T>('DELETE', path);
  }

  async listMyStrategies(): Promise<AtlasStrategySummary[]> {
    const data = await this.getJson<{ strategies?: AtlasStrategySummary[] }>('/api/strategies');
    return Array.isArray(data.strategies) ? data.strategies : [];
  }

  async listMyOpenOrders(): Promise<AtlasOpenOrderSummary[]> {
    const data = await this.getJson<{ orders?: AtlasOpenOrderSummary[] }>('/api/orderbook/orders');
    return Array.isArray(data.orders) ? data.orders : [];
  }

  async getMyPaperPortfolio(): Promise<Record<string, unknown>> {
    return this.getJson<Record<string, unknown>>('/api/paper/portfolio');
  }

  async getMarketQuote(symbol: string): Promise<AtlasMarketQuote> {
    const query = new URLSearchParams({ symbol: symbol.trim() });
    return this.getJson<AtlasMarketQuote>(`/api/market/quote?${query.toString()}`);
  }

  async previewPaperOrder(input: PreviewPaperOrderInput): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>('/api/paper/preview', input);
  }

  async executePaperOrder(input: ExecuteByPreviewInput): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>('/api/paper/execute', input);
  }

  async getMyStrategy(idOrName: string): Promise<Record<string, unknown>> {
    return this.getJson<Record<string, unknown>>(
      `/api/strategies/${encodeURIComponent(idOrName.trim())}`
    );
  }

  async draftStrategy(prompt: string): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>('/api/ai/strategy-draft', { prompt });
  }

  async saveMyStrategy(input: SaveStrategyInput): Promise<Record<string, unknown>> {
    const assetPair = input.assetPair?.trim() || 'ETH/USDC';
    const trigger = input.trigger
      ? {
          ...input.trigger,
          asset: input.trigger.asset?.trim() || assetPair
        }
      : undefined;

    return this.postJson<Record<string, unknown>>('/api/strategies', {
      ...input,
      ...(input.assetPair !== undefined || trigger ? { assetPair } : {}),
      ...(trigger ? { trigger } : {}),
      executionMode: 'PAPER',
      active: input.active === true
    });
  }

  async pauseMyStrategy(idOrName: string): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>(
      `/api/strategies/${encodeURIComponent(idOrName.trim())}/pause`,
      {}
    );
  }

  async resumeMyStrategy(idOrName: string): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>(
      `/api/strategies/${encodeURIComponent(idOrName.trim())}/resume`,
      {}
    );
  }

  async deleteMyStrategy(idOrName: string): Promise<Record<string, unknown>> {
    return this.deleteJson<Record<string, unknown>>(
      `/api/strategies/${encodeURIComponent(idOrName.trim())}`
    );
  }

  async getLocalBookDepth(symbol?: string): Promise<Record<string, unknown>> {
    const trimmed = symbol?.trim();
    const path = trimmed
      ? `/api/orderbook?${new URLSearchParams({ symbol: trimmed }).toString()}`
      : '/api/orderbook';
    return this.getJson<Record<string, unknown>>(path);
  }

  async previewLocalBookOrder(input: PreviewLocalBookOrderInput): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>('/api/orderbook/preview', input);
  }

  async executeLocalBookOrder(input: ExecuteByPreviewInput): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>('/api/orderbook/execute', input);
  }

  async cancelLocalBookOrder(orderId: string): Promise<Record<string, unknown>> {
    return this.postJson<Record<string, unknown>>('/api/orderbook/cancel', {
      orderId: orderId.trim()
    });
  }

  async listMyTradeEvents(filters: ListTradeEventsFilters = {}): Promise<Record<string, unknown>> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value === undefined || value === null || value === '') continue;
      params.set(key, String(value));
    }
    const qs = params.toString();
    return this.getJson<Record<string, unknown>>(qs ? `/api/audit/events?${qs}` : '/api/audit/events');
  }

  async getTradeAuditTrail(id: string): Promise<Record<string, unknown>> {
    return this.getJson<Record<string, unknown>>(
      `/api/audit/trades/${encodeURIComponent(id.trim())}`
    );
  }
}

export function createAtlasClientFromEnv(
  env: NodeJS.ProcessEnv = process.env
): AtlasApiClient {
  const apiUrl = env.ATLAS_API_URL?.trim() || 'http://localhost:3001';
  const token = env.ATLAS_MCP_TOKEN?.trim() || '';
  return new AtlasApiClient({ apiUrl, token });
}
