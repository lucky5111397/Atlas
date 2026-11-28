import './env.js';
import http from 'node:http';
import express, { type Response } from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import { MatchingEngine } from './orderbook/matchingEngine.js';
import { PriceFeedService, type PriceTick } from './priceFeed.js';
import { ContractClient } from './contractClient.js';
import { RuleEngine } from './ruleEngine.js';
import { EventListenerService } from './eventListener.js';
import { backpackClient } from './backpackClient.js';
import { requireFirebaseAuth } from './middleware/requireFirebaseAuth.js';
import { ForbiddenError, StorageUnavailableError } from './db/mongoClient.js';
import { findUserProfileByUid, upsertUserProfile } from './db/userRepository.js';
import {
  deleteStrategyForUser,
  findLatestStrategyByUid,
  findStrategyByIdForUser,
  getDefaultConfigForUser,
  listActiveStrategies,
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

const PORT = Number(process.env.AGENT_RUNNER_PORT || 3001);

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Core engine instances
const matchingEngine = new MatchingEngine('ETH/USDC', 3045.0);
const priceFeed = new PriceFeedService(matchingEngine);
const contractClient = new ContractClient(process.env.VAULT_ADDRESS || '');
const ruleEngine = new RuleEngine(contractClient, matchingEngine);
const eventListener = new EventListenerService(contractClient);

eventListener.attachWebSocketServer(wss);

function handleRepositoryError(res: Response, err: unknown, fallbackMsg: string): void {
  if (err instanceof ForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof StorageUnavailableError) {
    res.status(503).json({ error: 'Database storage is temporarily unavailable. Please retry.' });
    return;
  }
  res.status(400).json({ error: (err as Error).message || fallbackMsg });
}

// Stream authenticated market events over WebSocket
matchingEngine.on('depth', (depth) => {
  eventListener.broadcast('ORDERBOOK_UPDATE', depth);
});

matchingEngine.on('trades', (fills) => {
  eventListener.broadcast('TRADE_FILLS', fills);
});

priceFeed.on('price', async (tick: PriceTick) => {
  eventListener.broadcast('PRICE_TICK', tick);

  const results = await ruleEngine.evaluateAll(tick);
  for (const result of results) {
    eventListener.broadcastToUser(result.firebaseUid, 'RULE_TRIGGERED', result);
    if (!result.txHash) {
      try {
        await eventListener.pushEventForUser(result.firebaseUid, {
          tradeId: `ORD-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: result.error ? 'REJECTED' : 'EXECUTED',
          asset: tick.asset,
          action: result.action || 'BUY',
          amount: result.amount || 0,
          price: result.price || tick.price,
          reason: result.error
        });
      } catch (err) {
        console.warn('[rule-engine] failed to persist triggered trade event:', (err as Error).message);
      }
    }
  }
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
    const user = await upsertUserProfile(req.auth!);
    const latestStrategy = await findLatestStrategyByUid(req.auth!.uid);
    if (latestStrategy) {
      ruleEngine.setUserConfig(req.auth!.uid, latestStrategy);
    }
    res.json({ user });
  } catch (err) {
    handleRepositoryError(res, err, 'Failed to save user session');
  }
});

// Return authenticated user's profile stored in MongoDB Atlas
app.get('/api/me', requireFirebaseAuth, async (req, res) => {
  try {
    const user = await findUserProfileByUid(req.auth!.uid);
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
    const saved = await findLatestStrategyByUid(uid);
    if (saved) {
      ruleEngine.setUserConfig(uid, saved);
    }
    const config = saved || ruleEngine.getUserConfig(uid) || getDefaultConfigForUser(uid);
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

// List user's saved strategies
app.get('/api/strategies', requireFirebaseAuth, async (req, res) => {
  try {
    const strategies = await listStrategiesByUid(req.auth!.uid);
    res.json({ strategies });
  } catch (err) {
    handleRepositoryError(res, err, 'Failed to load strategies');
  }
});

// Get a single strategy by ID with ownership verification
app.get('/api/strategies/:id', requireFirebaseAuth, async (req, res) => {
  try {
    const strategy = await findStrategyByIdForUser(req.auth!.uid, req.params.id);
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
    const deleted = await deleteStrategyForUser(req.auth!.uid, req.params.id);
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
    const saved = await upsertStrategy(uid, req.body);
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
    const events = await listTradeEventsByUid(req.auth!.uid, 100);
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
    const { side, type, price, quantity } = req.body;
    const result = matchingEngine.createOrder({
      userId: uid,
      side,
      type: type || 'LIMIT',
      price: price ? Number(price) : undefined,
      quantity: Number(quantity)
    });
    createdOrderId = result.order.id;

    // Persist the order to MongoDB before reporting success
    const persistedOrder = await saveUserOrder(uid, result.order);

    // Update any user-owned maker orders that matched
    for (const fill of result.fills) {
      const maker = matchingEngine.getOrderById(fill.makerOrderId);
      if (maker && maker.userId !== 'market-maker') {
        await updateExistingOrderState(maker);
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
    const status = await cancelOrderForUser(uid, String(orderId));
    if (status === 'NOT_FOUND') {
      return res.status(404).json({ error: 'Order not found' });
    }
    matchingEngine.cancelOrder(String(orderId));
    res.json({ success: true });
  } catch (err) {
    handleRepositoryError(res, err, 'Failed to cancel order');
  }
});

app.get('/api/orderbook/orders', requireFirebaseAuth, async (req, res) => {
  try {
    const orders = await listOpenOrdersByUid(req.auth!.uid);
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
    const existing = await findTradeEventForUser(uid, idStr);
    if (!existing) {
      return res.status(404).json({ error: 'Pending trade not found' });
    }

    const isNumericId = /^\d+$/.test(idStr);
    if (isNumericId && contractClient.vaultAddress) {
      const result = await contractClient.approveTrade(idStr);
      return res.json({ success: true, txHash: result.hash });
    }

    const txHash =
      '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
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
    const existing = await findTradeEventForUser(uid, idStr);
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
    const saved = await upsertStrategy(uid, { active: false });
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
      txHash: '0x' + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join(''),
      reason
    });
    res.json({ success: true, event: simulated });
  } catch (err) {
    handleRepositoryError(res, err, 'Failed to simulate trade');
  }
});

async function hydrateActiveStrategies(): Promise<void> {
  try {
    const active = await listActiveStrategies();
    for (const strategy of active) {
      ruleEngine.setUserConfig(strategy.firebaseUid, strategy);
    }
    if (active.length > 0) {
      console.log(`[db] Hydrated ${active.length} active strategy record(s) from MongoDB Atlas`);
    }
  } catch (err) {
    console.warn('[db] Skipping initial strategy hydration:', (err as Error).message);
  }
}

server.listen(PORT, () => {
  console.log(`Agent runner + Matching Engine listening on port ${PORT} (ws enabled)`);
  void hydrateActiveStrategies();
  priceFeed.start(3000);
  eventListener.startContractWatcher();
});
