import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPaperTradeToState,
  createInitialPaperPortfolio,
  PAPER_STARTING_BALANCE_USD,
  PaperTradeValidationError
} from './db/paperPortfolioRepository.js';
import { interpretPaperTradeWithAi } from './ai/paperTradeAgent.js';
import type { AmdTokenLabClient } from './ai/amdTokenLabClient.js';

test('paper portfolio supports $100,000 start, BUY deduction, partial SELL PnL, and insufficient cash rejection', () => {
  const initial = createInitialPaperPortfolio('test-user-1');
  assert.equal(initial.startingBalanceUsd, PAPER_STARTING_BALANCE_USD);
  assert.equal(initial.cashBalanceUsd, 100_000);
  assert.equal(initial.realizedPnlUsd, 0);

  // 1. Buy 10 SOL at $70 -> deducts $700 -> $99,300 cash remaining
  const buyStep = applyPaperTradeToState(initial, {
    symbol: 'SOL/USDC',
    side: 'BUY',
    orderType: 'MARKET',
    quantity: 10,
    price: 70,
    source: 'AI_AGENT',
    aiModel: 'Gemma-4-31B-IT',
    reasoning: 'Buy 10 SOL at $70'
  });
  assert.equal(buyStep.nextState.cashBalanceUsd, 99_300);
  assert.equal(buyStep.nextState.positions['SOL/USDC']?.quantity, 10);
  assert.equal(buyStep.nextState.positions['SOL/USDC']?.avgEntryPrice, 70);
  assert.equal(buyStep.trade.notionalUsd, 700);
  assert.equal(buyStep.trade.realizedPnlUsd, 0);

  // 2. Partial sell 4 SOL at $75 -> receives $300, realizes +$20 PnL
  const sellStep = applyPaperTradeToState(buyStep.nextState, {
    symbol: 'SOL/USDC',
    side: 'SELL',
    orderType: 'MARKET',
    quantity: 4,
    price: 75,
    source: 'MANUAL'
  });
  assert.equal(sellStep.nextState.cashBalanceUsd, 99_600);
  assert.equal(sellStep.nextState.realizedPnlUsd, 20);
  assert.equal(sellStep.trade.realizedPnlUsd, 20);
  assert.equal(sellStep.nextState.positions['SOL/USDC']?.quantity, 6);

  // Mark-to-market equity reconciliation at $75:
  // cash (99,600) + remaining position value (6 * 75 = 450) = 100,050 = 100,000 + realized (20) + unrealized (30)
  const remainingPos = sellStep.nextState.positions['SOL/USDC']!;
  const liveEquity = sellStep.nextState.cashBalanceUsd + remainingPos.quantity * 75;
  assert.equal(liveEquity, 100_050);

  // 3. Reject trade exceeding remaining paper USD cash balance
  assert.throws(
    () =>
      applyPaperTradeToState(sellStep.nextState, {
        symbol: 'BTC/USDC',
        side: 'BUY',
        orderType: 'MARKET',
        quantity: 2,
        price: 60_000,
        source: 'MANUAL'
      }),
    PaperTradeValidationError
  );
});

test('paper portfolio supports SHORT SELL and cover BUY PnL accounting', () => {
  const initial = createInitialPaperPortfolio('test-user-2');

  // 1. Short sell 0.1 BTC at $60,000 -> locks $6,000 1x collateral from $100,000 cash -> $94,000
  const shortStep = applyPaperTradeToState(initial, {
    symbol: 'BTC/USDC',
    side: 'SELL',
    orderType: 'MARKET',
    quantity: 0.1,
    price: 60_000,
    source: 'AI_AGENT',
    aiModel: 'Gemma-4-31B-IT'
  });
  assert.equal(shortStep.nextState.cashBalanceUsd, 94_000);
  assert.equal(shortStep.nextState.positions['BTC/USDC']?.quantity, -0.1);
  assert.equal(shortStep.nextState.positions['BTC/USDC']?.avgEntryPrice, 60_000);

  // 2. Cover 0.1 BTC at $59,000 -> releases $6,000 collateral + $100 profit -> $100,100 cash
  const coverStep = applyPaperTradeToState(shortStep.nextState, {
    symbol: 'BTC/USDC',
    side: 'BUY',
    orderType: 'MARKET',
    quantity: 0.1,
    price: 59_000,
    source: 'MANUAL'
  });
  assert.equal(coverStep.nextState.cashBalanceUsd, 100_100);
  assert.equal(coverStep.nextState.realizedPnlUsd, 100);
  assert.equal(coverStep.trade.realizedPnlUsd, 100);
  assert.equal(coverStep.nextState.positions['BTC/USDC'], undefined);
});

