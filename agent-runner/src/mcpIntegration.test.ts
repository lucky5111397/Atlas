import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAgentRunnerApp } from './app.js';
import {
  createMcpTokenRepository,
  hashMcpToken,
  isMcpConnectionToken,
  type McpTokenCollectionLike,
  type McpTokenDocument
} from './db/mcpTokenRepository.js';
import { ForbiddenError } from './db/mongoClient.js';
import type { PersistedStrategy } from './db/strategyRepository.js';
import type { Order } from './orderbook/types.js';
import { MatchingEngine } from './orderbook/matchingEngine.js';
import { PriceFeedService } from './priceFeed.js';
import { ContractClient } from './contractClient.js';
import { RuleEngine } from './ruleEngine.js';
import { EventListenerService } from './eventListener.js';

function createInMemoryMcpTokenCollection(): {
  collection: McpTokenCollectionLike;
  docs: McpTokenDocument[];
} {
  const docs: McpTokenDocument[] = [];

  function matchFilter(doc: McpTokenDocument, filter: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(filter)) {
      if ((doc as unknown as Record<string, unknown>)[k] !== v) {
        return false;
      }
    }
    return true;
  }

  const collection: McpTokenCollectionLike = {
    async findOne(filter) {
      return docs.find((d) => matchFilter(d, filter)) ?? null;
    },
    find(filter) {
      let rows = docs.filter((d) => matchFilter(d, filter));
      return {
        sort(sortSpec) {
          const entries = Object.entries(sortSpec);
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = (a as unknown as Record<string, unknown>)[field];
              const bv = (b as unknown as Record<string, unknown>)[field];
              const at = av instanceof Date ? av.getTime() : Number(av);
              const bt = bv instanceof Date ? bv.getTime() : Number(bv);
              if (at !== bt) return dir === -1 ? bt - at : at - bt;
            }
            return 0;
          });
          return {
            limit(n) {
              return {
                async toArray() {
                  return rows.slice(0, n).map((d) => ({ ...d }));
                }
              };
            },
            async toArray() {
              return rows.map((d) => ({ ...d }));
            }
          };
        },
        async toArray() {
          return rows.map((d) => ({ ...d }));
        }
      };
    },
    async insertOne(doc) {
      if (docs.some((d) => d.tokenHash === doc.tokenHash || d.id === doc.id)) {
        throw new Error('Duplicate key');
      }
      docs.push({ ...doc });
      return { insertedId: doc.id };
    },
    async findOneAndUpdate(filter, update) {
      const idx = docs.findIndex((d) => matchFilter(d, filter));
      if (idx === -1) return null;
      const setPayload = (update.$set ?? {}) as Partial<McpTokenDocument>;
      docs[idx] = { ...docs[idx], ...setPayload };
      return { ...docs[idx] };
    },
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => matchFilter(d, filter));
      if (idx !== -1) {
        const setPayload = (update.$set ?? {}) as Partial<McpTokenDocument>;
        docs[idx] = { ...docs[idx], ...setPayload };
      }
      return { modifiedCount: idx === -1 ? 0 : 1 };
    }
  };

  return { collection, docs };
}

