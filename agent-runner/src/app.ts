import express, { type Express, type Response } from 'express';
import cors from 'cors';
import type { MatchingEngine } from './orderbook/matchingEngine.js';
import type { PriceFeedService } from './priceFeed.js';
import type { ContractClient } from './contractClient.js';
import type { RuleEngine } from './ruleEngine.js';
import type { EventListenerService } from './eventListener.js';
import { backpackClient } from './backpackClient.js';
import {
  createRequireFirebaseAuth,
  createRequireFirebaseOrMcpReadAuth,
  type AuthMiddlewareDeps
} from './middleware/requireFirebaseAuth.js';
import { ForbiddenError, StorageUnavailableError } from './db/mongoClient.js';
import { findUserProfileByUid, upsertUserProfile } from './db/userRepository.js';
import {
  deleteStrategyForUser,
  findLatestStrategyByUid,
  findStrategyByIdForUser,
  getDefaultConfigForUser,
  listStrategiesByUid,
  upsertStrategy
} from './db/strategyRepository.js';
import {
  cancelOrderForUser,
  listOpenOrdersByUid,
  saveUserOrder,
  updateExistingOrderState
} from './db/orderRepository.js';
import {
  findTradeEventForUser,
  listTradeEventsByUid
} from './db/tradeEventRepository.js';
import {
  createMcpTokenForUser,
  listMcpTokensByUid,
  MCP_READ_PERMISSIONS,
  revokeMcpTokenForUser,
  ValidationError
} from './db/mcpTokenRepository.js';
import { AmdTokenLabError } from './ai/amdTokenLabClient.js';
import {
  createStrategyDraftGenerator,
  type StrategyDraftGenerator
} from './ai/strategyDraft.js';
import { interpretPaperTradeWithAi } from './ai/paperTradeAgent.js';
import {
  executePaperTradeForUser,
  getOrCreatePaperPortfolio,
  PaperTradeValidationError,
  resetPaperPortfolioForUser
} from './db/paperPortfolioRepository.js';

export interface AgentRunnerAppDeps {
  matchingEngine: MatchingEngine;
  priceFeed: PriceFeedService;
  contractClient: ContractClient;
  ruleEngine: RuleEngine;
  eventListener: EventListenerService;
  auth?: AuthMiddlewareDeps;
  aiDraftGenerator?: StrategyDraftGenerator;
  repositories?: {
    findUserProfileByUid?: typeof findUserProfileByUid;
    upsertUserProfile?: typeof upsertUserProfile;
    deleteStrategyForUser?: typeof deleteStrategyForUser;
    findLatestStrategyByUid?: typeof findLatestStrategyByUid;
    findStrategyByIdForUser?: typeof findStrategyByIdForUser;
    getDefaultConfigForUser?: typeof getDefaultConfigForUser;
    listStrategiesByUid?: typeof listStrategiesByUid;
    upsertStrategy?: typeof upsertStrategy;
    cancelOrderForUser?: typeof cancelOrderForUser;
    listOpenOrdersByUid?: typeof listOpenOrdersByUid;
    saveUserOrder?: typeof saveUserOrder;
    updateExistingOrderState?: typeof updateExistingOrderState;
    findTradeEventForUser?: typeof findTradeEventForUser;
    listTradeEventsByUid?: typeof listTradeEventsByUid;
    createMcpTokenForUser?: typeof createMcpTokenForUser;
    listMcpTokensByUid?: typeof listMcpTokensByUid;
    revokeMcpTokenForUser?: typeof revokeMcpTokenForUser;
  };
}

export function handleRepositoryError(res: Response, err: unknown, fallbackMsg: string): void {
  if (err instanceof ForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof StorageUnavailableError) {
    res.status(503).json({ error: 'Database storage is temporarily unavailable. Please retry.' });
    return;
  }
  if (err instanceof ValidationError || err instanceof PaperTradeValidationError) {
    res.status(400).json({ error: err.message });
    return;
  }
  res.status(400).json({ error: (err as Error).message || fallbackMsg });
}