test('interpretPaperTradeWithAi falls back deterministically when client is not configured', async () => {
  const disabledClient = {
    model: 'Gemma-4-31B-IT',
    isConfigured: () => false,
    createChatCompletion: async () => {
      throw new Error('Should not be called');
    }
  } as unknown as AmdTokenLabClient;

  // Immediate buy ("buy sol at 71" when live SOL is 70.085)
  const immediateIntent = await interpretPaperTradeWithAi(
    {
      prompt: 'buy sol at 71',
      activeSymbol: 'ETH/USDC',
      marketPrices: { 'SOL/USDC': 70.085, 'ETH/USDC': 1643.12 },
      cashBalanceUsd: 100_000,
      openPositionsSummary: 'None'
    },
    disabledClient
  );
  assert.equal(immediateIntent.action, 'BUY');
  assert.equal(immediateIntent.symbol, 'SOL/USDC');
  assert.equal(immediateIntent.orderMode, 'MARKET');
  assert.equal(immediateIntent.targetPrice, 70.085);
  assert.equal(immediateIntent.modelUsed, 'Atlas-Rule-Fallback');
  assert.ok(immediateIntent.quantity > 0);

  // Conditional dip buy ("buy 10 SOL at 65" when live SOL is 70)
  const limitBuyIntent = await interpretPaperTradeWithAi(
    {
      prompt: 'buy 10 SOL at 65',
      activeSymbol: 'SOL/USDC',
      marketPrices: { 'SOL/USDC': 70 },
      cashBalanceUsd: 100_000,
      openPositionsSummary: 'None'
    },
    disabledClient
  );
  assert.equal(limitBuyIntent.action, 'BUY');
  assert.equal(limitBuyIntent.symbol, 'SOL/USDC');
  assert.equal(limitBuyIntent.orderMode, 'LIMIT');
  assert.equal(limitBuyIntent.quantity, 10);
  assert.equal(limitBuyIntent.targetPrice, 65);
  assert.equal(limitBuyIntent.triggerType, 'PRICE_BELOW');

  // USD spend before token ("Buy $2500 of ETH") must NOT confuse $2500 with price
  const usdSpendIntent = await interpretPaperTradeWithAi(
    {
      prompt: 'Buy $2500 of ETH',
      activeSymbol: 'SOL/USDC',
      marketPrices: { 'ETH/USDC': 2000, 'SOL/USDC': 70 },
      cashBalanceUsd: 100_000,
      openPositionsSummary: 'None'
    },
    disabledClient
  );
  assert.equal(usdSpendIntent.action, 'BUY');
  assert.equal(usdSpendIntent.symbol, 'ETH/USDC');
  assert.equal(usdSpendIntent.orderMode, 'MARKET');
  assert.equal(usdSpendIntent.quantity, 1.25);
  assert.equal(usdSpendIntent.targetPrice, 2000);

  // "sell all SOL" resolves full held position quantity
  const sellAllIntent = await interpretPaperTradeWithAi(
    {
      prompt: 'sell all SOL',
      activeSymbol: 'ETH/USDC',
      marketPrices: { 'SOL/USDC': 75 },
      cashBalanceUsd: 99_300,
      openPositionsSummary: 'SOL/USDC: LONG 12.5 @ $70',
      openPositions: { 'SOL/USDC': { quantity: 12.5, avgEntryPrice: 70 } }
    },
    disabledClient
  );
  assert.equal(sellAllIntent.action, 'SELL');
  assert.equal(sellAllIntent.symbol, 'SOL/USDC');
  assert.equal(sellAllIntent.orderMode, 'MARKET');
  assert.equal(sellAllIntent.quantity, 12.5);

  // "buy the 1000 SOL" honors exact quantity 1000
  const bulkSolIntent = await interpretPaperTradeWithAi(
    {
      prompt: 'buy the 1000 SOL',
      activeSymbol: 'ETH/USDC',
      marketPrices: { 'SOL/USDC': 70 },
      cashBalanceUsd: 100_000,
      openPositionsSummary: 'None'
    },
    disabledClient
  );
  assert.equal(bulkSolIntent.action, 'BUY');
  assert.equal(bulkSolIntent.symbol, 'SOL/USDC');
  assert.equal(bulkSolIntent.orderMode, 'MARKET');
  assert.equal(bulkSolIntent.quantity, 1000);

  // "cancel SOL trade" resolves CANCEL on SOL/USDC
  const cancelSolIntent = await interpretPaperTradeWithAi(
    {
      prompt: 'cancel SOL trade',
      activeSymbol: 'ETH/USDC',
      marketPrices: { 'SOL/USDC': 70 },
      cashBalanceUsd: 30_000,
      openPositionsSummary: 'SOL/USDC: LONG 1000 @ $70'
    },
    disabledClient
  );
  assert.equal(cancelSolIntent.action, 'CANCEL');
  assert.equal(cancelSolIntent.symbol, 'SOL/USDC');

  // Panel options override prompt seamlessly when applyOverrides is true
  const overriddenIntent = await interpretPaperTradeWithAi(
    {
      prompt: '',
      activeSymbol: 'ETH/USDC',
      marketPrices: { 'SOL/USDC': 70 },
      cashBalanceUsd: 100_000,
      openPositionsSummary: 'None',
      constraints: {
        action: 'BUY',
        symbol: 'SOL/USDC',
        orderMode: 'MARKET',
        quantity: 250,
        maxBudgetUsd: 25_000,
        applyOverrides: true
      }
    },
    disabledClient
  );
  assert.equal(overriddenIntent.action, 'BUY');
  assert.equal(overriddenIntent.symbol, 'SOL/USDC');
  assert.equal(overriddenIntent.quantity, 250);
  assert.equal(overriddenIntent.orderMode, 'MARKET');
});

