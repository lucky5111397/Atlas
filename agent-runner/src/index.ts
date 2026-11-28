import './env.js';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { MatchingEngine } from './orderbook/matchingEngine.js';
import { PriceFeedService, type PriceTick } from './priceFeed.js';
import { ContractClient } from './contractClient.js';
import { RuleEngine } from './ruleEngine.js';
import { EventListenerService } from './eventListener.js';
import { listActiveStrategies } from './db/strategyRepository.js';
import { executePaperTradeForUser } from './db/paperPortfolioRepository.js';
import { createAgentRunnerApp } from './app.js';

const PORT = Number(process.env.AGENT_RUNNER_PORT || 3001);

// Core engine instances
const matchingEngine = new MatchingEngine('ETH/USDC', 3045.0);
const priceFeed = new PriceFeedService(matchingEngine);
const contractClient = new ContractClient(process.env.VAULT_ADDRESS || '');
const ruleEngine = new RuleEngine(contractClient, matchingEngine);
priceFeed.setExtraPairsProvider(() => ruleEngine.getActiveAssetPairs());
const eventListener = new EventListenerService(contractClient);

const app = createAgentRunnerApp({
  matchingEngine,
  priceFeed,
  contractClient,
  ruleEngine,
  eventListener
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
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
    if (!result.error && result.amount && result.amount > 0) {
      try {
        const { portfolio } = await executePaperTradeForUser(result.firebaseUid, {
          symbol: tick.asset || 'ETH/USDC',
          side: result.action || 'BUY',
          orderType: 'LIMIT',
          quantity: result.amount,
          price: result.price || tick.price,
          source: 'RULE_TRIGGER',
          reasoning: `Triggered rule at $${result.price || tick.price}`
        });
        eventListener.broadcastToUser(
          result.firebaseUid,
          'PAPER_PORTFOLIO_UPDATED',
          portfolio
        );
      } catch (paperErr) {
        console.warn(
          '[rule-engine] paper execution skipped:',
          (paperErr as Error).message
        );
      }
    }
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
