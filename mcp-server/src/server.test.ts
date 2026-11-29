import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(__dirname, '..');
const MCP_SERVER_DIST = path.resolve(MCP_ROOT, 'dist/index.js');
const CODEX_CONFIG_PATH = path.resolve(MCP_ROOT, 'codex_config.example.toml');
const CLAUDE_CONFIG_PATH = path.resolve(MCP_ROOT, 'claude_desktop_config.example.json');

const ALL_EXPECTED_TOOLS = [
  'list_my_strategies',
  'list_my_open_orders',
  'get_my_paper_portfolio',
  'get_market_quote',
  'preview_paper_order',
  'place_paper_order',
  'get_my_strategy',
  'draft_strategy',
  'save_my_strategy',
  'pause_my_strategy',
  'resume_my_strategy',
  'delete_my_strategy',
  'get_local_book_depth',
  'preview_local_book_order',
  'place_local_book_order',
  'cancel_local_book_order',
  'list_my_trade_events',
  'get_trade_audit_trail'
].sort();

interface TokenEntry {
  uid: string;
  tokenId: string;
  permissions: Set<string>;
  revoked: boolean;
}

interface StrategyRecord {
  id: string;
  firebaseUid: string;
  name: string;
  assetPair: string;
  action: 'BUY' | 'SELL';
  tradeAmount: number;
  active: boolean;
  executionMode: 'PAPER' | 'VAULT';
  vaultAddress: string;
  trigger: { asset: string; type: 'PRICE_BELOW' | 'PRICE_ABOVE'; targetPrice: number };
  spendingCap: { maxTotalSpend: number; maxPerTradeSpend: number; currentTotalSpend: number };
  approvalThreshold: { thresholdAmount: number };
  createdAt: number;
  updatedAt: number;
}

interface OrderRecord {
  id: string;
  userId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET';
  price: number;
  quantity: number;
  filledQuantity: number;
  remainingQuantity: number;
  status: 'OPEN' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELLED';
  timestamp: number;
}

interface AuditRecord {
  id: string;
  firebaseUid: string;
  correlationId: string;
  tradeId?: string;
  orderId?: string;
  previewId?: string;
  actorType: 'MCP' | 'WEB';
  mcpTokenId?: string;
  mode: 'PAPER' | 'LOCAL_BOOK';
  status: string;
  outcome: string;
  symbol: string;
  side?: 'BUY' | 'SELL';
  quantity?: number;
  price?: number;
  priceSource?: string;
  cashBeforeUsd?: number;
  cashAfterUsd?: number;
  positionBefore?: number;
  positionAfter?: number;
  timestamp: number;
}