test('interpretPaperTradeWithAi parses mocked Gemma-4-31B-IT JSON response cleanly', async () => {
  const mockClient = {
    model: 'Gemma-4-31B-IT',
    isConfigured: () => true,
    createChatCompletion: async () =>
      JSON.stringify({
        action: 'SELL',
        symbol: 'ETH/USDC',
        orderMode: 'LIMIT',
        quantity: 2,
        targetPrice: 1850,
        triggerType: 'PRICE_ABOVE',
        reasoning: 'Taking profit on 2 ETH at $1,850.'
      })
  } as unknown as AmdTokenLabClient;

  const intent = await interpretPaperTradeWithAi(
    {
      prompt: 'sell 2 ETH at $1850',
      activeSymbol: 'ETH/USDC',
      marketPrices: { 'ETH/USDC': 1643.12 },
      cashBalanceUsd: 100_000,
      openPositionsSummary: 'ETH/USDC: 2 ETH @ $1600'
    },
    mockClient
  );

  assert.equal(intent.action, 'SELL');
  assert.equal(intent.symbol, 'ETH/USDC');
  assert.equal(intent.orderMode, 'LIMIT');
  assert.equal(intent.quantity, 2);
  assert.equal(intent.targetPrice, 1850);
  assert.equal(intent.triggerType, 'PRICE_ABOVE');
  assert.equal(intent.modelUsed, 'Gemma-4-31B-IT');
  assert.equal(intent.reasoning, 'Taking profit on 2 ETH at $1,850.');
});

test('applyPaperTradeToState rejects LIMIT orders in paper mode', () => {
  const initial = createInitialPaperPortfolio('test-user-limit');
  assert.throws(
    () =>
      applyPaperTradeToState(initial, {
        symbol: 'ETH/USDC',
        side: 'BUY',
        orderType: 'LIMIT',
        quantity: 1,
        price: 2500,
        source: 'MANUAL'
      }),
    PaperTradeValidationError
  );
  assert.equal(initial.cashBalanceUsd, PAPER_STARTING_BALANCE_USD);
});
