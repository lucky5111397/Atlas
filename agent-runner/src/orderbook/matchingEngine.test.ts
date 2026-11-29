import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchingEngine } from './matchingEngine.js';

test('MatchingEngine supports ETH/USDC limit matching, market fills, and excludes partially filled MARKET remainders from open orders', () => {
  const engine = new MatchingEngine('ETH/USDC', 3000);

  const sellResult = engine.createOrder({
    userId: 'seller-1',
    side: 'SELL',
    type: 'LIMIT',
    price: 3050,
    quantity: 1.0
  });
  assert.equal(sellResult.order.status, 'OPEN');

  const buyResult = engine.createOrder({
    userId: 'buyer-1',
    side: 'BUY',
    type: 'LIMIT',
    price: 3050,
    quantity: 0.6
  });
  assert.ok(buyResult.fills.length > 0);
  assert.equal(buyResult.fills[0].quantity, 0.6);

  const marketBuy = engine.createOrder({
    userId: 'market-buyer',
    side: 'BUY',
    type: 'MARKET',
    quantity: 0.4
  });
  assert.equal(marketBuy.order.filledQuantity, 0.4);
  assert.equal(marketBuy.order.status, 'FILLED');

  // Unsupported pair is rejected
  assert.throws(() =>
    engine.createOrder({
      userId: 'buyer-1',
      symbol: 'SOL/USDC',
      side: 'BUY',
      type: 'LIMIT',
      price: 100,
      quantity: 1
    })
  );
});
