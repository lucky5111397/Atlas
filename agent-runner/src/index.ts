import './env.js';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { MatchingEngine } from './orderbook/matchingEngine.js';
import { hydrateOpenOrders } from './orderbook/hydrate.js';
import { PriceFeedService, type PriceTick } from './priceFeed.js';
import { ContractClient } from './contractClient.js';
import { RuleEngine } from './ruleEngine.js';
import { EventListenerService } from './eventListener.js';
import { listActiveStrategies } from './db/strategyRepository.js';
import { executePaperTradeForUser } from './db/paperPortfolioRepository.js';
import { appendAuditEvent } from './db/auditRepository.js';
import { generateCorrelationId } from './db/paperPreviewRepository.js';
import { createAgentRunnerApp } from './app.js';
import { isOriginAllowed } from './security/originAllowlist.js';

const PORT = Number(process.env.PORT || process.env.AGENT_RUNNER_PORT || 3001);

// Core engine instances
const matchingEngine = new MatchingEngine('ETH/USDC', 3045.0);
const priceFeed = new PriceFeedService(matchingEngine);
const contractClient = new ContractClient(process.env.VAULT_ADDRESS || '');
const ruleEngine = new RuleEngine(contractClient, matchingEngine);
priceFeed.setExtraPairsProvider(() => ruleEngine.getActiveAssetPairs());
const eventListener = new EventListenerService(contractClient);
eventListener.setAuditAppender(appendAuditEvent);