async function startTestBackend() {
  const { collection, docs } = createInMemoryMcpTokenCollection();
  const mcpRepo = createMcpTokenRepository(async () => collection);

  const strategiesByUid = new Map<string, PersistedStrategy[]>([
    [
      'uid-alice',
      [
        {
          id: 'strat-alice-1',
          firebaseUid: 'uid-alice',
          name: 'Alice Dip Strategy',
          assetPair: 'ETH/USDC',
          trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2450 },
          spendingCap: { maxTotalSpend: 5, maxPerTradeSpend: 1.5, currentTotalSpend: 0 },
          approvalThreshold: { thresholdAmount: 0.5 },
          action: 'BUY',
          tradeAmount: 0.4,
          active: true,
          vaultAddress: '',
          createdAt: 1732790000000,
          updatedAt: 1732790000000
        }
      ]
    ],
    [
      'uid-bob',
      [
        {
          id: 'strat-bob-1',
          firebaseUid: 'uid-bob',
          name: 'Bob Secret Strategy',
          assetPair: 'ETH/USDC',
          trigger: { asset: 'ETH/USDC', type: 'PRICE_ABOVE', targetPrice: 4000 },
          spendingCap: { maxTotalSpend: 10, maxPerTradeSpend: 2, currentTotalSpend: 0 },
          approvalThreshold: { thresholdAmount: 1 },
          action: 'SELL',
          tradeAmount: 1,
          active: true,
          vaultAddress: '',
          createdAt: 1732790000000,
          updatedAt: 1732790000000
        }
      ]
    ]
  ]);

  const ordersByUid = new Map<string, Order[]>([
    [
      'uid-alice',
      [
        {
          id: 'ord-alice-open-1',
          userId: 'uid-alice',
          symbol: 'ETH/USDC',
          side: 'BUY',
          type: 'LIMIT',
          price: 2400,
          quantity: 0.5,
          filledQuantity: 0,
          remainingQuantity: 0.5,
          status: 'OPEN',
          timestamp: 1732790100000
        },
        {
          id: 'ord-alice-filled-1',
          userId: 'uid-alice',
          symbol: 'ETH/USDC',
          side: 'BUY',
          type: 'LIMIT',
          price: 2500,
          quantity: 0.25,
          filledQuantity: 0.25,
          remainingQuantity: 0,
          status: 'FILLED',
          timestamp: 1732790050000
        }
      ]
    ],
    [
      'uid-bob',
      [
        {
          id: 'ord-bob-open-1',
          userId: 'uid-bob',
          symbol: 'ETH/USDC',
          side: 'SELL',
          type: 'LIMIT',
          price: 3500,
          quantity: 1.2,
          filledQuantity: 0,
          remainingQuantity: 1.2,
          status: 'OPEN',
          timestamp: 1732790200000
        }
      ]
    ]
  ]);

  let writeRepoCalls = 0;

  const matchingEngine = new MatchingEngine('ETH/USDC', 2500);
  const initialDepthOrders = matchingEngine.getOpenOrders().length;
  const priceFeed = new PriceFeedService(matchingEngine);
  const contractClient = new ContractClient('');
  const ruleEngine = new RuleEngine(contractClient, matchingEngine);
  const eventListener = new EventListenerService(contractClient);

  const firebaseTokenMap: Record<string, { uid: string; email: string; name: string }> = {
    'fb-alice': { uid: 'uid-alice', email: 'alice@example.com', name: 'Alice' },
    'fb-bob': { uid: 'uid-bob', email: 'bob@example.com', name: 'Bob' },
    'fb-empty': { uid: 'uid-empty', email: 'empty@example.com', name: 'Empty User' }
  };

  const app = createAgentRunnerApp({
    matchingEngine,
    priceFeed,
    contractClient,
    ruleEngine,
    eventListener,
    auth: {
      isFirebaseConfigured: () => true,
      verifyFirebaseToken: async (token) => {
        const user = firebaseTokenMap[token];
        if (!user) throw new Error('Invalid test Firebase token');
        return user;
      },
      verifyMcpConnectionToken: mcpRepo.verifyToken
    },
    repositories: {
      listStrategiesByUid: async (uid) => [...(strategiesByUid.get(uid) ?? [])],
      findLatestStrategyByUid: async (uid) => (strategiesByUid.get(uid) ?? [])[0] ?? null,
      findStrategyByIdForUser: async (uid, id) => {
        for (const [owner, list] of strategiesByUid.entries()) {
          const found = list.find((s) => s.id === id);
          if (found) {
            if (owner !== uid) throw new ForbiddenError('Forbidden: strategy belongs to another user');
            return found;
          }
        }
        return null;
      },
      upsertStrategy: async (uid, incoming) => {
        writeRepoCalls++;
        const existing = strategiesByUid.get(uid) ?? [];
        const next: PersistedStrategy = {
          id: incoming.id || 'strat-new',
          firebaseUid: uid,
          name: incoming.name || 'Updated Strategy',
          assetPair: 'ETH/USDC',
          trigger: incoming.trigger || {
            asset: 'ETH/USDC',
            type: 'PRICE_BELOW',
            targetPrice: 2500
          },
          spendingCap: incoming.spendingCap || {
            maxTotalSpend: 5,
            maxPerTradeSpend: 1,
            currentTotalSpend: 0
          },
          approvalThreshold: incoming.approvalThreshold || { thresholdAmount: 0.5 },
          action: incoming.action || 'BUY',
          tradeAmount: incoming.tradeAmount ?? 0.2,
          active: incoming.active ?? true,
          vaultAddress: '',
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        strategiesByUid.set(uid, [next, ...existing.filter((s) => s.id !== next.id)]);
        return next;
      },
      deleteStrategyForUser: async () => {
        writeRepoCalls++;
        return false;
      },
      listOpenOrdersByUid: async (uid) =>
        (ordersByUid.get(uid) ?? []).filter(
          (o) => o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED'
        ),
      saveUserOrder: async (uid, order) => {
        writeRepoCalls++;
        return { ...order, userId: uid };
      },
      cancelOrderForUser: async () => {
        writeRepoCalls++;
        return 'NOT_FOUND';
      },
      findTradeEventForUser: async () => null,
      listTradeEventsByUid: async () => [],
      createMcpTokenForUser: mcpRepo.createToken,
      listMcpTokensByUid: mcpRepo.listTokensByUid,
      revokeMcpTokenForUser: mcpRepo.revokeTokenForUser
    }
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    docs,
    mcpRepo,
    matchingEngine,
    initialDepthOrders,
    getWriteRepoCalls: () => writeRepoCalls,
    close: () =>
      new Promise<void>((resolve, reject) => {
        priceFeed.stop();
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}

test('MCP connection token lifecycle, user isolation, revocation, expiry, and write blocking', async () => {
  const ctx = await startTestBackend();
  try {
    // 1. Unauthenticated access must fail
    const unauthGen = await fetch(`${ctx.baseUrl}/api/mcp/tokens`, { method: 'POST' });
    assert.equal(unauthGen.status, 401);

    const unauthStrat = await fetch(`${ctx.baseUrl}/api/strategies`);
    assert.equal(unauthStrat.status, 401);

    // 2. Reject invalid or empty MCP permission requests, and allow valid scoped tokens
    const invalidPermsRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ permissions: ['read:strategies', 'admin:super'] })
    });
    assert.equal(invalidPermsRes.status, 400);

    const emptyPermsRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ permissions: [] })
    });
    assert.equal(emptyPermsRes.status, 400);

    // 3. Alice generates a default read-only MCP token via Firebase session (permissions omitted)
    const createRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ label: 'Alice Desktop', ttlDays: 14 })
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as {
      token: string;
      tokenMeta: {
        id: string;
        tokenHint: string;
        label: string;
        permissions: string[];
        status: string;
      };
    };

    assert.ok(isMcpConnectionToken(createdJson.token));
    assert.equal(createdJson.tokenMeta.label, 'Alice Desktop');
    assert.deepEqual(createdJson.tokenMeta.permissions, ['read:strategies', 'read:orders']);
    assert.equal(createdJson.tokenMeta.status, 'active');

    // Verify only hash is persisted in MongoDB collection (raw token never stored)
    assert.equal(ctx.docs.length, 1);
    assert.equal(ctx.docs[0].tokenHash, hashMcpToken(createdJson.token));
    assert.equal(ctx.docs[0].firebaseUid, 'uid-alice');
    assert.ok(!JSON.stringify(ctx.docs[0]).includes(createdJson.token));

    // Listing tokens never returns raw token or tokenHash
    const listTokensRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens`, {
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(listTokensRes.status, 200);
    const listTokensBody = await listTokensRes.text();
    assert.ok(!listTokensBody.includes(createdJson.token));
    assert.ok(!listTokensBody.includes(ctx.docs[0].tokenHash));

    // 4. Alice's MCP token reads ONLY Alice's strategies and open orders
    const stratRes = await fetch(`${ctx.baseUrl}/api/strategies`, {
      headers: { Authorization: `Bearer ${createdJson.token}` }
    });
    assert.equal(stratRes.status, 200);
    const stratJson = (await stratRes.json()) as { strategies: PersistedStrategy[] };
    assert.equal(stratJson.strategies.length, 1);
    assert.equal(stratJson.strategies[0].id, 'strat-alice-1');
    assert.equal(stratJson.strategies[0].firebaseUid, 'uid-alice');

    const ordersRes = await fetch(`${ctx.baseUrl}/api/orderbook/orders`, {
      headers: { Authorization: `Bearer ${createdJson.token}` }
    });
    assert.equal(ordersRes.status, 200);
    const ordersJson = (await ordersRes.json()) as { orders: Order[]; mode: string };
    assert.equal(ordersJson.mode, 'LOCAL_BOOK');
    assert.equal(ordersJson.orders.length, 1);
    assert.equal(ordersJson.orders[0].id, 'ord-alice-open-1');

    // 5. Empty user's MCP token receives empty lists
    const emptyCreateRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-empty',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ label: 'Empty Desktop' })
    });
    const emptyToken = ((await emptyCreateRes.json()) as { token: string }).token;

    const emptyStratRes = await fetch(`${ctx.baseUrl}/api/strategies`, {
      headers: { Authorization: `Bearer ${emptyToken}` }
    });
    assert.equal(emptyStratRes.status, 200);
    assert.deepEqual(await emptyStratRes.json(), { strategies: [] });

    const emptyOrdersRes = await fetch(`${ctx.baseUrl}/api/orderbook/orders`, {
      headers: { Authorization: `Bearer ${emptyToken}` }
    });
    assert.equal(emptyOrdersRes.status, 200);
    assert.deepEqual(await emptyOrdersRes.json(), { orders: [], mode: 'LOCAL_BOOK' });

    // 6. Read-only MCP token cannot call Firebase-only routes (401) or ungranted scoped routes (403)
    const firebaseOnlyRequests: Array<[string, string, unknown?]> = [
      ['POST', '/api/config', { name: 'Injected', active: true }],
      ['POST', '/api/orderbook/order', { side: 'BUY', type: 'MARKET', quantity: 0.1 }],
      ['POST', '/api/trade/approve', { tradeId: '1' }],
      ['POST', '/api/trade/reject', { tradeId: '1' }],
      ['POST', '/api/kill-switch', {}],
      ['POST', '/api/simulate-trade', { amount: 0.1 }],
      ['POST', '/api/price/nudge', { delta: -50 }],
      ['POST', '/api/price/set', { price: 100 }],
      ['POST', '/api/price/reset', {}],
      ['POST', '/api/paper/reset', {}],
      ['GET', '/api/status'],
      ['GET', '/api/events'],
      ['GET', '/api/me'],
      ['GET', '/api/mcp/tokens'],
      ['POST', '/api/mcp/tokens', { label: 'Escalation' }],
      ['DELETE', `/api/mcp/tokens/${createdJson.tokenMeta.id}`]
    ];

    for (const [method, path, body] of firebaseOnlyRequests) {
      const res = await fetch(`${ctx.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${createdJson.token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 when calling ${method} ${path} with MCP token, got ${res.status}`
      );
    }

    const forbiddenScopedRequests: Array<[string, string, unknown?]> = [
      ['POST', '/api/orderbook/cancel', { orderId: 'ord-alice-open-1' }],
      ['DELETE', '/api/strategies/strat-alice-1'],
      ['POST', '/api/strategies', { name: 'Blocked' }],
      ['POST', '/api/strategies/strat-alice-1/pause', {}],
      ['POST', '/api/strategies/strat-alice-1/resume', {}],
      ['GET', '/api/paper/portfolio'],
      ['POST', '/api/paper/preview', { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.1 }],
      ['POST', '/api/paper/execute', { previewId: 'x', idempotencyKey: 'y' }],
      ['GET', '/api/market/quote?symbol=ETH/USDC'],
      ['POST', '/api/orderbook/execute', { previewId: 'x', idempotencyKey: 'y' }],
      ['GET', '/api/audit/events'],
      ['GET', '/api/audit/trades/1']
    ];

    for (const [method, path, body] of forbiddenScopedRequests) {
      const res = await fetch(`${ctx.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${createdJson.token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      assert.equal(
        res.status,
        403,
        `Expected 403 when calling ${method} ${path} with read-only MCP token, got ${res.status}`
      );
    }

    // Confirm zero write operations or trades executed
    assert.equal(ctx.getWriteRepoCalls(), 0);
    assert.equal(ctx.matchingEngine.getOpenOrders().length, ctx.initialDepthOrders);
    assert.equal(ctx.matchingEngine.getRecentTrades().length, 0);

    // 7. Website Firebase login flow remains intact
    const fbStratRes = await fetch(`${ctx.baseUrl}/api/strategies`, {
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(fbStratRes.status, 200);
    const fbStatusRes = await fetch(`${ctx.baseUrl}/api/status`, {
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(fbStatusRes.status, 200);

    // 8. Bob cannot revoke Alice's token (403)
    const bobRevokeRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens/${createdJson.tokenMeta.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer fb-bob' }
    });
    assert.equal(bobRevokeRes.status, 403);

    // 9. Alice revokes her token and subsequent MCP reads are rejected with 401
    const revokeRes = await fetch(`${ctx.baseUrl}/api/mcp/tokens/${createdJson.tokenMeta.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(revokeRes.status, 200);
    const revokeJson = (await revokeRes.json()) as {
      success: boolean;
      tokenMeta: { status: string };
    };
    assert.equal(revokeJson.success, true);
    assert.equal(revokeJson.tokenMeta.status, 'revoked');

    const postRevokeStrat = await fetch(`${ctx.baseUrl}/api/strategies`, {
      headers: { Authorization: `Bearer ${createdJson.token}` }
    });
    assert.equal(postRevokeStrat.status, 401);

    const postRevokeOrders = await fetch(`${ctx.baseUrl}/api/orderbook/orders`, {
      headers: { Authorization: `Bearer ${createdJson.token}` }
    });
    assert.equal(postRevokeOrders.status, 401);

    // 10. Expired token is rejected
    const expiredRaw = 'atlas_mcp_0000000000000000000000000000000000000000000000000000000000000001';
    ctx.docs.push({
      id: 'mcp_expired_test',
      firebaseUid: 'uid-alice',
      tokenHash: hashMcpToken(expiredRaw),
      tokenHint: 'atlas_mcp_0000...0001',
      label: 'Expired Token',
      permissions: ['read:strategies', 'read:orders'],
      createdAt: new Date(Date.now() - 86_400_000 * 2),
      expiresAt: new Date(Date.now() - 1000),
      revokedAt: null,
      lastUsedAt: null
    });
    const expiredRes = await fetch(`${ctx.baseUrl}/api/strategies`, {
      headers: { Authorization: `Bearer ${expiredRaw}` }
    });
    assert.equal(expiredRes.status, 401);

    // 11. Token lacking required scope returns 403
    const narrowRaw = 'atlas_mcp_0000000000000000000000000000000000000000000000000000000000000002';
    ctx.docs.push({
      id: 'mcp_orders_only',
      firebaseUid: 'uid-alice',
      tokenHash: hashMcpToken(narrowRaw),
      tokenHint: 'atlas_mcp_0000...0002',
      label: 'Orders Only',
      permissions: ['read:orders'],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
      revokedAt: null,
      lastUsedAt: null
    });
    const forbiddenScopeRes = await fetch(`${ctx.baseUrl}/api/strategies`, {
      headers: { Authorization: `Bearer ${narrowRaw}` }
    });
    assert.equal(forbiddenScopeRes.status, 403);
  } finally {
    await ctx.close();
  }
});
