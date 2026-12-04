export const ATLAS_API_BASE_URL = 'http://127.0.0.1:3001';
export const ATLAS_STUDIO_URL = 'http://localhost:3000/mcp';
export const ATLAS_TERMINAL_URL = 'http://localhost:3000/terminal';
export const SESSION_TOKEN_KEY = 'atlasSessionToken';
export const REQUEST_TIMEOUT_MS = 6000;

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function formatPrice(value) {
  const num = toFiniteNumber(value);
  if (num === null || num <= 0) return null;

  const fractionDigits = num < 1 ? 4 : 2;
  return '$' + num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: fractionDigits
  });
}

export function formatQuantity(value) {
  const num = toFiniteNumber(value);
  if (num === null || num < 0) return null;

  return num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  });
}

export function extractBaseAsset(pairOrSymbol) {
  if (typeof pairOrSymbol !== 'string') return '';
  const trimmed = pairOrSymbol.trim();
  if (!trimmed) return '';
  const [base] = trimmed.split(/[/_-]/);
  return base || '';
}

export function formatTrigger(trigger) {
  if (!trigger || typeof trigger !== 'object') {
    return { direction: '', priceText: null, text: 'Not configured' };
  }

  const rawType = typeof trigger.type === 'string' ? trigger.type.trim().toUpperCase() : '';
  let direction = '';
  if (rawType === 'PRICE_BELOW') {
    direction = 'Below';
  } else if (rawType === 'PRICE_ABOVE') {
    direction = 'Above';
  } else if (rawType) {
    const clean = rawType.replaceAll('_', ' ').toLowerCase();
    direction = clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  const priceText = formatPrice(trigger.targetPrice);
  const parts = [direction, priceText].filter(Boolean);
  return {
    direction,
    priceText,
    text: parts.length > 0 ? parts.join(' ') : 'Configured'
  };
}

export function mapStrategy(strategy) {
  const name =
    typeof strategy?.name === 'string' && strategy.name.trim()
      ? strategy.name.trim()
      : 'Untitled strategy';
  const isActive = strategy?.active === true;
  const pair =
    (typeof strategy?.assetPair === 'string' && strategy.assetPair.trim()) ||
    (typeof strategy?.trigger?.asset === 'string' && strategy.trigger.asset.trim()) ||
    '—';
  const trigger = formatTrigger(strategy?.trigger);

  return {
    id: typeof strategy?.id === 'string' ? strategy.id : name,
    name,
    isActive,
    statusLabel: isActive ? 'Active' : 'Paused',
    pair,
    trigger
  };
}

function formatOrderStatus(statusRaw) {
  switch (statusRaw) {
    case 'OPEN':
      return 'Open';
    case 'PARTIALLY_FILLED':
      return 'Partially filled';
    case 'FILLED':
      return 'Filled';
    case 'CANCELLED':
      return 'Cancelled';
    default: {
      const lower = statusRaw.replaceAll('_', ' ').toLowerCase();
      return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : 'Open';
    }
  }
}

export function mapOrder(order) {
  const rawSide = typeof order?.side === 'string' ? order.side.trim().toUpperCase() : '';
  const side = rawSide === 'BUY' || rawSide === 'SELL' ? rawSide : rawSide || 'ORDER';
  const symbol = typeof order?.symbol === 'string' ? order.symbol.trim() : '';
  const baseAsset = extractBaseAsset(symbol);
  const type = typeof order?.type === 'string' ? order.type.trim().toUpperCase() : '';
  const statusRaw = typeof order?.status === 'string' ? order.status.trim().toUpperCase() : 'OPEN';
  const statusLabel = formatOrderStatus(statusRaw);

  const totalQty = toFiniteNumber(order?.quantity);
  const remainingQty = toFiniteNumber(order?.remainingQuantity);
  let quantityText = '—';

  if (
    statusRaw === 'PARTIALLY_FILLED' &&
    remainingQty !== null &&
    totalQty !== null &&
    remainingQty < totalQty
  ) {
    quantityText = `${formatQuantity(remainingQty)} / ${formatQuantity(totalQty)}`;
  } else if (totalQty !== null) {
    quantityText = formatQuantity(totalQty);
  } else if (remainingQty !== null) {
    quantityText = formatQuantity(remainingQty);
  }

  if (quantityText !== '—' && baseAsset) {
    quantityText = `${quantityText} ${baseAsset}`;
  }

  const priceText = formatPrice(order?.price);

  return {
    id: typeof order?.id === 'string' ? order.id : `${side}-${symbol}-${quantityText}`,
    side,
    sideClass: side === 'BUY' ? 'buy' : side === 'SELL' ? 'sell' : 'status',
    symbol,
    type,
    statusLabel,
    quantityText,
    priceText,
    hasPrice: priceText !== null
  };
}

async function fetchEndpoint(path, token, { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS, signal } = {}) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      return { ok: false, kind: 'aborted' };
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(`${ATLAS_API_BASE_URL}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    });

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const serverMessage =
        payload && typeof payload.error === 'string' && payload.error.trim()
          ? payload.error.trim()
          : response.statusText || `HTTP ${response.status}`;

      if (response.status === 401) {
        return { ok: false, kind: 'unauthorized', status: 401, message: serverMessage };
      }
      if (response.status === 403) {
        return { ok: false, kind: 'forbidden', status: 403, message: serverMessage };
      }
      if (response.status >= 500) {
        return { ok: false, kind: 'server_error', status: response.status, message: serverMessage };
      }
      return { ok: false, kind: 'http_error', status: response.status, message: serverMessage };
    }

    if (!payload || typeof payload !== 'object') {
      return {
        ok: false,
        kind: 'invalid_response',
        status: response.status,
        message: 'Unexpected response from Atlas backend.'
      };
    }

    return { ok: true, data: payload };
  } catch (err) {
    if (signal?.aborted && !timedOut) {
      return { ok: false, kind: 'aborted' };
    }
    return {
      ok: false,
      kind: 'offline',
      message: timedOut ? 'Timed out connecting to Atlas backend.' : 'Atlas backend is unreachable.'
    };
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchAtlasSnapshot(token, options = {}) {
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanToken) {
    return { ok: false, kind: 'unauthorized', message: 'Missing token.' };
  }
  if (!cleanToken.startsWith('atlas_mcp_') || cleanToken.length < 20) {
    return {
      ok: false,
      kind: 'unauthorized',
      message: 'Token must be a scoped Atlas MCP token starting with "atlas_mcp_".'
    };
  }

  const [strategiesRes, ordersRes] = await Promise.all([
    fetchEndpoint('/api/strategies', cleanToken, options),
    fetchEndpoint('/api/orderbook/orders', cleanToken, options)
  ]);

  const failures = [strategiesRes, ordersRes].filter((r) => !r.ok);
  if (failures.length > 0) {
    const aborted = failures.find((f) => f.kind === 'aborted');
    if (aborted) return aborted;

    const unauthorized = failures.find((f) => f.kind === 'unauthorized');
    if (unauthorized) return unauthorized;

    const forbidden = failures.find((f) => f.kind === 'forbidden');
    if (forbidden) return forbidden;

    const offline = failures.find((f) => f.kind === 'offline');
    if (offline) return offline;

    return failures[0];
  }

  if (!Array.isArray(strategiesRes.data.strategies) || !Array.isArray(ordersRes.data.orders)) {
    return {
      ok: false,
      kind: 'invalid_response',
      message: 'Unexpected response shape from Atlas backend.'
    };
  }

  return {
    ok: true,
    strategies: strategiesRes.data.strategies.map(mapStrategy),
    orders: ordersRes.data.orders.map(mapOrder)
  };
}