const app = createAgentRunnerApp({
  matchingEngine,
  priceFeed,
  contractClient,
  ruleEngine,
  eventListener
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  maxPayload: 16 * 1024,
  verifyClient: ({ origin }: { origin: string }) => isOriginAllowed(origin, true)
});
eventListener.attachWebSocketServer(wss);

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
    const correlationId = result.correlationId || generateCorrelationId();

    if (result.outcome === 'PENDING_APPROVAL') {
      try {
        await eventListener.pushEventForUser(result.firebaseUid, {
          tradeId: result.tradeId || `PND-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: 'PENDING_APPROVAL',
          asset: tick.asset,
          action: result.action || 'BUY',
          amount: result.amount || 0,
          price: result.price || tick.price,
          txHash: result.txHash,
          reason: result.reason,
          mode: 'VAULT',
          verifiedOnChain: true,
          correlationId
        });
        await appendAuditEvent({
          firebaseUid: result.firebaseUid,
          correlationId,
          actorType: 'RULE_ENGINE',
          mode: 'VAULT',
          eventType: 'RULE_TRIGGERED',
          status: 'PENDING_APPROVAL',
          outcome: 'PENDING_APPROVAL',
          symbol: tick.asset,
          side: result.action,
          quantity: result.amount,
          price: result.price || tick.price,
          priceSource: 'on_chain',
          strategyId: result.strategyId,
          tradeId: result.tradeId,
          txHash: result.txHash,
          reason: result.reason,
          verification: { verified: true, source: 'AgentVault' }
        });
      } catch (err) {
        console.warn('[rule-engine] failed to record pending approval event:', (err as Error).message);
      }
      continue;
    }

    if (result.error || result.outcome === 'REJECTED' || result.outcome === 'FAILED') {
      try {
        await eventListener.pushEventForUser(result.firebaseUid, {
          tradeId: result.tradeId || `REJ-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: 'REJECTED',
          asset: tick.asset,
          action: result.action || 'BUY',
          amount: result.amount || 0,
          price: result.price || tick.price,
          txHash: result.txHash,
          reason: result.error || result.reason,
          mode: result.executionMode,
          verifiedOnChain: result.executionMode === 'VAULT' && Boolean(result.txHash),
          correlationId
        });
        await appendAuditEvent({
          firebaseUid: result.firebaseUid,
          correlationId,
          actorType: 'RULE_ENGINE',
          mode: result.executionMode,
          eventType: 'RULE_TRIGGERED',
          status: 'REJECTED',
          outcome: 'REJECTED',
          symbol: tick.asset,
          side: result.action,
          quantity: result.amount,
          price: result.price || tick.price,
          priceSource: result.executionMode === 'VAULT' ? 'on_chain' : tick.source,
          strategyId: result.strategyId,
          tradeId: result.tradeId,
          txHash: result.txHash,
          reason: result.error || result.reason
        });
      } catch (err) {
        console.warn('[rule-engine] failed to persist rejection event:', (err as Error).message);
      }
      continue;
    }

    // Executed path
    let paperFailedReason: string | null = null;
    if (result.amount && result.amount > 0) {
      try {
        const execPrice = result.price || tick.price;
        const { portfolioBefore, portfolio, trade } = await executePaperTradeForUser(
          result.firebaseUid,
          {
            symbol: tick.asset || 'ETH/USDC',
            side: result.action || 'BUY',
            orderType: 'MARKET',
            quantity: result.amount,
            price: execPrice,
            source: 'RULE_TRIGGER',
            reasoning: `Triggered rule ${result.strategyName || result.strategyId} at $${execPrice}`,
            correlationId
          }
        );

        eventListener.broadcastToUser(
          result.firebaseUid,
          'PAPER_PORTFOLIO_UPDATED',
          portfolio
        );

        const posBefore = portfolioBefore.positions[trade.symbol] ?? null;
        const posAfter = portfolio.positions[trade.symbol] ?? null;
        await appendAuditEvent({
          firebaseUid: result.firebaseUid,
          correlationId,
          actorType: 'RULE_ENGINE',
          mode: result.executionMode,
          eventType: 'RULE_TRIGGERED',
          status: 'EXECUTED',
          outcome: 'EXECUTED',
          symbol: trade.symbol,
          side: trade.side,
          quantity: trade.quantity,
          price: trade.price,
          priceSource: result.executionMode === 'VAULT' ? 'on_chain' : tick.source,
          strategyId: result.strategyId,
          tradeId: result.tradeId || trade.id,
          txHash: result.txHash,
          cashBeforeUsd: portfolioBefore.cashBalanceUsd,
          cashAfterUsd: portfolio.cashBalanceUsd,
          positionBefore: posBefore
            ? { quantity: posBefore.quantity, avgEntryPrice: posBefore.avgEntryPrice }
            : null,
          positionAfter: posAfter
            ? { quantity: posAfter.quantity, avgEntryPrice: posAfter.avgEntryPrice }
            : null,
          reason: trade.reasoning,
          verification:
            result.executionMode === 'VAULT'
              ? { verified: true, source: 'AgentVault' }
              : { verified: true, source: tick.source }
        });
      } catch (paperErr) {
        paperFailedReason = (paperErr as Error).message;
        console.warn('[rule-engine] paper execution failed:', paperFailedReason);
        await appendAuditEvent({
          firebaseUid: result.firebaseUid,
          correlationId,
          actorType: 'RULE_ENGINE',
          mode: result.executionMode,
          eventType: 'RULE_TRIGGERED',
          status: 'REJECTED',
          outcome: 'FAILED',
          symbol: tick.asset,
          side: result.action,
          quantity: result.amount,
          price: result.price || tick.price,
          priceSource: tick.source,
          strategyId: result.strategyId,
          reason: `Paper execution failed: ${paperFailedReason}`
        }).catch(() => {});
      }
    }

    if (!result.txHash) {
      try {
        await eventListener.pushEventForUser(result.firebaseUid, {
          tradeId: `ORD-${Date.now().toString().slice(-4)}`,
          timestamp: Date.now(),
          status: paperFailedReason ? 'REJECTED' : 'EXECUTED',
          asset: tick.asset,
          action: result.action || 'BUY',
          amount: result.amount || 0,
          price: result.price || tick.price,
          reason: paperFailedReason || result.reason,
          mode: result.executionMode,
          correlationId
        });
      } catch (err) {
        console.warn('[rule-engine] failed to persist triggered trade event:', (err as Error).message);
      }
    }
  }
});

async function hydrateStartupState(): Promise<void> {
  try {
    const active = await listActiveStrategies();
    for (const strategy of active) {
      ruleEngine.setUserConfig(strategy.firebaseUid, strategy);
      if (strategy.executionMode === 'VAULT' && strategy.vaultAddress) {
        eventListener.watchVaultForUser(strategy.firebaseUid, strategy.vaultAddress);
      }
    }
    if (active.length > 0) {
      console.log(`[db] Hydrated ${active.length} active strategy record(s) from MongoDB Atlas`);
    }
  } catch (err) {
    console.warn('[db] Skipping initial strategy hydration:', (err as Error).message);
  }

  try {
    const hydratedOrders = await hydrateOpenOrders(matchingEngine);
    if (hydratedOrders > 0) {
      console.log(`[db] Hydrated ${hydratedOrders} resting LIMIT order(s) into MatchingEngine`);
    }
  } catch (err) {
    console.warn('[db] Skipping initial orderbook hydration:', (err as Error).message);
  }
}

server.listen(PORT, () => {
  console.log(`Agent runner + Matching Engine listening on port ${PORT} (ws enabled)`);
  void hydrateStartupState();
  priceFeed.start(3000);
  eventListener.startContractWatcher();
});