function createContractFixtureServer() {
  const tokens = new Map<string, TokenEntry>([
    [
      'atlas_mcp_alice_readonly',
      {
        uid: 'uid-alice',
        tokenId: 'tok-alice-ro',
        permissions: new Set(['read:strategies', 'read:orders']),
        revoked: false
      }
    ],
    [
      'atlas_mcp_alice_full',
      {
        uid: 'uid-alice',
        tokenId: 'tok-alice-full',
        permissions: new Set([
          'read:strategies',
          'read:orders',
          'read:portfolio',
          'read:market',
          'read:audit',
          'write:paper',
          'write:strategies',
          'write:orders'
        ]),
        revoked: false
      }
    ],
    [
      'atlas_mcp_alice_write_strat_only',
      {
        uid: 'uid-alice',
        tokenId: 'tok-alice-ws',
        permissions: new Set(['write:strategies']),
        revoked: false
      }
    ],
    [
      'atlas_mcp_bob_full',
      {
        uid: 'uid-bob',
        tokenId: 'tok-bob-full',
        permissions: new Set([
          'read:strategies',
          'read:orders',
          'read:portfolio',
          'read:market',
          'read:audit',
          'write:paper',
          'write:strategies',
          'write:orders'
        ]),
        revoked: false
      }
    ]
  ]);

  let currentEthPrice = 2500;
  let quoteUnavailable = false;
  let previewSeq = 1;
  let strategySeq = 1;
  let orderSeq = 1;
  let auditSeq = 1;

  const strategies: StrategyRecord[] = [
    {
      id: 'strat-alice-x',
      firebaseUid: 'uid-alice',
      name: 'Strategy X',
      assetPair: 'ETH/USDC',
      action: 'BUY',
      tradeAmount: 0.2,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: '',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2400 },
      spendingCap: { maxTotalSpend: 2, maxPerTradeSpend: 0.5, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 0.5 },
      createdAt: 1732790000000,
      updatedAt: 1732790000000
    },
    {
      id: 'strat-alice-z',
      firebaseUid: 'uid-alice',
      name: 'Strategy Z',
      assetPair: 'ETH/USDC',
      action: 'SELL',
      tradeAmount: 0.3,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: '',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_ABOVE', targetPrice: 3200 },
      spendingCap: { maxTotalSpend: 3, maxPerTradeSpend: 1, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 1 },
      createdAt: 1732790001000,
      updatedAt: 1732790001000
    },
    {
      id: 'strat-bob-1',
      firebaseUid: 'uid-bob',
      name: 'Bob Vault Strategy',
      assetPair: 'ETH/USDC',
      action: 'BUY',
      tradeAmount: 0.5,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: '',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2300 },
      spendingCap: { maxTotalSpend: 5, maxPerTradeSpend: 1, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 1 },
      createdAt: 1732790002000,
      updatedAt: 1732790002000
    }
  ];

  const portfolios = new Map<
    string,
    {
      cashBalanceUsd: number;
      realizedPnlUsd: number;
      positions: Record<string, { symbol: string; quantity: number; avgEntryPrice: number }>;
      version: number;
    }
  >([
    ['uid-alice', { cashBalanceUsd: 100_000, realizedPnlUsd: 0, positions: {}, version: 1 }],
    ['uid-bob', { cashBalanceUsd: 100_000, realizedPnlUsd: 0, positions: {}, version: 1 }]
  ]);

  const paperPreviews = new Map<
    string,
    {
      previewId: string;
      firebaseUid: string;
      symbol: string;
      side: 'BUY' | 'SELL';
      quantity: number;
      price: number;
      priceSource: string;
      portfolioVersion: number;
      correlationId: string;
      consumed: boolean;
    }
  >();

  const idempotencyResults = new Map<string, { previewId: string; response: Record<string, unknown> }>();

  const orders: OrderRecord[] = [
    {
      id: 'ord-alice-y',
      userId: 'uid-alice',
      symbol: 'ETH/USDC',
      side: 'BUY',
      type: 'LIMIT',
      price: 2410,
      quantity: 0.5,
      filledQuantity: 0,
      remainingQuantity: 0.5,
      status: 'OPEN',
      timestamp: 1732790100000
    },
    {
      id: 'ord-bob-y',
      userId: 'uid-bob',
      symbol: 'ETH/USDC',
      side: 'SELL',
      type: 'LIMIT',
      price: 3500,
      quantity: 1.0,
      filledQuantity: 0,
      remainingQuantity: 1.0,
      status: 'OPEN',
      timestamp: 1732790200000
    }
  ];

  const localBookPreviews = new Map<
    string,
    {
      previewId: string;
      firebaseUid: string;
      symbol: string;
      side: 'BUY' | 'SELL';
      type: 'LIMIT' | 'MARKET';
      price: number;
      quantity: number;
      correlationId: string;
    }
  >();

  const auditEvents: AuditRecord[] = [
    {
      id: 'aud-seed-bob',
      firebaseUid: 'uid-bob',
      correlationId: 'corr-bob-1',
      tradeId: 'tr-bob-1',
      actorType: 'MCP',
      mcpTokenId: 'tok-bob-full',
      mode: 'PAPER',
      status: 'EXECUTED',
      outcome: 'SUCCESS',
      symbol: 'ETH/USDC',
      side: 'BUY',
      quantity: 1,
      price: 2500,
      priceSource: 'backpack',
      cashBeforeUsd: 100_000,
      cashAfterUsd: 97_500,
      positionBefore: 0,
      positionAfter: 1,
      timestamp: 1732790050000
    }
  ];

  function authenticate(req: http.IncomingMessage, requiredAny: string[]): TokenEntry | { status: number; error: string } {
    const auth = req.headers.authorization || '';
    const match = auth.match(/^Bearer\s+(.+)$/i);
    const raw = match?.[1]?.trim();
    if (!raw) return { status: 401, error: 'Unauthorized' };
    const entry = tokens.get(raw);
    if (!entry || entry.revoked) return { status: 401, error: 'Unauthorized: invalid or revoked token' };
    if (!requiredAny.some((perm) => entry.permissions.has(perm))) {
      return { status: 403, error: 'Forbidden: MCP token lacks required permission' };
    }
    return entry;
  }

  function resolveStrategyForUid(uid: string, idOrName: string): { status: number; strategy?: StrategyRecord; error?: string; code?: string } {
    const byId = strategies.find((s) => s.id === idOrName);
    if (byId) {
      if (byId.firebaseUid !== uid) {
        return { status: 403, error: 'Forbidden: strategy belongs to another user' };
      }
      return { status: 200, strategy: byId };
    }
    const ownMatches = strategies.filter((s) => s.firebaseUid === uid && s.name === idOrName);
    if (ownMatches.length > 1) {
      return { status: 409, error: 'Ambiguous strategy name', code: 'AMBIGUOUS_STRATEGY_NAME' };
    }
    if (ownMatches.length === 1) {
      return { status: 200, strategy: ownMatches[0] };
    }
    return { status: 404, error: 'Strategy not found' };
  }

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const send = (status: number, payload: Record<string, unknown>) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(payload));
    };

    const requireAuth = (perms: string[]): TokenEntry | null => {
      const authRes = authenticate(req, perms);
      if ('status' in authRes) {
        send(authRes.status, { error: authRes.error });
        return null;
      }
      return authRes;
    };

    if (req.method === 'GET' && url.pathname === '/api/strategies') {
      const tok = requireAuth(['read:strategies']);
      if (!tok) return;
      return send(200, { strategies: strategies.filter((s) => s.firebaseUid === tok.uid) });
    }

    if (req.method === 'POST' && url.pathname === '/api/strategies') {
      const tok = requireAuth(['write:strategies']);
      if (!tok) return;
      const id = (typeof body.id === 'string' && body.id.trim()) || `strat-new-${strategySeq++}`;
      const existing = strategies.find((s) => s.id === id);
      if (existing && existing.firebaseUid !== tok.uid) {
        return send(403, { error: 'Forbidden: strategy belongs to another user' });
      }
      const next: StrategyRecord = {
        id,
        firebaseUid: tok.uid,
        name: String(body.name || existing?.name || 'Paper Strategy'),
        assetPair: 'ETH/USDC',
        action: body.action === 'SELL' ? 'SELL' : 'BUY',
        tradeAmount: Number(body.tradeAmount ?? existing?.tradeAmount ?? 0.1),
        active: body.active === true,
        executionMode: 'PAPER',
        vaultAddress: '',
        trigger: (body.trigger as StrategyRecord['trigger']) ?? existing?.trigger ?? { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2400 },
        spendingCap: (body.spendingCap as StrategyRecord['spendingCap']) ?? existing?.spendingCap ?? { maxTotalSpend: 2, maxPerTradeSpend: 1, currentTotalSpend: 0 },
        approvalThreshold: (body.approvalThreshold as StrategyRecord['approvalThreshold']) ?? existing?.approvalThreshold ?? { thresholdAmount: 1 },
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now()
      };
      if (existing) {
        Object.assign(existing, next);
      } else {
        strategies.push(next);
      }
      return send(200, { strategy: next });
    }

    const stratPauseMatch = url.pathname.match(/^\/api\/strategies\/([^/]+)\/(pause|resume)$/);
    if (req.method === 'POST' && stratPauseMatch) {
      const tok = requireAuth(['write:strategies']);
      if (!tok) return;
      const resolved = resolveStrategyForUid(tok.uid, decodeURIComponent(stratPauseMatch[1]));
      if (!resolved.strategy) return send(resolved.status, { error: resolved.error, ...(resolved.code ? { code: resolved.code } : {}) });
      resolved.strategy.active = stratPauseMatch[2] === 'resume';
      resolved.strategy.updatedAt = Date.now();
      return send(200, { strategy: resolved.strategy });
    }

    const stratByIdMatch = url.pathname.match(/^\/api\/strategies\/([^/]+)$/);
    if (stratByIdMatch && (req.method === 'GET' || req.method === 'DELETE')) {
      const tok = requireAuth([req.method === 'GET' ? 'read:strategies' : 'write:strategies']);
      if (!tok) return;
      const resolved = resolveStrategyForUid(tok.uid, decodeURIComponent(stratByIdMatch[1]));
      if (!resolved.strategy) return send(resolved.status, { error: resolved.error, ...(resolved.code ? { code: resolved.code } : {}) });
      if (req.method === 'GET') {
        return send(200, { strategy: resolved.strategy });
      }
      const idx = strategies.indexOf(resolved.strategy);
      if (idx !== -1) strategies.splice(idx, 1);
      return send(200, { success: true, id: resolved.strategy.id });
    }

    if (req.method === 'POST' && url.pathname === '/api/ai/strategy-draft') {
      const tok = requireAuth(['read:strategies', 'write:strategies']);
      if (!tok) return;
      return send(200, {
        status: 'draft_ready',
        summary: 'Draft ETH/USDC BUY below $2400',
        draft: {
          name: 'Draft Dip',
          assetPair: 'ETH/USDC',
          action: 'BUY',
          trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2400 },
          tradeAmount: 0.1,
          spendingCap: { maxPerTradeSpend: 0.2, maxTotalSpend: 1, currentTotalSpend: 0 },
          approvalThreshold: { thresholdAmount: 0.2 },
          active: false
        }
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/market/quote') {
      const tok = requireAuth(['read:market']);
      if (!tok) return;
      if (quoteUnavailable) {
        return send(503, { error: 'Live market quote unavailable', code: 'QUOTE_UNAVAILABLE' });
      }
      return send(200, {
        symbol: (url.searchParams.get('symbol') || 'ETH/USDC').toUpperCase(),
        price: currentEthPrice,
        priceSource: 'backpack',
        timestamp: Date.now()
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/paper/portfolio') {
      const tok = requireAuth(['read:portfolio']);
      if (!tok) return;
      const p = portfolios.get(tok.uid)!;
      return send(200, {
        portfolio: {
          firebaseUid: tok.uid,
          startingBalanceUsd: 100_000,
          cashBalanceUsd: p.cashBalanceUsd,
          realizedPnlUsd: p.realizedPnlUsd,
          positions: p.positions
        },
        summary: {
          mode: 'PAPER',
          quoteTimestamp: Date.now(),
          quoteWarnings: [],
          realizedPnlUsd: p.realizedPnlUsd,
          unrealizedPnlUsd: 0,
          totalPnlUsd: p.realizedPnlUsd
        }
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/paper/preview') {
      const tok = requireAuth(['read:portfolio']);
      if (!tok) return;
      if (body.orderType === 'LIMIT') {
        return send(400, { error: 'LIMIT orders are not supported in PAPER mode' });
      }
      if (quoteUnavailable) {
        return send(503, { error: 'Live quote unavailable', code: 'QUOTE_UNAVAILABLE' });
      }
      const p = portfolios.get(tok.uid)!;
      const symbol = String(body.symbol || 'ETH/USDC').toUpperCase();
      const side = body.side === 'SELL' ? 'SELL' : 'BUY';
      const qty = Number(body.quantity || 0);
      const previewId = `ppr-prev-${previewSeq++}`;
      const corrId = `corr-ppr-${previewSeq}`;
      const posBefore = p.positions[symbol]?.quantity ?? 0;
      const cashBefore = p.cashBalanceUsd;
      const cashAfter = side === 'BUY' ? cashBefore - qty * currentEthPrice : cashBefore + qty * currentEthPrice;
      const posAfter = side === 'BUY' ? posBefore + qty : posBefore - qty;

      paperPreviews.set(previewId, {
        previewId,
        firebaseUid: tok.uid,
        symbol,
        side,
        quantity: qty,
        price: currentEthPrice,
        priceSource: 'backpack',
        portfolioVersion: p.version,
        correlationId: corrId,
        consumed: false
      });

      auditEvents.push({
        id: `aud-${auditSeq++}`,
        firebaseUid: tok.uid,
        correlationId: corrId,
        previewId,
        actorType: 'MCP',
        mcpTokenId: tok.tokenId,
        mode: 'PAPER',
        status: 'PREVIEW',
        outcome: 'PREVIEW_CREATED',
        symbol,
        side,
        quantity: qty,
        price: currentEthPrice,
        priceSource: 'backpack',
        cashBeforeUsd: cashBefore,
        cashAfterUsd: cashBefore,
        positionBefore: posBefore,
        positionAfter: posBefore,
        timestamp: Date.now()
      });

      return send(200, {
        previewId,
        mode: 'PAPER',
        symbol,
        side,
        orderType: 'MARKET',
        quantity: qty,
        price: currentEthPrice,
        priceSource: 'backpack',
        estimatedNotionalUsd: Number((qty * currentEthPrice).toFixed(4)),
        cashBeforeUsd: cashBefore,
        cashAfterUsd: Number(cashAfter.toFixed(4)),
        positionBefore: posBefore,
        positionAfter: posAfter,
        correlationId: corrId
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/paper/execute') {
      const tok = requireAuth(['write:paper']);
      if (!tok) return;
      const previewId = String(body.previewId || '');
      const idempotencyKey = String(body.idempotencyKey || '');
      const idemKey = `${tok.uid}:${idempotencyKey}`;
      const existingIdem = idempotencyResults.get(idemKey);
      if (existingIdem) {
        if (existingIdem.previewId !== previewId) {
          return send(409, { error: 'Idempotency key already used for a different previewId', code: 'IDEMPOTENCY_CONFLICT' });
        }
        return send(200, { ...existingIdem.response, idempotentReplay: true });
      }

      const prev = paperPreviews.get(previewId);
      if (!prev) return send(404, { error: 'Preview not found' });
      if (prev.firebaseUid !== tok.uid) return send(403, { error: 'Forbidden: preview belongs to another user' });

      const p = portfolios.get(tok.uid)!;
      const drift = Math.abs(currentEthPrice - prev.price) / prev.price;
      if (prev.consumed || prev.portfolioVersion !== p.version || drift > 0.01) {
        const freshId = `ppr-prev-${previewSeq++}`;
        paperPreviews.set(freshId, {
          ...prev,
          previewId: freshId,
          price: currentEthPrice,
          portfolioVersion: p.version,
          consumed: false
        });
        return send(409, {
          error: 'Preview invalidated by stale state or >1% price drift',
          code: 'PREVIEW_INVALIDATED',
          freshPreview: {
            previewId: freshId,
            mode: 'PAPER',
            symbol: prev.symbol,
            side: prev.side,
            quantity: prev.quantity,
            price: currentEthPrice,
            priceSource: 'backpack'
          }
        });
      }

      prev.consumed = true;
      const cashBefore = p.cashBalanceUsd;
      const posBefore = p.positions[prev.symbol]?.quantity ?? 0;
      const notional = prev.quantity * prev.price;
      p.cashBalanceUsd = Number((prev.side === 'BUY' ? cashBefore - notional : cashBefore + notional).toFixed(4));
      const posAfter = Number((prev.side === 'BUY' ? posBefore + prev.quantity : posBefore - prev.quantity).toFixed(6));
      p.positions[prev.symbol] = { symbol: prev.symbol, quantity: posAfter, avgEntryPrice: prev.price };
      p.version += 1;

      const tradeId = `tr-ppr-${auditSeq}`;
      auditEvents.push({
        id: `aud-${auditSeq++}`,
        firebaseUid: tok.uid,
        correlationId: prev.correlationId,
        tradeId,
        previewId,
        actorType: 'MCP',
        mcpTokenId: tok.tokenId,
        mode: 'PAPER',
        status: 'EXECUTED',
        outcome: 'FILLED',
        symbol: prev.symbol,
        side: prev.side,
        quantity: prev.quantity,
        price: prev.price,
        priceSource: prev.priceSource,
        cashBeforeUsd: cashBefore,
        cashAfterUsd: p.cashBalanceUsd,
        positionBefore: posBefore,
        positionAfter: posAfter,
        timestamp: Date.now()
      });

      const responsePayload = {
        success: true,
        mode: 'PAPER',
        idempotentReplay: false,
        trade: { id: tradeId, symbol: prev.symbol, side: prev.side, quantity: prev.quantity, price: prev.price, correlationId: prev.correlationId },
        portfolio: { cashBalanceUsd: p.cashBalanceUsd, positions: p.positions }
      };
      idempotencyResults.set(idemKey, { previewId, response: responsePayload });
      return send(200, responsePayload);
    }

    if (req.method === 'GET' && url.pathname === '/api/orderbook') {
      const tok = requireAuth(['read:market', 'read:orders']);
      if (!tok) return;
      const sym = url.searchParams.get('symbol');
      if (sym && sym.toUpperCase().replace('_', '/') !== 'ETH/USDC') {
        return send(400, { error: 'LOCAL_BOOK supports ETH/USDC only', code: 'UNSUPPORTED_SYMBOL' });
      }
      return send(200, {
        mode: 'LOCAL_BOOK',
        symbol: 'ETH/USDC',
        bids: [{ price: 2498, amount: 1.5, total: 3747 }],
        asks: [{ price: 2502, amount: 0.4, total: 1000.8 }],
        lastPrice: currentEthPrice,
        timestamp: Date.now()
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/orderbook/orders') {
      const tok = requireAuth(['read:orders']);
      if (!tok) return;
      return send(200, {
        orders: orders.filter(
          (o) =>
            o.userId === tok.uid &&
            o.type === 'LIMIT' &&
            (o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED')
        )
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/orderbook/preview') {
      const tok = requireAuth(['read:orders']);
      if (!tok) return;
      const sym = String(body.symbol || 'ETH/USDC').toUpperCase().replace('_', '/');
      if (sym !== 'ETH/USDC') {
        return send(400, { error: 'LOCAL_BOOK supports ETH/USDC only', code: 'UNSUPPORTED_SYMBOL' });
      }
      const previewId = `lb-prev-${previewSeq++}`;
      const corrId = `corr-lb-${previewSeq}`;
      localBookPreviews.set(previewId, {
        previewId,
        firebaseUid: tok.uid,
        symbol: 'ETH/USDC',
        side: body.side === 'SELL' ? 'SELL' : 'BUY',
        type: body.type === 'MARKET' ? 'MARKET' : 'LIMIT',
        price: Number(body.price || 2502),
        quantity: Number(body.quantity || 0),
        correlationId: corrId
      });
      return send(200, {
        previewId,
        mode: 'LOCAL_BOOK',
        symbol: 'ETH/USDC',
        side: body.side === 'SELL' ? 'SELL' : 'BUY',
        type: body.type === 'MARKET' ? 'MARKET' : 'LIMIT',
        price: Number(body.price || 2502),
        quantity: Number(body.quantity || 0),
        correlationId: corrId
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/orderbook/execute') {
      const tok = requireAuth(['write:orders']);
      if (!tok) return;
      const prev = localBookPreviews.get(String(body.previewId || ''));
      if (!prev) return send(404, { error: 'Orderbook preview not found' });
      if (prev.firebaseUid !== tok.uid) return send(403, { error: 'Forbidden: preview belongs to another user' });

      const filled = Math.min(prev.quantity, 0.4);
      const remaining = Number((prev.quantity - filled).toFixed(4));
      const order: OrderRecord = {
        id: `ord-lb-${orderSeq++}`,
        userId: tok.uid,
        symbol: 'ETH/USDC',
        side: prev.side,
        type: prev.type,
        price: prev.price,
        quantity: prev.quantity,
        filledQuantity: filled,
        remainingQuantity: prev.type === 'MARKET' ? 0 : remaining,
        status: prev.type === 'MARKET' ? 'CANCELLED' : remaining > 0 ? 'PARTIALLY_FILLED' : 'FILLED',
        timestamp: Date.now()
      };
      orders.push(order);
      return send(200, {
        success: true,
        mode: 'LOCAL_BOOK',
        order,
        fills: [{ tradeId: `fill-${orderSeq}`, price: prev.price, quantity: filled }]
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/orderbook/cancel') {
      const tok = requireAuth(['write:orders']);
      if (!tok) return;
      const order = orders.find((o) => o.id === String(body.orderId || ''));
      if (!order) return send(404, { error: 'Order not found' });
      if (order.userId !== tok.uid) return send(403, { error: 'Forbidden: order belongs to another user' });
      order.status = 'CANCELLED';
      return send(200, { success: true, mode: 'LOCAL_BOOK', orderId: order.id });
    }

    if (req.method === 'GET' && url.pathname === '/api/audit/events') {
      const tok = requireAuth(['read:audit']);
      if (!tok) return;
      let rows = auditEvents.filter((e) => e.firebaseUid === tok.uid);
      const modeFilter = url.searchParams.get('mode');
      const statusFilter = url.searchParams.get('status');
      const correlationFilter = url.searchParams.get('correlationId');
      if (modeFilter) rows = rows.filter((e) => e.mode === modeFilter);
      if (statusFilter) rows = rows.filter((e) => e.status === statusFilter);
      if (correlationFilter) rows = rows.filter((e) => e.correlationId === correlationFilter);

      const offset = Number(url.searchParams.get('cursor') || '0') || 0;
      const limit = Number(url.searchParams.get('limit') || '50') || 50;
      const page = rows.slice(offset, offset + limit);
      const nextCursor = offset + page.length < rows.length ? String(offset + page.length) : null;
      return send(200, { events: page, nextCursor, gaps: [] });
    }

    const auditTrailMatch = url.pathname.match(/^\/api\/audit\/trades\/([^/]+)$/);
    if (req.method === 'GET' && auditTrailMatch) {
      const tok = requireAuth(['read:audit']);
      if (!tok) return;
      const id = decodeURIComponent(auditTrailMatch[1]);
      const otherOwner = auditEvents.find(
        (e) =>
          e.firebaseUid !== tok.uid &&
          (e.tradeId === id || e.orderId === id || e.correlationId === id || e.previewId === id)
      );
      if (otherOwner) {
        return send(403, { error: 'Forbidden: audit trail belongs to another user' });
      }
      const events = auditEvents.filter(
        (e) =>
          e.firebaseUid === tok.uid &&
          (e.tradeId === id || e.orderId === id || e.correlationId === id || e.previewId === id)
      );
      if (events.length === 0) return send(404, { error: 'Audit trail not found' });
      return send(200, { id, events, gaps: [] });
    }

    return send(404, { error: 'Not found' });
  });

  return {
    async start() {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      return `http://127.0.0.1:${port}`;
    },
    setPrice(price: number) {
      currentEthPrice = price;
    },
    setQuoteUnavailable(val: boolean) {
      quoteUnavailable = val;
    },
    revokeToken(rawToken: string) {
      const entry = tokens.get(rawToken);
      if (entry) entry.revoked = true;
    },
    getStrategy(id: string) {
      return strategies.find((s) => s.id === id);
    },
    getOrder(id: string) {
      return orders.find((o) => o.id === id);
    },
    close() {
      return new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  };
}

async function connectMcpClient(apiUrl: string, token: string): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_SERVER_DIST],
    env: {
      ...process.env,
      ATLAS_API_URL: apiUrl,
      ATLAS_MCP_TOKEN: token
    },
    stderr: 'pipe'
  });

  const client = new Client({ name: 'atlas-mcp-test-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

function parseToolJson<T = Record<string, unknown>>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
  return JSON.parse(text) as T;
}

test('MCP stdio server tool discovery (all 18 tools), strict schemas, annotations, and client config examples', async () => {
  const fixture = createContractFixtureServer();
  const apiUrl = await fixture.start();
  try {
    const client = await connectMcpClient(apiUrl, 'atlas_mcp_alice_full');
    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      assert.deepEqual(names, ALL_EXPECTED_TOOLS);

      const expectedReadOnly = new Set([
        'list_my_strategies',
        'list_my_open_orders',
        'get_my_paper_portfolio',
        'get_market_quote',
        'preview_paper_order',
        'get_my_strategy',
        'draft_strategy',
        'get_local_book_depth',
        'preview_local_book_order',
        'list_my_trade_events',
        'get_trade_audit_trail'
      ]);
      const expectedDestructive = new Set([
        'place_paper_order',
        'delete_my_strategy',
        'place_local_book_order',
        'cancel_local_book_order'
      ]);

      for (const tool of listed.tools) {
        const props = Object.keys(
          (tool.inputSchema?.properties as Record<string, unknown> | undefined) ?? {}
        );
        assert.ok(!props.includes('userId'), `${tool.name} must not expose userId`);
        assert.ok(!props.includes('confirmed'), `${tool.name} must not expose confirmed bypass`);
        assert.equal(tool.inputSchema?.additionalProperties, false, `${tool.name} must be strict`);
        assert.equal(tool.annotations?.readOnlyHint, expectedReadOnly.has(tool.name), `${tool.name} readOnlyHint`);
        assert.equal(tool.annotations?.destructiveHint, expectedDestructive.has(tool.name), `${tool.name} destructiveHint`);
        assert.doesNotMatch(tool.description ?? '', /live exchange execution/i);
      }

      // Codex and Claude Desktop config examples contain placeholders + all 18 tools
      const codexToml = fs.readFileSync(CODEX_CONFIG_PATH, 'utf8');
      for (const toolName of ALL_EXPECTED_TOOLS) {
        assert.ok(codexToml.includes(`"${toolName}"`), `codex_config.example.toml missing ${toolName}`);
      }
      assert.match(codexToml, /preserve any existing\s+#?\s*unrelated Codex settings/i);
      assert.ok(!codexToml.includes('atlas_mcp_'));

      const claudeCfg = JSON.parse(fs.readFileSync(CLAUDE_CONFIG_PATH, 'utf8')) as {
        mcpServers?: { atlas?: { env?: { ATLAS_MCP_TOKEN?: string } } };
      };
      const placeholderToken = claudeCfg.mcpServers?.atlas?.env?.ATLAS_MCP_TOKEN ?? '';
      assert.ok(placeholderToken.length > 0 && !placeholderToken.startsWith('atlas_mcp_'));
    } finally {
      await client.close();
    }
  } finally {
    await fixture.close();
  }
});

test('Legacy read-only 2-tool token restrictions and revoked token rejection', async () => {
  const fixture = createContractFixtureServer();
  const apiUrl = await fixture.start();
  try {
    const client = await connectMcpClient(apiUrl, 'atlas_mcp_alice_readonly');
    try {
      const strats = await client.callTool({ name: 'list_my_strategies', arguments: {} });
      assert.ok(!strats.isError);
      const orders = await client.callTool({ name: 'list_my_open_orders', arguments: {} });
      assert.ok(!orders.isError);
      const book = await client.callTool({ name: 'get_local_book_depth', arguments: {} });
      assert.ok(!book.isError);

      for (const [name, args] of [
        ['get_my_paper_portfolio', {}],
        ['get_market_quote', { symbol: 'ETH/USDC' }],
        ['preview_paper_order', { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.01 }],
        ['place_paper_order', { previewId: 'p1', idempotencyKey: 'k1' }],
        ['pause_my_strategy', { id: 'strat-alice-x' }],
        ['resume_my_strategy', { id: 'strat-alice-x' }],
        ['delete_my_strategy', { id: 'strat-alice-x' }],
        ['place_local_book_order', { previewId: 'p2', idempotencyKey: 'k2' }],
        ['cancel_local_book_order', { orderId: 'ord-alice-y' }],
        ['list_my_trade_events', {}],
        ['get_trade_audit_trail', { id: 'tr-1' }]
      ] as Array<[string, Record<string, unknown>]>) {
        const res = await client.callTool({ name, arguments: args });
        assert.equal(res.isError, true, `${name} must be denied for read-only 2-tool token`);
      }

      fixture.revokeToken('atlas_mcp_alice_readonly');
      const postRevoke = await client.callTool({ name: 'list_my_strategies', arguments: {} });
      assert.equal(postRevoke.isError, true);
    } finally {
      await client.close();
    }
  } finally {
    await fixture.close();
  }
});

test('Acceptance demo flow, cross-user denial, stale preview, idempotency, local-book partial fills/cancel, and audit pagination', async () => {
  const fixture = createContractFixtureServer();
  const apiUrl = await fixture.start();
  try {
    const aliceClient = await connectMcpClient(apiUrl, 'atlas_mcp_alice_full');
    try {
      // Turn 1: Show paper balance and positions
      const portRes = await aliceClient.callTool({ name: 'get_my_paper_portfolio', arguments: {} });
      assert.ok(!portRes.isError);
      const portJson = parseToolJson<{ portfolio: { cashBalanceUsd: number } }>(portRes);
      assert.equal(portJson.portfolio.cashBalanceUsd, 100_000);

      // Turn 2: Preview paper buy of 0.01 ETH (no mutation)
      const prevRes = await aliceClient.callTool({
        name: 'preview_paper_order',
        arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.01 }
      });
      assert.ok(!prevRes.isError);
      const prevJson = parseToolJson<{
        previewId: string;
        mode: string;
        price: number;
        priceSource: string;
        cashBeforeUsd: number;
        cashAfterUsd: number;
      }>(prevRes);
      assert.equal(prevJson.mode, 'PAPER');
      assert.equal(prevJson.price, 2500);
      assert.equal(prevJson.priceSource, 'backpack');
      assert.equal(prevJson.cashAfterUsd, 99_975);

      // Paper LIMIT rejection & raw unpreviewed bypass rejection
      const limitErr = await aliceClient.callTool({
        name: 'preview_paper_order',
        arguments: { symbol: 'ETH/USDC', side: 'BUY', orderType: 'LIMIT', quantity: 0.01 }
      });
      assert.equal(limitErr.isError, true);
      const rawBypassErr = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.01, confirmed: true }
      });
      assert.equal(rawBypassErr.isError, true);

      // Turn 3: Place order once + idempotent retry charges once
      const exec1 = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prevJson.previewId, idempotencyKey: 'demo-key-1' }
      });
      assert.ok(!exec1.isError);
      const exec1Json = parseToolJson<{
        idempotentReplay: boolean;
        trade: { id: string; correlationId: string };
        portfolio: { cashBalanceUsd: number };
      }>(exec1);
      assert.equal(exec1Json.idempotentReplay, false);
      assert.equal(exec1Json.portfolio.cashBalanceUsd, 99_975);

      const execRetry = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prevJson.previewId, idempotencyKey: 'demo-key-1' }
      });
      assert.ok(!execRetry.isError);
      const execRetryJson = parseToolJson<{
        idempotentReplay: boolean;
        trade: { id: string };
        portfolio: { cashBalanceUsd: number };
      }>(execRetry);
      assert.equal(execRetryJson.idempotentReplay, true);
      assert.equal(execRetryJson.trade.id, exec1Json.trade.id);
      assert.equal(execRetryJson.portfolio.cashBalanceUsd, 99_975);

      // Idempotency conflict with different previewId
      const prevForConflict = parseToolJson<{ previewId: string }>(
        await aliceClient.callTool({
          name: 'preview_paper_order',
          arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.02 }
        })
      );
      const conflictRes = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prevForConflict.previewId, idempotencyKey: 'demo-key-1' }
      });
      assert.equal(conflictRes.isError, true);

      // Stale preview handling (>1% price drift returns 409 PREVIEW_INVALIDATED + freshPreview)
      fixture.setPrice(2650);
      const staleExec = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prevForConflict.previewId, idempotencyKey: 'demo-key-stale' }
      });
      assert.equal(staleExec.isError, true);
      const staleJson = parseToolJson<{
        code: string;
        executed: boolean;
        requiresConfirmation: boolean;
        freshPreview: { previewId: string; price: number };
      }>(staleExec);
      assert.equal(staleJson.code, 'PREVIEW_INVALIDATED');
      assert.equal(staleJson.executed, false);
      assert.equal(staleJson.requiresConfirmation, true);
      assert.equal(staleJson.freshPreview.price, 2650);
      fixture.setPrice(2500);

      // Quote unavailable (503) propagates cleanly
      fixture.setQuoteUnavailable(true);
      const quoteErr = await aliceClient.callTool({
        name: 'get_market_quote',
        arguments: { symbol: 'ETH/USDC' }
      });
      assert.equal(quoteErr.isError, true);
      fixture.setQuoteUnavailable(false);

      // Turn 4: Show audit trail and pagination
      const trailRes = await aliceClient.callTool({
        name: 'get_trade_audit_trail',
        arguments: { id: exec1Json.trade.id }
      });
      assert.ok(!trailRes.isError);
      const trailJson = parseToolJson<{ events: Array<{ actorType: string; priceSource: string; cashBeforeUsd: number; cashAfterUsd: number }> }>(trailRes);
      assert.equal(trailJson.events.length, 1);
      assert.equal(trailJson.events[0].actorType, 'MCP');
      assert.equal(trailJson.events[0].priceSource, 'backpack');
      assert.equal(trailJson.events[0].cashBeforeUsd, 100_000);
      assert.equal(trailJson.events[0].cashAfterUsd, 99_975);

      const page1 = parseToolJson<{ events: unknown[]; nextCursor: string | null }>(
        await aliceClient.callTool({
          name: 'list_my_trade_events',
          arguments: { mode: 'PAPER', limit: 1 }
        })
      );
      assert.equal(page1.events.length, 1);
      assert.ok(page1.nextCursor);
      const page2 = parseToolJson<{ events: unknown[]; nextCursor: string | null }>(
        await aliceClient.callTool({
          name: 'list_my_trade_events',
          arguments: { mode: 'PAPER', limit: 1, cursor: page1.nextCursor! }
        })
      );
      assert.equal(page2.events.length, 1);

      // Turn 5: Pause Strategy X by name without touching Strategy Z or Bob's strategy; cancel order Y
      const pauseRes = await aliceClient.callTool({
        name: 'pause_my_strategy',
        arguments: { name: 'Strategy X' }
      });
      assert.ok(!pauseRes.isError);
      assert.equal(fixture.getStrategy('strat-alice-x')?.active, false);
      assert.equal(fixture.getStrategy('strat-alice-z')?.active, true);
      assert.equal(fixture.getStrategy('strat-bob-1')?.active, true);

      const cancelY = await aliceClient.callTool({
        name: 'cancel_local_book_order',
        arguments: { orderId: 'ord-alice-y' }
      });
      assert.ok(!cancelY.isError);
      assert.equal(fixture.getOrder('ord-alice-y')?.status, 'CANCELLED');
      assert.equal(fixture.getOrder('ord-bob-y')?.status, 'OPEN');

      // save_my_strategy defaults active: false and forces executionMode: 'PAPER'
      const drafted = parseToolJson<{ draft: Record<string, unknown> }>(
        await aliceClient.callTool({
          name: 'draft_strategy',
          arguments: { prompt: 'buy 0.1 ETH below $2400' }
        })
      );
      const saved = parseToolJson<{ strategy: { active: boolean; executionMode: string; id: string } }>(
        await aliceClient.callTool({
          name: 'save_my_strategy',
          arguments: {
            name: String(drafted.draft.name),
            action: 'BUY',
            tradeAmount: 0.1,
            trigger: { type: 'PRICE_BELOW', targetPrice: 2400 },
            spendingCap: { maxPerTradeSpend: 0.2, maxTotalSpend: 1 },
            approvalThreshold: { thresholdAmount: 0.2 }
          }
        })
      );
      assert.equal(saved.strategy.active, false);
      assert.equal(saved.strategy.executionMode, 'PAPER');

      // Local-book partial fill LIMIT stays open until cancelled; MARKET partial fill does not stay open
      const lbPrevLimit = parseToolJson<{ previewId: string }>(
        await aliceClient.callTool({
          name: 'preview_local_book_order',
          arguments: { symbol: 'ETH/USDC', side: 'BUY', type: 'LIMIT', price: 2502, quantity: 1.0 }
        })
      );
      const lbLimitExec = parseToolJson<{ order: { id: string; status: string; filledQuantity: number } }>(
        await aliceClient.callTool({
          name: 'place_local_book_order',
          arguments: { previewId: lbPrevLimit.previewId, idempotencyKey: 'lb-lim-1' }
        })
      );
      assert.equal(lbLimitExec.order.status, 'PARTIALLY_FILLED');
      assert.equal(lbLimitExec.order.filledQuantity, 0.4);

      const lbPrevMarket = parseToolJson<{ previewId: string }>(
        await aliceClient.callTool({
          name: 'preview_local_book_order',
          arguments: { symbol: 'ETH/USDC', side: 'BUY', type: 'MARKET', quantity: 1.0 }
        })
      );
      const lbMarketExec = parseToolJson<{ order: { id: string; status: string } }>(
        await aliceClient.callTool({
          name: 'place_local_book_order',
          arguments: { previewId: lbPrevMarket.previewId, idempotencyKey: 'lb-mkt-1' }
        })
      );
      assert.equal(lbMarketExec.order.status, 'CANCELLED');

      const openOrders = parseToolJson<{ orders: Array<{ id: string }> }>(
        await aliceClient.callTool({ name: 'list_my_open_orders', arguments: {} })
      );
      assert.ok(openOrders.orders.some((o) => o.id === lbLimitExec.order.id));
      assert.ok(!openOrders.orders.some((o) => o.id === lbMarketExec.order.id));

      await aliceClient.callTool({
        name: 'cancel_local_book_order',
        arguments: { orderId: lbLimitExec.order.id }
      });
      const openAfterCancel = parseToolJson<{ orders: Array<{ id: string }> }>(
        await aliceClient.callTool({ name: 'list_my_open_orders', arguments: {} })
      );
      assert.ok(!openAfterCancel.orders.some((o) => o.id === lbLimitExec.order.id));

      // Cross-user denial checks (Alice cannot touch Bob's strategy, order, or audit trail)
      for (const [tool, args] of [
        ['get_my_strategy', { id: 'strat-bob-1' }],
        ['pause_my_strategy', { id: 'strat-bob-1' }],
        ['resume_my_strategy', { id: 'strat-bob-1' }],
        ['delete_my_strategy', { id: 'strat-bob-1' }],
        ['cancel_local_book_order', { orderId: 'ord-bob-y' }],
        ['get_trade_audit_trail', { id: 'tr-bob-1' }]
      ] as Array<[string, Record<string, unknown>]>) {
        const denied = await aliceClient.callTool({ name: tool, arguments: args });
        assert.equal(denied.isError, true, `${tool} must reject cross-user access`);
      }
    } finally {
      await aliceClient.close();
    }

    // Write-strategies-only token can pause/resume by name via backend fallback
    const wsClient = await connectMcpClient(apiUrl, 'atlas_mcp_alice_write_strat_only');
    try {
      const resumed = await wsClient.callTool({
        name: 'resume_my_strategy',
        arguments: { name: 'Strategy X' }
      });
      assert.ok(!resumed.isError);
      assert.equal(fixture.getStrategy('strat-alice-x')?.active, true);
    } finally {
      await wsClient.close();
    }
  } finally {
    await fixture.close();
  }
});