export function createAgentRunnerApp(deps: AgentRunnerAppDeps): Express {
  const { matchingEngine, priceFeed, contractClient, ruleEngine, eventListener } = deps;
  const authDeps = deps.auth ?? {};
  const repos = {
    findUserProfileByUid: deps.repositories?.findUserProfileByUid ?? findUserProfileByUid,
    upsertUserProfile: deps.repositories?.upsertUserProfile ?? upsertUserProfile,
    deleteStrategyForUser: deps.repositories?.deleteStrategyForUser ?? deleteStrategyForUser,
    findLatestStrategyByUid: deps.repositories?.findLatestStrategyByUid ?? findLatestStrategyByUid,
    findStrategyByIdForUser: deps.repositories?.findStrategyByIdForUser ?? findStrategyByIdForUser,
    getDefaultConfigForUser: deps.repositories?.getDefaultConfigForUser ?? getDefaultConfigForUser,
    listStrategiesByUid: deps.repositories?.listStrategiesByUid ?? listStrategiesByUid,
    upsertStrategy: deps.repositories?.upsertStrategy ?? upsertStrategy,
    cancelOrderForUser: deps.repositories?.cancelOrderForUser ?? cancelOrderForUser,
    listOpenOrdersByUid: deps.repositories?.listOpenOrdersByUid ?? listOpenOrdersByUid,
    saveUserOrder: deps.repositories?.saveUserOrder ?? saveUserOrder,
    updateExistingOrderState:
      deps.repositories?.updateExistingOrderState ?? updateExistingOrderState,
    findTradeEventForUser: deps.repositories?.findTradeEventForUser ?? findTradeEventForUser,
    listTradeEventsByUid: deps.repositories?.listTradeEventsByUid ?? listTradeEventsByUid,
    createMcpTokenForUser: deps.repositories?.createMcpTokenForUser ?? createMcpTokenForUser,
    listMcpTokensByUid: deps.repositories?.listMcpTokensByUid ?? listMcpTokensByUid,
    revokeMcpTokenForUser: deps.repositories?.revokeMcpTokenForUser ?? revokeMcpTokenForUser
  };

  const requireFirebaseAuth = createRequireFirebaseAuth(authDeps);
  const requireStrategiesReadAuth = createRequireFirebaseOrMcpReadAuth(
    'read:strategies',
    authDeps
  );
  const requireOrdersReadAuth = createRequireFirebaseOrMcpReadAuth('read:orders', authDeps);
  const aiDraftGenerator = deps.aiDraftGenerator ?? createStrategyDraftGenerator();

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Public health check only (no user data or protected state)
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Lightweight token verification endpoint for Next.js Route Handlers
  app.get('/api/auth/verify', requireFirebaseAuth, (req, res) => {
    res.json({ ok: true, uid: req.auth!.uid });
  });

  // Verify Firebase ID token and upsert user profile in MongoDB Atlas
  app.post('/api/auth/session', requireFirebaseAuth, async (req, res) => {
    try {
      const user = await repos.upsertUserProfile(req.auth!);
      const latestStrategy = await repos.findLatestStrategyByUid(req.auth!.uid);
      if (latestStrategy) {
        ruleEngine.setUserConfig(req.auth!.uid, latestStrategy);
      }
      res.json({ user });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to save user session');
    }
  });

  // --- Read-Only MCP Connection Token Management (Firebase session required) ---
  app.get('/api/mcp/tokens', requireFirebaseAuth, async (req, res) => {
    try {
      const tokens = await repos.listMcpTokensByUid(req.auth!.uid);
      res.json({ tokens });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load MCP connection tokens');
    }
  });

  app.post('/api/mcp/tokens', requireFirebaseAuth, async (req, res) => {
    try {
      const requestedPerms = req.body?.permissions;
      if (requestedPerms !== undefined) {
        const validRequested =
          Array.isArray(requestedPerms) &&
          requestedPerms.length > 0 &&
          requestedPerms.every((p) => (MCP_READ_PERMISSIONS as readonly string[]).includes(p));
        if (!validRequested) {
          res.status(400).json({
            error:
              'Read-only MCP tokens only support permissions: read:strategies, read:orders'
          });
          return;
        }
      }

      const created = await repos.createMcpTokenForUser(req.auth!.uid, {
        label: req.body?.label,
        ttlDays: req.body?.ttlDays
      });

      res.status(201).json({
        token: created.token,
        tokenMeta: created.metadata
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to generate MCP connection token');
    }
  });

  app.delete('/api/mcp/tokens/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const revoked = await repos.revokeMcpTokenForUser(req.auth!.uid, req.params.id);
      if (!revoked) {
        res.status(404).json({ error: 'MCP connection token not found' });
        return;
      }
      res.json({ success: true, tokenMeta: revoked });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to revoke MCP connection token');
    }
  });

  // Return authenticated user's profile stored in MongoDB Atlas
  app.get('/api/me', requireFirebaseAuth, async (req, res) => {
    try {
      const user = await repos.findUserProfileByUid(req.auth!.uid);
      if (!user) {
        res.status(404).json({ error: 'User profile not found' });
        return;
      }
      res.json({ user });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to fetch user profile');
    }
  });

  // User status & active strategy loaded from MongoDB Atlas
  app.get('/api/status', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const saved = await repos.findLatestStrategyByUid(uid);
      if (saved) {
        ruleEngine.setUserConfig(uid, saved);
      }
      const config = saved || ruleEngine.getUserConfig(uid) || repos.getDefaultConfigForUser(uid);
      const vaultState = await contractClient.getVaultState();

      res.json({
        status: 'online',
        currentPrice: priceFeed.getCurrentPrice(),
        config,
        vault: vaultState,
        vaultAddress: contractClient.vaultAddress
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load status');
    }
  });

  // List user's saved strategies (Firebase session OR read-only MCP token)
  app.get('/api/strategies', requireStrategiesReadAuth, async (req, res) => {
    try {
      const strategies = await repos.listStrategiesByUid(req.auth!.uid);
      res.json({ strategies });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load strategies');
    }
  });

  // Get a single strategy by ID with ownership verification
  app.get('/api/strategies/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const strategy = await repos.findStrategyByIdForUser(req.auth!.uid, req.params.id);
      if (!strategy) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }
      res.json({ strategy });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load strategy');
    }
  });

  // Delete a single strategy by ID with ownership verification
  app.delete('/api/strategies/:id', requireFirebaseAuth, async (req, res) => {
    try {
      const deleted = await repos.deleteStrategyForUser(req.auth!.uid, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Strategy not found' });
        return;
      }
      res.json({ success: true });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to delete strategy');
    }
  });

  // Update & persist Rule Configuration to MongoDB Atlas
  app.post('/api/config', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const saved = await repos.upsertStrategy(uid, req.body);
      ruleEngine.setUserConfig(uid, saved);
      if (saved.vaultAddress) {
        eventListener.setActiveVaultOwnerUid(uid);
        eventListener.startContractWatcher();
      }
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', saved);
      res.json({ success: true, config: saved });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to save strategy configuration');
    }
  });

  // Preview-only AI Strategy Draft via AMD Token Lab (never persists, activates, or trades)
  app.post('/api/ai/strategy-draft', requireFirebaseAuth, async (req, res) => {
    try {
      const result = await aiDraftGenerator(req.body);
      res.json(result);
    } catch (err) {
      if (err instanceof AmdTokenLabError) {
        if (err.code === 'RATE_LIMITED' && err.retryAfterSeconds !== undefined) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.code,
          ...(err.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: err.retryAfterSeconds }
            : {})
        });
        return;
      }
      res.status(503).json({
        error: 'AI strategy draft service is temporarily unavailable.',
        code: 'PROVIDER_UNAVAILABLE'
      });
    }
  });

  // --- Paper Trading Portfolio ($100,000 USD starting balance) & Gemma AI Trade Agent ---
  app.get('/api/paper/portfolio', requireFirebaseAuth, async (req, res) => {
    try {
      const portfolio = await getOrCreatePaperPortfolio(req.auth!.uid);
      res.json({ portfolio });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load paper trading portfolio');
    }
  });

  app.post('/api/paper/trade', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { symbol, side, orderType, quantity, price, source, aiModel, reasoning } = req.body || {};
      const resolvedSymbol = typeof symbol === 'string' && symbol.trim() ? symbol.trim() : 'ETH/USDC';
      const resolvedSide = side === 'SELL' ? 'SELL' : 'BUY';

      const { portfolio, trade } = await executePaperTradeForUser(uid, {
        symbol: resolvedSymbol,
        side: resolvedSide,
        orderType: orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
        quantity: Number(quantity),
        price: Number(price),
        source: source === 'AI_AGENT' || source === 'RULE_TRIGGER' ? source : 'MANUAL',
        aiModel: typeof aiModel === 'string' ? aiModel : undefined,
        reasoning: typeof reasoning === 'string' ? reasoning : undefined
      });

      eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
      await eventListener.pushEventForUser(uid, {
        tradeId: trade.id,
        timestamp: trade.timestamp,
        status: 'EXECUTED',
        asset: trade.symbol,
        action: trade.side,
        amount: trade.quantity,
        price: trade.price,
        reason: trade.reasoning || `Paper ${trade.side} (${trade.source})`
      });

      res.json({ success: true, portfolio, trade });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to execute paper trade');
    }
  });

  app.post('/api/paper/close', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { symbol, price } = req.body || {};
      const resolvedSymbol = String(symbol || '').trim().toUpperCase().replace('_', '/');
      if (!resolvedSymbol) {
        return res.status(400).json({ error: 'symbol is required' });
      }
      const portfolioBefore = await getOrCreatePaperPortfolio(uid);
      const pos = portfolioBefore.positions[resolvedSymbol];
      if (!pos || Math.abs(pos.quantity) < 1e-8) {
        return res.status(404).json({ error: `No open position for ${resolvedSymbol}` });
      }

      const closeSide: 'BUY' | 'SELL' = pos.quantity > 0 ? 'SELL' : 'BUY';
      const closePrice = Number(price) > 0 ? Number(price) : pos.avgEntryPrice;
      const { portfolio, trade } = await executePaperTradeForUser(uid, {
        symbol: resolvedSymbol,
        side: closeSide,
        orderType: 'MARKET',
        quantity: Math.abs(pos.quantity),
        price: closePrice,
        source: 'MANUAL',
        reasoning: `Closed ${pos.quantity > 0 ? 'LONG' : 'SHORT'} position at $${closePrice}`
      });

      eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
      await eventListener.pushEventForUser(uid, {
        tradeId: trade.id,
        timestamp: trade.timestamp,
        status: 'EXECUTED',
        asset: trade.symbol,
        action: trade.side,
        amount: trade.quantity,
        price: trade.price,
        reason: trade.reasoning
      });

      res.json({ success: true, portfolio, trade });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to close paper position');
    }
  });

  app.post('/api/paper/reset', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const portfolio = await resetPaperPortfolioForUser(uid);
      eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
      res.json({ success: true, portfolio });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to reset paper portfolio');
    }
  });

  app.post('/api/ai/paper-trade', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { prompt, activeSymbol, marketPrices, forceExecute, previewOnly } = req.body || {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt instruction is required.' });
      }

      const portfolioBefore = await getOrCreatePaperPortfolio(uid);
      const openSummary =
        Object.values(portfolioBefore.positions)
          .map(
            (p) =>
              `${p.symbol}: ${p.quantity > 0 ? 'LONG' : 'SHORT'} ${Math.abs(p.quantity)} @ $${p.avgEntryPrice}`
          )
          .join('; ') || 'None';

      const safePrices: Record<string, number> =
        marketPrices && typeof marketPrices === 'object'
          ? (marketPrices as Record<string, number>)
          : { 'ETH/USDC': priceFeed.getCurrentPrice() };

      const intent = await interpretPaperTradeWithAi({
        prompt,
        activeSymbol: typeof activeSymbol === 'string' ? activeSymbol : 'ETH/USDC',
        marketPrices: safePrices,
        cashBalanceUsd: portfolioBefore.cashBalanceUsd,
        openPositionsSummary: openSummary,
        openPositions: portfolioBefore.positions
      });

      if (previewOnly === true) {
        return res.json({
          status: 'parsed',
          intent,
          portfolio: portfolioBefore
        });
      }

      const unit = intent.symbol.split('/')[0] || 'ETH';
      const livePrice =
        safePrices[intent.symbol] ||
        safePrices[`${unit}_USDC`] ||
        safePrices[unit] ||
        intent.targetPrice;

      if (intent.orderMode === 'MARKET' || forceExecute === true) {
        const execPrice = livePrice > 0 ? livePrice : intent.targetPrice;
        const { portfolio, trade } = await executePaperTradeForUser(uid, {
          symbol: intent.symbol,
          side: intent.action,
          orderType: 'MARKET',
          quantity: intent.quantity,
          price: execPrice,
          source: 'AI_AGENT',
          aiModel: intent.modelUsed,
          reasoning: intent.reasoning
        });

        eventListener.broadcastToUser(uid, 'PAPER_PORTFOLIO_UPDATED', portfolio);
        await eventListener.pushEventForUser(uid, {
          tradeId: trade.id,
          timestamp: trade.timestamp,
          status: 'EXECUTED',
          asset: trade.symbol,
          action: trade.side,
          amount: trade.quantity,
          price: trade.price,
          reason: `${intent.modelUsed}: ${intent.reasoning}`
        });

        return res.json({
          status: 'executed',
          intent,
          portfolio,
          trade
        });
      }

      // Conditional LIMIT trigger armed for live market watch
      const armedConfig = await repos.upsertStrategy(uid, {
        id: `ai-paper-${unit.toLowerCase()}`,
        name: `${unit} ${intent.action} @ $${intent.targetPrice}`,
        assetPair: intent.symbol,
        action: intent.action,
        tradeAmount: intent.quantity,
        trigger: {
          asset: intent.symbol,
          type: intent.triggerType,
          targetPrice: intent.targetPrice
        },
        spendingCap: {
          maxPerTradeSpend: Math.max(intent.quantity * 2, 1),
          maxTotalSpend: Math.max(intent.quantity * 10, 5),
          currentTotalSpend: 0
        },
        approvalThreshold: {
          thresholdAmount: Math.max(intent.quantity * 5, 2)
        },
        active: true
      });

      ruleEngine.setUserConfig(uid, armedConfig);
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', armedConfig);

      return res.json({
        status: 'rule_armed',
        intent,
        config: armedConfig,
        portfolio: portfolioBefore
      });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to process AI paper trade');
    }
  });

  // Price Nudge & Reset (authenticated simulation controls)
  app.post('/api/price/nudge', requireFirebaseAuth, (req, res) => {
    const delta = Number(req.body.delta) || -20;
    priceFeed.nudgePrice(delta);
    res.json({ success: true, currentPrice: priceFeed.getCurrentPrice() });
  });

  app.post('/api/price/set', requireFirebaseAuth, (req, res) => {
    const price = Number(req.body.price);
    if (!price || isNaN(price)) {
      return res.status(400).json({ error: 'Valid price required' });
    }
    priceFeed.setPrice(price);
    res.json({ success: true, currentPrice: priceFeed.getCurrentPrice() });
  });

  app.post('/api/price/reset', requireFirebaseAuth, (_req, res) => {
    priceFeed.resetToLive();
    res.json({ success: true, mode: 'orderbook' });
  });

  // User-scoped Trade Events loaded from MongoDB Atlas
  app.get('/api/events', requireFirebaseAuth, async (req, res) => {
    try {
      const events = await repos.listTradeEventsByUid(req.auth!.uid, 100);
      res.json({ events });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to load trade events');
    }
  });

  // --- Backpack Exchange Endpoints (authenticated) ---
  app.get('/api/backpack/ticker', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const ticker = await backpackClient.getTicker(symbol);
      res.json(ticker);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/backpack/depth', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const depth = await backpackClient.getDepth(symbol);
      res.json(depth);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/backpack/klines', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const interval = (req.query.interval as string) || '1h';
      const startTime = req.query.startTime ? Number(req.query.startTime) : undefined;
      const endTime = req.query.endTime ? Number(req.query.endTime) : undefined;
      const klines = await backpackClient.getKlines(symbol, interval, startTime, endTime);
      res.json(klines);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/backpack/trades', requireFirebaseAuth, async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || 'ETH_USDC';
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const trades = await backpackClient.getTrades(symbol, limit);
      res.json(trades);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/backpack/sync', requireFirebaseAuth, async (_req, res) => {
    try {
      const price = await priceFeed.syncWithBackpack();
      res.json({ success: true, price });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // --- Order Book Endpoints (authenticated + MongoDB persisted) ---
  app.get('/api/orderbook', requireFirebaseAuth, (_req, res) => {
    const depth = matchingEngine.getDepth(10);
    res.json(depth);
  });

  app.post('/api/orderbook/order', requireFirebaseAuth, async (req, res) => {
    const uid = req.auth!.uid;
    let createdOrderId: string | null = null;
    try {
      const { side, type, price, quantity, symbol } = req.body;
      const result = matchingEngine.createOrder({
        userId: uid,
        symbol: typeof symbol === 'string' && symbol.trim() ? symbol.trim() : undefined,
        side,
        type: type || 'LIMIT',
        price: price ? Number(price) : undefined,
        quantity: Number(quantity)
      });
      createdOrderId = result.order.id;

      // Persist the order to MongoDB before reporting success
      const persistedOrder = await repos.saveUserOrder(uid, result.order);

      // Update any user-owned maker orders that matched
      for (const fill of result.fills) {
        const maker = matchingEngine.getOrderById(fill.makerOrderId);
        if (maker && maker.userId !== 'market-maker') {
          await repos.updateExistingOrderState(maker);
        }
      }

      // If order produced fills, persist a trade execution event for the user as well
      if (result.fills.length > 0) {
        const totalFilled = result.fills.reduce((sum, f) => sum + f.quantity, 0);
        const lastFill = result.fills[result.fills.length - 1];
        await eventListener.pushEventForUser(uid, {
          tradeId: `FILL-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: 'EXECUTED',
          asset: result.order.symbol,
          action: result.order.side,
          amount: Number(totalFilled.toFixed(4)),
          price: lastFill.price
        });
      }

      res.json({
        success: true,
        order: persistedOrder,
        fills: result.fills,
        depth: matchingEngine.getDepth(10)
      });
    } catch (err) {
      if (createdOrderId) {
        matchingEngine.cancelOrder(createdOrderId);
      }
      handleRepositoryError(res, err, 'Failed to place order');
    }
  });

  app.post('/api/orderbook/cancel', requireFirebaseAuth, async (req, res) => {
    try {
      const { orderId } = req.body;
      if (!orderId) {
        return res.status(400).json({ error: 'orderId required' });
      }
      const uid = req.auth!.uid;
      const status = await repos.cancelOrderForUser(uid, String(orderId));
      if (status === 'NOT_FOUND') {
        return res.status(404).json({ error: 'Order not found' });
      }
      matchingEngine.cancelOrder(String(orderId));
      res.json({ success: true });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to cancel order');
    }
  });

  // List user's open orders (Firebase session OR read-only MCP token)
  app.get('/api/orderbook/orders', requireOrdersReadAuth, async (req, res) => {
    try {
      const orders = await repos.listOpenOrdersByUid(req.auth!.uid);
      res.json({ orders });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to fetch open orders');
    }
  });

  // Trade Approval (Human in the Loop, ownership verified & persisted)
  app.post('/api/trade/approve', requireFirebaseAuth, async (req, res) => {
    try {
      const { tradeId } = req.body;
      if (!tradeId) {
        return res.status(400).json({ error: 'tradeId required' });
      }
      const uid = req.auth!.uid;
      const idStr = String(tradeId);
      const existing = await repos.findTradeEventForUser(uid, idStr);
      if (!existing) {
        return res.status(404).json({ error: 'Pending trade not found' });
      }

      const isNumericId = /^\d+$/.test(idStr);
      if (isNumericId && contractClient.vaultAddress) {
        const result = await contractClient.approveTrade(idStr);
        return res.json({ success: true, txHash: result.hash });
      }

      const txHash =
        '0x' +
        Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
      const approvedEvent = await eventListener.pushEventForUser(uid, {
        tradeId: idStr,
        timestamp: Date.now(),
        status: 'APPROVED',
        asset: existing.asset,
        action: existing.action,
        amount: existing.amount,
        price: existing.price,
        txHash
      });

      res.json({ success: true, txHash: approvedEvent.txHash, event: approvedEvent });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to approve trade');
    }
  });

  // Reject Pending Trade (Human in the Loop, ownership verified & persisted)
  app.post('/api/trade/reject', requireFirebaseAuth, async (req, res) => {
    try {
      const { tradeId, reason } = req.body;
      if (!tradeId) {
        return res.status(400).json({ error: 'tradeId required' });
      }
      const uid = req.auth!.uid;
      const idStr = String(tradeId);
      const rejectReason = reason || 'Manually rejected by owner';
      const existing = await repos.findTradeEventForUser(uid, idStr);
      if (!existing) {
        return res.status(404).json({ error: 'Pending trade not found' });
      }

      const isNumericId = /^\d+$/.test(idStr);
      if (isNumericId && contractClient.vaultAddress) {
        const result = await contractClient.rejectTrade(idStr, rejectReason);
        return res.json({ success: true, txHash: result.hash });
      }

      const rejectedEvent = await eventListener.pushEventForUser(uid, {
        tradeId: idStr,
        timestamp: Date.now(),
        status: 'REJECTED',
        asset: existing.asset,
        action: existing.action,
        amount: existing.amount,
        price: existing.price,
        reason: rejectReason
      });

      res.json({ success: true, event: rejectedEvent });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to reject trade');
    }
  });

  // Emergency Kill Switch (persists deactivated strategy + kill event for user)
  app.post('/api/kill-switch', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const saved = await repos.upsertStrategy(uid, { active: false });
      ruleEngine.setUserConfig(uid, saved);
      eventListener.broadcastToUser(uid, 'CONFIG_UPDATED', saved);

      if (contractClient.vaultAddress) {
        const result = await contractClient.killSwitch();
        return res.json({ success: true, txHash: result.hash });
      }

      const killEvent = await eventListener.pushEventForUser(uid, {
        tradeId: `KILL-${Date.now().toString().slice(-4)}`,
        timestamp: Date.now(),
        status: 'KILLED',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: 5.0,
        price: 0,
        reason: 'Emergency kill-switch executed. Agent halted.'
      });
      res.json({ success: true, event: killEvent });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to execute kill switch');
    }
  });

  // Simulate trade event (authenticated & persisted to MongoDB Atlas)
  app.post('/api/simulate-trade', requireFirebaseAuth, async (req, res) => {
    try {
      const uid = req.auth!.uid;
      const { amount, price, status, reason } = req.body;
      const simulated = await eventListener.pushEventForUser(uid, {
        tradeId: `SIM-${Date.now().toString().slice(-4)}`,
        timestamp: Date.now(),
        status: status || 'EXECUTED',
        asset: 'ETH/USDC',
        action: (req.body.action || 'BUY') as 'BUY' | 'SELL',
        amount: Number(amount) || 0.4,
        price: Number(price) || priceFeed.getCurrentPrice(),
        txHash:
          '0x' +
          Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
        reason
      });
      res.json({ success: true, event: simulated });
    } catch (err) {
      handleRepositoryError(res, err, 'Failed to simulate trade');
    }
  });

  return app;
}
