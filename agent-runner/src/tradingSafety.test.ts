import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { encodeEventTopics, encodeAbiParameters } from 'viem';
import { createAgentRunnerApp } from './app.js';
import {
  ALL_MCP_PERMISSIONS,
  createMcpTokenRepository,
  type McpPermission,
  type McpTokenDocument
} from './db/mcpTokenRepository.js';
import {
  createPaperPortfolioRepository,
  type PaperPortfolioDocument
} from './db/paperPortfolioRepository.js';
import {
  createPaperPreviewRepository,
  type PaperPreviewDocument
} from './db/paperPreviewRepository.js';
import {
  createIdempotencyRepository,
  type IdempotencyDocument
} from './db/idempotencyRepository.js';
import {
  createStrategyRepository,
  type StrategyDocument
} from './db/strategyRepository.js';
import {
  createOrderRepository,
  type OrderDocument
} from './db/orderRepository.js';
import {
  createFillRepository,
  type OrderFillDocument
} from './db/fillRepository.js';
import {
  createOrderbookPreviewRepository,
  type OrderbookPreviewDocument
} from './db/orderbookPreviewRepository.js';
import {
  createAuditRepository,
  type AuditEventDocument
} from './db/auditRepository.js';
import { ForbiddenError } from './db/mongoClient.js';
import {
  createMarketQuoteService,
  QuoteUnavailableError,
  type QuoteOverrideInput
} from './marketQuoteService.js';
import { MatchingEngine } from './orderbook/matchingEngine.js';
import { hydrateOpenOrders } from './orderbook/hydrate.js';
import { PriceFeedService } from './priceFeed.js';
import {
  AGENT_VAULT_ABI,
  ContractClient,
  VaultSignerNotConfiguredError,
  inspectAgentVaultReceipt
} from './contractClient.js';
import { BackpackClient } from './backpackClient.js';
import { isOriginAllowed } from './security/originAllowlist.js';
import { RuleEngine } from './ruleEngine.js';
import { EventListenerService } from './eventListener.js';
import type { TradeEventPayload } from '../../shared/types/agentConfig.js';

function createInMemoryCollection<T extends Record<string, any>>(
  uniqueKeys: Array<(doc: T) => string> = []
) {
  const docs: T[] = [];

  function matchesCondition(value: unknown, cond: unknown): boolean {
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      const c = cond as Record<string, unknown>;
      if ('$in' in c && Array.isArray(c.$in)) {
        return c.$in.includes(value);
      }
      if ('$gt' in c && typeof c.$gt === 'number') {
        return typeof value === 'number' && value > c.$gt;
      }
      if ('$exists' in c) {
        return c.$exists ? value !== undefined : value === undefined;
      }
    }
    return value === cond;
  }

  function matchFilter(doc: T, filter: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or' && Array.isArray(v)) {
        const anyMatched = v.some((sub) => matchFilter(doc, sub as Record<string, unknown>));
        if (!anyMatched) return false;
        continue;
      }
      if (!matchesCondition(doc[k], v)) {
        return false;
      }
    }
    return true;
  }

  function assertUnique(doc: T, ignoreIndex = -1): void {
    for (const keyFn of uniqueKeys) {
      const key = keyFn(doc);
      if (docs.some((d, i) => i !== ignoreIndex && keyFn(d) === key)) {
        const err = new Error(`E11000 duplicate key error: ${key}`) as Error & { code: number };
        err.code = 11000;
        throw err;
      }
    }
  }

  function applySort(rows: T[], sortSpec: Record<string, 1 | -1>): T[] {
    const entries = Object.entries(sortSpec);
    return [...rows].sort((a, b) => {
      for (const [field, dir] of entries) {
        const av = a[field];
        const bv = b[field];
        if (av === bv) continue;
        if (av instanceof Date && bv instanceof Date) {
          return dir === -1 ? bv.getTime() - av.getTime() : av.getTime() - bv.getTime();
        }
        if (typeof av === 'number' && typeof bv === 'number') {
          return dir === -1 ? bv - av : av - bv;
        }
        const sa = String(av ?? '');
        const sb = String(bv ?? '');
        const cmp = sa.localeCompare(sb);
        if (cmp !== 0) return dir === -1 ? -cmp : cmp;
      }
      return 0;
    });
  }

  return {
    docs,
    async findOne(filter: Record<string, unknown>) {
      const found = docs.find((d) => matchFilter(d, filter));
      return found ? structuredClone(found) : null;
    },
    find(filter: Record<string, unknown>) {
      const baseRows = docs.filter((d) => matchFilter(d, filter));
      return {
        sort(sortSpec: Record<string, 1 | -1>) {
          const sorted = applySort(baseRows, sortSpec);
          return {
            limit(n: number) {
              const limited = sorted.slice(0, n);
              return {
                async next() {
                  return limited[0] ? structuredClone(limited[0]) : null;
                },
                async toArray() {
                  return limited.map((d) => structuredClone(d));
                }
              };
            },
            async toArray() {
              return sorted.map((d) => structuredClone(d));
            }
          };
        },
        async toArray() {
          return baseRows.map((d) => structuredClone(d));
        }
      };
    },
    async insertOne(doc: T) {
      assertUnique(doc);
      docs.push(structuredClone(doc));
      return { insertedId: doc.id ?? 'ok' };
    },
    async insertMany(newDocs: T[]) {
      for (const doc of newDocs) {
        assertUnique(doc);
        docs.push(structuredClone(doc));
      }
      return { insertedCount: newDocs.length };
    },
    async findOneAndUpdate(
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      options?: { upsert?: boolean; returnDocument?: 'after' | 'before' }
    ) {
      const idx = docs.findIndex((d) => matchFilter(d, filter));
      const setPayload = (update.$set ?? {}) as Partial<T>;
      const setOnInsert = (update.$setOnInsert ?? {}) as Partial<T>;
      if (idx === -1) {
        if (!options?.upsert) return null;
        const created = { ...setOnInsert, ...setPayload } as T;
        assertUnique(created);
        docs.push(structuredClone(created));
        return structuredClone(created);
      }
      const before = structuredClone(docs[idx]);
      const updated = { ...docs[idx], ...structuredClone(setPayload) } as T;
      assertUnique(updated, idx);
      docs[idx] = updated;
      return options?.returnDocument === 'before' ? before : structuredClone(updated);
    },
    async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>) {
      const idx = docs.findIndex((d) => matchFilter(d, filter));
      if (idx === -1) return { modifiedCount: 0 };
      const setPayload = (update.$set ?? {}) as Partial<T>;
      docs[idx] = { ...docs[idx], ...structuredClone(setPayload) } as T;
      return { modifiedCount: 1 };
    },
    async updateMany(filter: Record<string, unknown>, update: Record<string, unknown>) {
      let modifiedCount = 0;
      const setPayload = (update.$set ?? {}) as Partial<T>;
      for (let i = 0; i < docs.length; i++) {
        if (matchFilter(docs[i], filter)) {
          docs[i] = { ...docs[i], ...structuredClone(setPayload) } as T;
          modifiedCount++;
        }
      }
      return { modifiedCount };
    },
    async deleteOne(filter: Record<string, unknown>) {
      const idx = docs.findIndex((d) => matchFilter(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    }
  };
}

async function createFullTestContext(options?: {
  previewTtlMs?: number;
  initialQuotes?: Record<string, QuoteOverrideInput | null>;
  initialVaultAddress?: string;
  failAuditOnEventType?: string;
  vaultOwnerUid?: string;
  allowSimulationEndpoints?: boolean;
}) {
  const mcpCol = createInMemoryCollection<McpTokenDocument>([
    (d) => d.tokenHash,
    (d) => d.id
  ]);
  const portfolioCol = createInMemoryCollection<PaperPortfolioDocument>([(d) => d.firebaseUid]);
  const paperPreviewCol = createInMemoryCollection<PaperPreviewDocument>([(d) => d.previewId]);
  const orderbookPreviewCol = createInMemoryCollection<OrderbookPreviewDocument>([(d) => d.previewId]);
  const idempotencyCol = createInMemoryCollection<IdempotencyDocument>([
    (d) => `${d.firebaseUid}:${d.scope}:${d.idempotencyKey}`
  ]);
  const strategyCol = createInMemoryCollection<StrategyDocument>([
    (d) => `${d.firebaseUid}:${d.id}`
  ]);
  const orderCol = createInMemoryCollection<OrderDocument>([(d) => d.id]);
  const fillCol = createInMemoryCollection<OrderFillDocument>([(d) => d.tradeId]);
  const auditCol = createInMemoryCollection<AuditEventDocument>([(d) => d.id]);

  const legacyTradeEventsByUid = new Map<string, TradeEventPayload[]>();

  const mcpRepo = createMcpTokenRepository(async () => mcpCol);
  const paperPortfolioRepo = createPaperPortfolioRepository(async () => portfolioCol);
  const paperPreviewRepo = createPaperPreviewRepository(async () => paperPreviewCol);
  const orderbookPreviewRepo = createOrderbookPreviewRepository(async () => orderbookPreviewCol);
  const idempotencyRepo = createIdempotencyRepository(async () => idempotencyCol);
  const strategyRepo = createStrategyRepository(async () => strategyCol);
  const orderRepo = createOrderRepository(async () => orderCol);
  const fillRepo = createFillRepository(async () => fillCol);
  const auditRepo = createAuditRepository(async () => auditCol);

  const quoteService = createMarketQuoteService({
    overrideQuotes: options?.initialQuotes ?? {
      'ETH/USDC': { price: 2500, priceSource: 'backpack', timestamp: 1732800000000 },
      'SOL/USDC': { price: 150, priceSource: 'backpack', timestamp: 1732800000000 },
      'AVAX/USDC': { price: 25, priceSource: 'binance', timestamp: 1732800000000 }
    }
  });

  const matchingEngine = new MatchingEngine('ETH/USDC', 2500);
  const priceFeed = new PriceFeedService(matchingEngine);
  const contractClient = new ContractClient(options?.initialVaultAddress ?? '');
  let contractSubmitCalls = 0;
  let contractKillCalls = 0;
  let contractApproveCalls = 0;
  let contractRejectCalls = 0;
  const origSetVault = contractClient.setVaultAddress.bind(contractClient);
  let setVaultCalls = 0;
  contractClient.setVaultAddress = (addr: string) => {
    setVaultCalls++;
    origSetVault(addr);
  };
  contractClient.submitTrade = async () => {
    contractSubmitCalls++;
    throw new Error('ContractClient.submitTrade must never be invoked for PAPER actions');
  };
  contractClient.approveTrade = async () => {
    contractApproveCalls++;
    return {
      hash: '0x2222' as `0x${string}`,
      receipt: {} as any,
      outcome: 'EXECUTED' as const,
      attempted: true,
      decodedEvents: []
    };
  };
  contractClient.rejectTrade = async () => {
    contractRejectCalls++;
    return {
      hash: '0x3333' as `0x${string}`,
      receipt: {} as any,
      outcome: 'REJECTED' as const,
      attempted: true,
      decodedEvents: []
    };
  };
  contractClient.killSwitch = async () => {
    contractKillCalls++;
    return { hash: '0x1111' as `0x${string}`, receipt: {} as any };
  };

  const ruleEngine = new RuleEngine(contractClient, matchingEngine);
  const eventListener = new EventListenerService(contractClient);
  // Prevent background RPC polling to local Anvil during unit/integration tests
  contractClient.publicClient.watchContractEvent = (() => () => {}) as unknown as typeof contractClient.publicClient.watchContractEvent;
  eventListener.setAuditAppender(auditRepo.appendAuditEvent);
  eventListener.pushEventForUser = async (uid, ev) => {
    const existing = legacyTradeEventsByUid.get(uid) ?? [];
    const next = [ev, ...existing.filter((x) => x.tradeId !== ev.tradeId)];
    legacyTradeEventsByUid.set(uid, next);
    return ev;
  };

  let failNextAuditEventType = options?.failAuditOnEventType ?? null;

  const app = createAgentRunnerApp({
    matchingEngine,
    priceFeed,
    contractClient,
    ruleEngine,
    eventListener,
    marketQuoteService: quoteService,
    previewTtlMs: options?.previewTtlMs,
    vaultOwnerUid: options?.vaultOwnerUid,
    allowSimulationEndpoints: options?.allowSimulationEndpoints ?? true,
    auth: {
      isFirebaseConfigured: () => true,
      verifyFirebaseToken: async (tok) => {
        if (tok === 'fb-alice') return { uid: 'uid-alice', email: 'alice@example.com', name: 'Alice' };
        if (tok === 'fb-bob') return { uid: 'uid-bob', email: 'bob@example.com', name: 'Bob' };
        throw new Error('Invalid Firebase token');
      },
      verifyMcpConnectionToken: mcpRepo.verifyToken,
      verifyMcpConnectionTokenAny: mcpRepo.verifyToken
    },
    repositories: {
      ...strategyRepo,
      ...orderRepo,
      ...paperPortfolioRepo,
      createPaperPreview: paperPreviewRepo.createPreview,
      findPaperPreviewById: paperPreviewRepo.findPreviewById,
      consumePaperPreview: paperPreviewRepo.consumePreview,
      unconsumePaperPreview: paperPreviewRepo.unconsumePreview,
      claimOrLookupIdempotency: idempotencyRepo.claimOrLookup,
      markIdempotencyCompleted: idempotencyRepo.markCompleted,
      releaseIdempotencyClaim: idempotencyRepo.releaseClaim,
      ...fillRepo,
      createOrderbookPreview: orderbookPreviewRepo.createPreview,
      findOrderbookPreviewById: orderbookPreviewRepo.findPreviewById,
      consumeOrderbookPreview: orderbookPreviewRepo.consumePreview,
      unconsumeOrderbookPreview: orderbookPreviewRepo.unconsumePreview,
      appendAuditEvent: async (input) => {
        if (failNextAuditEventType && input.eventType === failNextAuditEventType) {
          failNextAuditEventType = null;
          throw new Error('Simulated audit store failure');
        }
        return auditRepo.appendAuditEvent(input);
      },
      listAuditEventsByUid: auditRepo.listAuditEventsByUid,
      findAuditEventsByLookupId: auditRepo.findAuditEventsByLookupId,
      listTradeEventsByUid: async (uid, limit = 100) =>
        (legacyTradeEventsByUid.get(uid) ?? []).slice(0, limit),
      findTradeEventForUser: async (uid, tradeId) => {
        const own = (legacyTradeEventsByUid.get(uid) ?? []).find((e) => e.tradeId === tradeId);
        if (own) return own;
        for (const [owner, list] of legacyTradeEventsByUid.entries()) {
          if (owner !== uid && list.some((e) => e.tradeId === tradeId)) {
            throw new ForbiddenError('Forbidden: trade event belongs to another user');
          }
        }
        return null;
      },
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
    quoteService,
    matchingEngine,
    contractClient,
    ruleEngine,
    eventListener,
    collections: {
      mcpCol,
      portfolioCol,
      paperPreviewCol,
      orderbookPreviewCol,
      idempotencyCol,
      strategyCol,
      orderCol,
      fillCol,
      auditCol
    },
    legacyTradeEventsByUid,
    repos: {
      paperPortfolioRepo,
      orderRepo,
      fillRepo,
      auditRepo
    },
    getContractCalls: () => ({
      contractSubmitCalls,
      contractKillCalls,
      setVaultCalls
    }),
    getApprovalCalls: () => ({ contractApproveCalls, contractRejectCalls }),
    setFailNextAuditEventType: (t: string | null) => {
      failNextAuditEventType = t;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        priceFeed.stop();
        eventListener.stopContractWatcher();
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}

async function issueToken(
  baseUrl: string,
  fbToken: string,
  permissions?: McpPermission[]
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/mcp/tokens`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(permissions ? { label: 'Scoped Test', permissions } : { label: 'Default' })
  });
  assert.equal(res.status, 201);
  const json = (await res.json()) as { token: string; tokenMeta: { permissions: string[] } };
  if (permissions) {
    assert.deepEqual(json.tokenMeta.permissions, permissions);
  } else {
    assert.deepEqual(json.tokenMeta.permissions, ['read:strategies', 'read:orders']);
  }
  return json.token;
}

test('MarketQuoteService uses Backpack for native symbols, Binance fallback, and throws QUOTE_UNAVAILABLE without synthetic drift', async () => {
  const calls: string[] = [];
  const svc = createMarketQuoteService({
    fetchImpl: async (url) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('backpack.exchange') && u.includes('ETH_USDC')) {
        return new Response(JSON.stringify({ lastPrice: '2540.25' }), { status: 200 });
      }
      if (u.includes('backpack.exchange') && u.includes('SOL_USDC')) {
        return new Response('unavailable', { status: 503 });
      }
      if (u.includes('binance.com') && u.includes('SOLUSDT')) {
        return new Response(JSON.stringify({ price: '148.50' }), { status: 200 });
      }
      if (u.includes('binance.com') && u.includes('AVAXUSDT')) {
        return new Response(JSON.stringify({ price: '26.10' }), { status: 200 });
      }
      return new Response('down', { status: 503 });
    }
  });

  const eth = await svc.getQuote('eth');
  assert.equal(eth.symbol, 'ETH/USDC');
  assert.equal(eth.price, 2540.25);
  assert.equal(eth.priceSource, 'backpack');

  const sol = await svc.getQuote('SOL/USDC');
  assert.equal(sol.price, 148.5);
  assert.equal(sol.priceSource, 'binance');

  const avax = await svc.getQuote('AVAX_USDC');
  assert.equal(avax.symbol, 'AVAX/USDC');
  assert.equal(avax.price, 26.1);
  assert.equal(avax.priceSource, 'binance');
  assert.ok(!calls.some((c) => c.includes('backpack.exchange') && c.includes('AVAX')));

  await assert.rejects(() => svc.getQuote('LINK/USDC'), QuoteUnavailableError);
});

test('Scoped MCP permissions enforce exact scopes, reject admin/live endpoints even with all 8 permissions, and never leak raw tokens', async () => {
  const ctx = await createFullTestContext();
  try {
    const fullMcpToken = await issueToken(ctx.baseUrl, 'fb-alice', [...ALL_MCP_PERMISSIONS]);
    const portfolioOnlyToken = await issueToken(ctx.baseUrl, 'fb-alice', ['read:portfolio']);

    // Token with all 8 MCP scopes still gets 401 on Firebase-only admin/live endpoints
    const blockedAdminRoutes: Array<[string, string, unknown?]> = [
      ['POST', '/api/price/nudge', { delta: 10 }],
      ['POST', '/api/price/set', { price: 3000 }],
      ['POST', '/api/price/reset', {}],
      ['POST', '/api/simulate-trade', { amount: 0.5 }],
      ['POST', '/api/trade/approve', { tradeId: '1' }],
      ['POST', '/api/trade/reject', { tradeId: '1' }],
      ['POST', '/api/kill-switch', {}],
      ['GET', '/api/mcp/tokens'],
      ['POST', '/api/mcp/tokens', { label: 'Bypass' }],
      ['POST', '/api/paper/reset', {}]
    ];
    for (const [method, path, body] of blockedAdminRoutes) {
      const res = await fetch(`${ctx.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${fullMcpToken}`,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      assert.equal(res.status, 401, `Expected 401 for ${method} ${path}`);
    }

    // Narrow token gets 403 on write:paper, read:audit, read:market
    const writePaperDenied = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${portfolioOnlyToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ previewId: 'x', idempotencyKey: 'y' })
    });
    assert.equal(writePaperDenied.status, 403);

    const quoteDenied = await fetch(`${ctx.baseUrl}/api/market/quote?symbol=ETH/USDC`, {
      headers: { Authorization: `Bearer ${portfolioOnlyToken}` }
    });
    assert.equal(quoteDenied.status, 403);

    // Raw token never appears in stored docs or audit docs
    const allStoredJson = JSON.stringify({
      tokens: ctx.collections.mcpCol.docs,
      audits: ctx.collections.auditCol.docs
    });
    assert.ok(!allStoredJson.includes(fullMcpToken));
    assert.ok(!allStoredJson.includes(portfolioOnlyToken));
  } finally {
    await ctx.close();
  }
});

test('Paper preview/execute enforces LIMIT rejection, zero mutation on preview, idempotency, stale-preview 409 freshPreview, concurrency, audit consistency, and zero ContractClient calls', async () => {
  const ctx = await createFullTestContext();
  try {
    const aliceToken = await issueToken(ctx.baseUrl, 'fb-alice', [
      'read:portfolio',
      'write:paper',
      'read:market',
      'read:audit'
    ]);
    const bobToken = await issueToken(ctx.baseUrl, 'fb-bob', [
      'read:portfolio',
      'write:paper'
    ]);

    // 1. LIMIT rejected on /api/paper/preview and /api/paper/trade
    const limitPreview = await fetch(`${ctx.baseUrl}/api/paper/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', orderType: 'LIMIT', quantity: 1 })
    });
    assert.equal(limitPreview.status, 400);

    const limitWebTrade = await fetch(`${ctx.baseUrl}/api/paper/trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', orderType: 'LIMIT', quantity: 1, price: 2500 })
    });
    assert.equal(limitWebTrade.status, 400);

    // 2. Live quote endpoint & QUOTE_UNAVAILABLE 503 check
    ctx.quoteService.setTestQuoteOverride('DOGE/USDC', null);
    const missingQuote = await fetch(`${ctx.baseUrl}/api/market/quote?symbol=DOGE/USDC`, {
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(missingQuote.status, 503);
    assert.equal(((await missingQuote.json()) as { code: string }).code, 'QUOTE_UNAVAILABLE');

    // 3. Preview does NOT mutate portfolio
    const previewRes = await fetch(`${ctx.baseUrl}/api/paper/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', quantity: 2 })
    });
    assert.equal(previewRes.status, 200);
    const preview = (await previewRes.json()) as {
      previewId: string;
      correlationId: string;
      mode: string;
      price: number;
      cashBeforeUsd: number;
      cashAfterUsd: number;
    };
    assert.equal(preview.mode, 'PAPER');
    assert.equal(preview.price, 2500);
    assert.equal(preview.cashBeforeUsd, 100_000);
    assert.equal(preview.cashAfterUsd, 95_000);

    const portfolioAfterPreview = await (
      await fetch(`${ctx.baseUrl}/api/paper/portfolio`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json() as { portfolio: { cashBalanceUsd: number }; summary: { totalEquityUsd: number } };
    assert.equal(portfolioAfterPreview.portfolio.cashBalanceUsd, 100_000);
    assert.equal(portfolioAfterPreview.summary.totalEquityUsd, 100_000);

    // 4. Reject raw order fields / confirmed bypass & cross-user execution
    const rawBypass = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        previewId: preview.previewId,
        idempotencyKey: 'idem-bypass',
        symbol: 'ETH/USDC',
        confirmed: true
      })
    });
    assert.equal(rawBypass.status, 400);

    const crossUserExec = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview.previewId, idempotencyKey: 'bob-steal' })
    });
    assert.equal(crossUserExec.status, 403);

    // 5. Execute preview once and verify idempotent replay + conflict
    const execRes = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview.previewId, idempotencyKey: 'idem-buy-1' })
    });
    assert.equal(execRes.status, 200);
    const execJson = (await execRes.json()) as {
      idempotentReplay: boolean;
      cashBeforeUsd: number;
      cashAfterUsd: number;
      trade: { id: string };
      portfolio: { cashBalanceUsd: number; version: number };
    };
    assert.equal(execJson.idempotentReplay, false);
    assert.equal(execJson.cashBeforeUsd, 100_000);
    assert.equal(execJson.cashAfterUsd, 95_000);
    assert.equal(execJson.portfolio.version, 1);

    const replayRes = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview.previewId, idempotencyKey: 'idem-buy-1' })
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as {
      idempotentReplay: boolean;
      trade: { id: string };
      portfolio: { cashBalanceUsd: number };
    };
    assert.equal(replayJson.idempotentReplay, true);
    assert.equal(replayJson.trade.id, execJson.trade.id);
    assert.equal(replayJson.portfolio.cashBalanceUsd, 95_000);

    const conflictKeyRes = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: 'other-preview-id', idempotencyKey: 'idem-buy-1' })
    });
    assert.equal(conflictKeyRes.status, 409);
    assert.equal(((await conflictKeyRes.json()) as { code: string }).code, 'IDEMPOTENCY_CONFLICT');

    // 6. Portfolio summary includes live quote & unrealized PnL after price moves up
    ctx.quoteService.setTestQuoteOverride('ETH/USDC', {
      price: 2600,
      priceSource: 'backpack',
      timestamp: 1732800010000
    });
    const summaryRes = await (
      await fetch(`${ctx.baseUrl}/api/paper/portfolio`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json() as {
      summary: {
        unrealizedPnlUsd: number;
        totalEquityUsd: number;
        enrichedPositions: Array<{ markPrice: number; unrealizedPnlUsd: number }>;
      };
    };
    assert.equal(summaryRes.summary.unrealizedPnlUsd, 200);
    assert.equal(summaryRes.summary.totalEquityUsd, 100_200);
    assert.equal(summaryRes.summary.enrichedPositions[0].markPrice, 2600);

    // 7. Stale preview (>1% price drift) returns 409 PREVIEW_INVALIDATED with freshPreview
    const preview2 = (await (
      await fetch(`${ctx.baseUrl}/api/paper/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', quantity: 1 })
      })
    ).json()) as { previewId: string; price: number };
    assert.equal(preview2.price, 2600);

    ctx.quoteService.setTestQuoteOverride('ETH/USDC', {
      price: 2700,
      priceSource: 'backpack',
      timestamp: 1732800020000
    });
    const staleExec = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview2.previewId, idempotencyKey: 'idem-stale' })
    });
    assert.equal(staleExec.status, 409);
    const staleJson = (await staleExec.json()) as {
      code: string;
      freshPreview: { previewId: string; price: number };
    };
    assert.equal(staleJson.code, 'PREVIEW_INVALIDATED');
    assert.equal(staleJson.freshPreview.price, 2700);
    assert.notEqual(staleJson.freshPreview.previewId, preview2.previewId);

    // Superseded preview remains consumed even if price reverts back within 1%
    ctx.quoteService.setTestQuoteOverride('ETH/USDC', {
      price: 2600,
      priceSource: 'backpack',
      timestamp: 1732800021000
    });
    const replaySuperseded = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview2.previewId, idempotencyKey: 'idem-stale-retry-new-key' })
    });
    assert.equal(replaySuperseded.status, 409);
    const replaySupersededJson = (await replaySuperseded.json()) as { code: string };
    assert.equal(replaySupersededJson.code, 'PREVIEW_ALREADY_CONSUMED');
    ctx.quoteService.setTestQuoteOverride('ETH/USDC', {
      price: 2700,
      priceSource: 'backpack',
      timestamp: 1732800022000
    });

    // 8. Concurrent execution against same portfolio version: only one succeeds
    const pA = (await (
      await fetch(`${ctx.baseUrl}/api/paper/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'SOL/USDC', side: 'BUY', quantity: 10 })
      })
    ).json()) as { previewId: string };
    const pB = (await (
      await fetch(`${ctx.baseUrl}/api/paper/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'SOL/USDC', side: 'BUY', quantity: 10 })
      })
    ).json()) as { previewId: string };

    const [resA, resB] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/paper/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ previewId: pA.previewId, idempotencyKey: 'conc-a' })
      }),
      fetch(`${ctx.baseUrl}/api/paper/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ previewId: pB.previewId, idempotencyKey: 'conc-b' })
      })
    ]);
    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    // 9. Audit persistence failure rolls back portfolio mutation and preview consumption
    const pRollback = (await (
      await fetch(`${ctx.baseUrl}/api/paper/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'AVAX/USDC', side: 'BUY', quantity: 10 })
      })
    ).json()) as { previewId: string; cashBeforeUsd: number };

    ctx.setFailNextAuditEventType('EXECUTE');
    const failedAuditExec = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: pRollback.previewId, idempotencyKey: 'idem-rollback' })
    });
    assert.equal(failedAuditExec.status, 500);
    const failedAuditBody = await failedAuditExec.text();
    assert.ok(!failedAuditBody.includes('Simulated audit store failure'));

    const portfolioAfterRollback = await (
      await fetch(`${ctx.baseUrl}/api/paper/portfolio`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json() as { portfolio: { cashBalanceUsd: number; positions: Record<string, unknown> } };
    assert.equal(portfolioAfterRollback.portfolio.cashBalanceUsd, pRollback.cashBeforeUsd);
    assert.equal(portfolioAfterRollback.portfolio.positions['AVAX/USDC'], undefined);

    // 10. Zero ContractClient invocations across all paper operations
    assert.deepEqual(ctx.getContractCalls(), {
      contractSubmitCalls: 0,
      contractKillCalls: 0,
      setVaultCalls: 0
    });
  } finally {
    await ctx.close();
  }
});

test('Multi-strategy isolation, name resolution, 409 ambiguity, PAPER-only MCP enforcement, kill-switch, and DELETE sync', async () => {
  const ctx = await createFullTestContext();
  try {
    const aliceToken = await issueToken(ctx.baseUrl, 'fb-alice', [
      'read:strategies',
      'write:strategies'
    ]);

    const baseStrat = {
      assetPair: 'ETH/USDC',
      action: 'BUY',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2400 },
      tradeAmount: 0.25,
      spendingCap: { maxPerTradeSpend: 0.5, maxTotalSpend: 2.0 },
      approvalThreshold: { thresholdAmount: 0.2 }
    };

    // Create two strategies via MCP; active defaults false unless explicitly true
    const createA = await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseStrat, name: 'Alpha Dip', active: true })
    });
    assert.equal(createA.status, 201);
    const stratA = ((await createA.json()) as { strategy: { id: string; executionMode: string; vaultAddress: string; active: boolean } }).strategy;
    assert.equal(stratA.executionMode, 'PAPER');
    assert.equal(stratA.vaultAddress, '');
    assert.equal(stratA.active, true);

    const createB = await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseStrat, name: 'Beta Dip' })
    });
    assert.equal(createB.status, 201);
    const stratB = ((await createB.json()) as { strategy: { id: string; active: boolean } }).strategy;
    assert.equal(stratB.active, false);

    // Resume B by exact name; A remains active and untouched
    const resumeB = await fetch(`${ctx.baseUrl}/api/strategies/${encodeURIComponent('Beta Dip')}/resume`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(resumeB.status, 200);
    assert.equal(ctx.ruleEngine.getUserConfigs('uid-alice').length, 2);
    assert.equal(ctx.ruleEngine.getStrategyConfig('uid-alice', stratA.id)?.active, true);
    assert.equal(ctx.ruleEngine.getStrategyConfig('uid-alice', stratB.id)?.active, true);

    // Pause A; B remains active
    const pauseA = await fetch(`${ctx.baseUrl}/api/strategies/${stratA.id}/pause`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(pauseA.status, 200);
    assert.equal(ctx.ruleEngine.getStrategyConfig('uid-alice', stratA.id)?.active, false);
    assert.equal(ctx.ruleEngine.getStrategyConfig('uid-alice', stratB.id)?.active, true);

    // MCP cannot create VAULT strategy
    const vaultAttempt = await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...baseStrat,
        name: 'Vault Attempt',
        executionMode: 'VAULT',
        vaultAddress: '0x1111111111111111111111111111111111111111'
      })
    });
    assert.equal(vaultAttempt.status, 403);

    // Duplicate exact name triggers 409 AMBIGUOUS_STRATEGY_NAME
    await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseStrat, name: 'Duplicate Name' })
    });
    await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseStrat, name: 'Duplicate Name' })
    });
    const ambigGet = await fetch(`${ctx.baseUrl}/api/strategies/${encodeURIComponent('Duplicate Name')}`, {
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(ambigGet.status, 409);
    assert.equal(((await ambigGet.json()) as { code: string }).code, 'AMBIGUOUS_STRATEGY_NAME');

    // Resume A, then trigger kill-switch -> deactivates ALL active strategies for Alice
    await fetch(`${ctx.baseUrl}/api/strategies/${stratA.id}/resume`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    const killRes = await fetch(`${ctx.baseUrl}/api/kill-switch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(killRes.status, 200);
    for (const cfg of ctx.ruleEngine.getUserConfigs('uid-alice')) {
      assert.equal(cfg.active, false);
    }

    // DELETE removes strategy from RuleEngine as well
    const delRes = await fetch(`${ctx.baseUrl}/api/strategies/${stratA.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(delRes.status, 200);
    assert.equal(ctx.ruleEngine.getStrategyConfig('uid-alice', stratA.id), undefined);
  } finally {
    await ctx.close();
  }
});

test('AgentVault receipt inspection and EventListenerService handle TradeAttempted, TradePendingApproval, and distinct TradeRejected events', async () => {
  const vaultAddr = '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9';
  const attemptedTopics = encodeEventTopics({
    abi: AGENT_VAULT_ABI,
    eventName: 'TradeAttempted',
    args: { caller: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }
  });
  const attemptedData = encodeAbiParameters(
    [
      { name: 'amount', type: 'uint256' },
      { name: 'price', type: 'uint256' },
      { name: 'timestamp', type: 'uint256' }
    ],
    [1000000000000000000n, 250000n, 1732800000n]
  );

  const rejectedTopics = encodeEventTopics({
    abi: AGENT_VAULT_ABI,
    eventName: 'TradeRejected'
  });
  const rejectedData = encodeAbiParameters(
    [
      { name: 'reason', type: 'string' },
      { name: 'amount', type: 'uint256' },
      { name: 'price', type: 'uint256' },
      { name: 'timestamp', type: 'uint256' }
    ],
    ['Exceeds max per-trade spend cap', 1000000000000000000n, 250000n, 1732800000n]
  );

  const inspectedRejected = inspectAgentVaultReceipt(
    {
      status: 'success',
      logs: [
        { address: vaultAddr, topics: attemptedTopics as `0x${string}`[], data: attemptedData },
        { address: vaultAddr, topics: rejectedTopics as `0x${string}`[], data: rejectedData }
      ]
    },
    vaultAddr
  );
  assert.equal(inspectedRejected.attempted, true);
  assert.equal(inspectedRejected.outcome, 'REJECTED');
  assert.equal(inspectedRejected.reason, 'Exceeds max per-trade spend cap');

  const pendingTopics = encodeEventTopics({
    abi: AGENT_VAULT_ABI,
    eventName: 'TradePendingApproval',
    args: { tradeId: 42n }
  });
  const pendingData = encodeAbiParameters(
    [
      { name: 'amount', type: 'uint256' },
      { name: 'price', type: 'uint256' },
      { name: 'recipient', type: 'address' },
      { name: 'timestamp', type: 'uint256' }
    ],
    [600000000000000000n, 250000n, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 1732800000n]
  );
  const inspectedPending = inspectAgentVaultReceipt(
    {
      status: 'success',
      logs: [
        { address: vaultAddr, topics: attemptedTopics as `0x${string}`[], data: attemptedData },
        { address: vaultAddr, topics: pendingTopics as `0x${string}`[], data: pendingData }
      ]
    },
    vaultAddr
  );
  assert.equal(inspectedPending.outcome, 'PENDING_APPROVAL');
  assert.equal(inspectedPending.tradeId, '42');

  // EventListenerService emits TradeAttempted and distinct TradeRejected entries
  const ctx = await createFullTestContext();
  try {
    ctx.eventListener.watchVaultForUser('uid-alice', vaultAddr);
    await ctx.eventListener.handleContractLog(
      {
        address: vaultAddr,
        eventName: 'TradeAttempted',
        args: { caller: '0xabc', amount: 500000000000000000n, price: 250000n },
        transactionHash: '0xaaaa1111',
        logIndex: 0
      },
      vaultAddr
    );
    await ctx.eventListener.handleContractLog(
      {
        address: vaultAddr,
        eventName: 'TradeRejected',
        args: { reason: 'Cap 1', amount: 500000000000000000n, price: 250000n },
        transactionHash: '0xaaaa1111',
        logIndex: 1
      },
      vaultAddr
    );
    await ctx.eventListener.handleContractLog(
      {
        address: vaultAddr,
        eventName: 'TradeRejected',
        args: { reason: 'Cap 2', amount: 600000000000000000n, price: 250000n },
        transactionHash: '0xbbbb2222',
        logIndex: 1
      },
      vaultAddr
    );

    const aliceEvents = ctx.legacyTradeEventsByUid.get('uid-alice') ?? [];
    assert.equal(aliceEvents.length, 3);
    assert.ok(aliceEvents.some((e) => e.status === 'ATTEMPTED'));
    const rejectedEvents = aliceEvents.filter((e) => e.status === 'REJECTED');
    assert.equal(rejectedEvents.length, 2);
    assert.notEqual(rejectedEvents[0].tradeId, rejectedEvents[1].tradeId);
  } finally {
    await ctx.close();
  }
});

test('Local Order Book enforces ETH/USDC, hides MARKET remainders, persists fills, hydrates on restart, denies cross-user cancel, and merges audit trails', async () => {
  const ctx = await createFullTestContext();
  try {
    const aliceToken = await issueToken(ctx.baseUrl, 'fb-alice', [
      'read:market',
      'read:orders',
      'write:orders',
      'read:audit'
    ]);
    const bobToken = await issueToken(ctx.baseUrl, 'fb-bob', [
      'read:orders',
      'write:orders'
    ]);

    // 1. Unsupported local book pair is rejected
    const badPairDepth = await fetch(`${ctx.baseUrl}/api/orderbook?symbol=SOL/USDC`, {
      headers: { Authorization: `Bearer ${aliceToken}` }
    });
    assert.equal(badPairDepth.status, 400);

    // 2. Bob places resting SELL LIMIT @ 2501 (not crossing) via preview + execute
    const bobPrev = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'ETH/USDC', side: 'SELL', type: 'LIMIT', price: 2501, quantity: 0.5 })
      })
    ).json()) as { previewId: string };

    const bobExec = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ previewId: bobPrev.previewId, idempotencyKey: 'bob-sell-1' })
      })
    ).json()) as { mode: string; order: { id: string; status: string } };
    assert.equal(bobExec.mode, 'LOCAL_BOOK');
    assert.equal(bobExec.order.status, 'OPEN');

    // Alice cannot cancel Bob's order (403)
    const aliceCancelBob = await fetch(`${ctx.baseUrl}/api/orderbook/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: bobExec.order.id })
    });
    assert.equal(aliceCancelBob.status, 403);
    assert.ok(ctx.matchingEngine.getOrderById(bobExec.order.id));

    // 3. Alice places oversized MARKET BUY so it partially fills and has an unfilled remainder
    const totalAsksQty = ctx.matchingEngine
      .getDepth(50)
      .asks.reduce((s, lvl) => s + lvl.amount, 0);
    const aliceMarketPrev = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: 'ETH/USDC',
          side: 'BUY',
          type: 'MARKET',
          quantity: Number((totalAsksQty + 10).toFixed(2))
        })
      })
    ).json()) as { previewId: string; correlationId: string };

    const aliceMarketExec = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          previewId: aliceMarketPrev.previewId,
          idempotencyKey: 'alice-mkt-1'
        })
      })
    ).json()) as {
      order: {
        id: string;
        status: string;
        remainingQuantity: number;
        unfilledCancelledQuantity?: number;
        finalizedReason?: string;
      };
      fills: Array<{ tradeId: string; makerOrderId: string }>;
    };
    assert.equal(aliceMarketExec.order.status, 'PARTIALLY_FILLED');
    assert.equal(aliceMarketExec.order.remainingQuantity, 0);
    assert.ok((aliceMarketExec.order.unfilledCancelledQuantity ?? 0) > 0);
    assert.equal(
      aliceMarketExec.order.finalizedReason,
      'UNFILLED_MARKET_REMAINDER_CANCELLED'
    );
    assert.ok(aliceMarketExec.fills.length > 0);
    assert.ok(ctx.collections.fillCol.docs.length >= aliceMarketExec.fills.length);

    // Partially filled MARKET order must NOT appear in open orders (both MatchingEngine & HTTP)
    const aliceOpenOrders = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/orders`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json()) as { orders: Array<{ id: string }>; mode: string };
    assert.equal(aliceOpenOrders.mode, 'LOCAL_BOOK');
    assert.ok(!aliceOpenOrders.orders.some((o) => o.id === aliceMarketExec.order.id));
    assert.ok(
      !ctx.matchingEngine
        .getOpenOrders('uid-alice')
        .some((o) => o.id === aliceMarketExec.order.id)
    );

    // 4. Resting LIMIT order hydration after restart
    const aliceLimitPrev = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', type: 'LIMIT', price: 2400, quantity: 1.5 })
      })
    ).json()) as { previewId: string };
    const aliceLimitExec = (await (
      await fetch(`${ctx.baseUrl}/api/orderbook/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ previewId: aliceLimitPrev.previewId, idempotencyKey: 'alice-lim-1' })
      })
    ).json()) as { order: { id: string } };

    const freshEngine = new MatchingEngine('ETH/USDC', 2500);
    const hydratedCount = await hydrateOpenOrders(
      freshEngine,
      ctx.repos.orderRepo.listAllRestingLimitOrders
    );
    assert.ok(hydratedCount >= 1);
    const restored = freshEngine.getOrderById(aliceLimitExec.order.id);
    assert.ok(restored);
    assert.equal(restored?.userId, 'uid-alice');
    assert.equal(restored?.remainingQuantity, 1.5);
    assert.equal(freshEngine.cancelOrderForUser(aliceLimitExec.order.id, 'uid-bob'), 'FORBIDDEN');
    assert.equal(freshEngine.cancelOrderForUser(aliceLimitExec.order.id, 'uid-alice'), 'CANCELLED');

    // 5. Audit trail correlation, simulated labeling, legacy gaps, and stable cursor pagination
    const simRes = await (
      await fetch(`${ctx.baseUrl}/api/simulate-trade`, {
        method: 'POST',
        headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 0.2, price: 2500 })
      })
    ).json() as { simulated: boolean; mode: string; verifiedOnChain: boolean };
    assert.equal(simRes.simulated, true);
    assert.equal(simRes.mode, 'SIMULATED');
    assert.equal(simRes.verifiedOnChain, false);

    // Inject a legacy trade_event without an audit_events record
    ctx.legacyTradeEventsByUid.get('uid-alice')!.push({
      tradeId: 'LEGACY-99',
      timestamp: 1732700000000,
      status: 'EXECUTED',
      asset: 'ETH/USDC',
      action: 'BUY',
      amount: 0.3,
      price: 2450
    });

    const page1 = (await (
      await fetch(`${ctx.baseUrl}/api/audit/events?limit=2`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json()) as {
      events: Array<{ id: string }>;
      nextCursor: string | null;
      hasMore: boolean;
      totalCount: number;
    };
    assert.equal(page1.events.length, 2);
    assert.equal(page1.hasMore, true);
    assert.ok(page1.nextCursor);

    const page2 = (await (
      await fetch(
        `${ctx.baseUrl}/api/audit/events?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        { headers: { Authorization: `Bearer ${aliceToken}` } }
      )
    ).json()) as { events: Array<{ id: string }> };
    assert.equal(page2.events.length, 2);
    const ids1 = new Set(page1.events.map((e) => e.id));
    for (const ev of page2.events) {
      assert.ok(!ids1.has(ev.id), 'Cursor pagination must not repeat events across pages');
    }

    // Legacy event surfaces with explicit gaps
    const legacyTrail = (await (
      await fetch(`${ctx.baseUrl}/api/audit/trades/LEGACY-99`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json()) as { gaps: string[]; timeline: Array<{ legacy?: boolean }> };
    assert.equal(legacyTrail.timeline[0].legacy, true);
    assert.ok(legacyTrail.gaps.includes('missing_correlation_id'));

    // Correlated trail for Alice's market order includes PREVIEW, ORDER_EXECUTE, FILL events & fills
    const mktTrail = (await (
      await fetch(`${ctx.baseUrl}/api/audit/trades/${aliceMarketExec.order.id}`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json()) as {
      correlationId: string;
      mode: string;
      timeline: Array<{ eventType: string }>;
      fills: Array<{ tradeId: string; role: string }>;
      gaps: string[];
    };
    assert.equal(mktTrail.correlationId, aliceMarketPrev.correlationId);
    assert.equal(mktTrail.mode, 'LOCAL_BOOK');
    assert.ok(mktTrail.timeline.some((e) => e.eventType === 'PREVIEW'));
    assert.ok(mktTrail.timeline.some((e) => e.eventType === 'ORDER_EXECUTE'));
    assert.ok(mktTrail.timeline.some((e) => e.eventType === 'FILL'));
    assert.ok(mktTrail.fills.length >= 1);
    assert.equal(mktTrail.fills[0].role, 'TAKER');

    // Alice cannot inspect Bob's order audit trail (403)
    const bobTrailForbidden = await fetch(
      `${ctx.baseUrl}/api/audit/trades/${bobExec.order.id}`,
      { headers: { Authorization: `Bearer ${aliceToken}` } }
    );
    assert.equal(bobTrailForbidden.status, 403);

    // Filter audit events by mode=LOCAL_BOOK and status=EXECUTED
    const filteredEvents = (await (
      await fetch(`${ctx.baseUrl}/api/audit/events?mode=LOCAL_BOOK&status=EXECUTED`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json()) as { events: Array<{ mode: string; status: string }>; gaps: string[] };
    assert.ok(filteredEvents.events.length >= 1);
    assert.ok(filteredEvents.events.every((e) => e.mode === 'LOCAL_BOOK' && e.status === 'EXECUTED'));
    assert.ok(Array.isArray(filteredEvents.gaps));
  } finally {
    await ctx.close();
  }
});

test('Expired paper preview invalidation, quoteWarnings fallback, and RuleEngine PAPER vs VAULT isolation', async () => {
  const ctx = await createFullTestContext({ previewTtlMs: 15 });
  try {
    const aliceToken = await issueToken(ctx.baseUrl, 'fb-alice', [
      'read:portfolio',
      'write:paper'
    ]);

    const prevRes = (await (
      await fetch(`${ctx.baseUrl}/api/paper/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', quantity: 0.5 })
      })
    ).json()) as { previewId: string; price: number };

    await new Promise((r) => setTimeout(r, 35));

    const expiredExec = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: prevRes.previewId, idempotencyKey: 'exp-1' })
    });
    assert.equal(expiredExec.status, 409);
    const expiredJson = (await expiredExec.json()) as {
      code: string;
      freshPreview: { previewId: string };
    };
    assert.equal(expiredJson.code, 'PREVIEW_INVALIDATED');
    assert.ok(expiredJson.freshPreview.previewId);

    // Execute freshPreview, then drop live quote to trigger quoteWarnings in summary
    const freshExec = await fetch(`${ctx.baseUrl}/api/paper/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        previewId: expiredJson.freshPreview.previewId,
        idempotencyKey: 'exp-fresh-1'
      })
    });
    assert.equal(freshExec.status, 200);

    ctx.quoteService.setTestQuoteOverride('ETH/USDC', null);
    const portWithWarning = (await (
      await fetch(`${ctx.baseUrl}/api/paper/portfolio`, {
        headers: { Authorization: `Bearer ${aliceToken}` }
      })
    ).json()) as {
      summary: { quoteWarnings: string[]; enrichedPositions: Array<{ markPriceSource: string }> };
    };
    assert.equal(portWithWarning.summary.quoteWarnings.length, 1);
    assert.equal(portWithWarning.summary.enrichedPositions[0].markPriceSource, 'entry_fallback');
  } finally {
    await ctx.close();
  }

  // RuleEngine VAULT vs PAPER isolation without mutating global vaultAddress
  const engine = new MatchingEngine('ETH/USDC', 2500);
  const cc = new ContractClient('');
  const submittedVaults: Array<string | undefined> = [];
  cc.submitTrade = async (_amt, _price, _recipient, vaultOverride) => {
    submittedVaults.push(vaultOverride);
    return {
      hash: '0xdeadbeef' as `0x${string}`,
      receipt: {},
      outcome: 'PENDING_APPROVAL',
      tradeId: '77',
      attempted: true,
      decodedEvents: []
    };
  };

  const re = new RuleEngine(cc, engine);
  re.setUserConfig('uid-vault-user', {
    id: 'vault-strat',
    name: 'Vault Strat',
    assetPair: 'ETH/USDC',
    trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2600 },
    spendingCap: { maxTotalSpend: 5, maxPerTradeSpend: 2, currentTotalSpend: 0 },
    approvalThreshold: { thresholdAmount: 0.5 },
    action: 'BUY',
    tradeAmount: 1,
    active: true,
    executionMode: 'VAULT',
    vaultAddress: '0x1111111111111111111111111111111111111111'
  });
  re.setUserConfig('uid-paper-user', {
    id: 'paper-strat',
    name: 'Paper Strat',
    assetPair: 'ETH/USDC',
    trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2600 },
    spendingCap: { maxTotalSpend: 5, maxPerTradeSpend: 2, currentTotalSpend: 0 },
    approvalThreshold: { thresholdAmount: 0.5 },
    action: 'BUY',
    tradeAmount: 0.5,
    active: true,
    executionMode: 'PAPER',
    vaultAddress: ''
  });

  // Global ContractClient.vaultAddress must remain untouched (null)
  assert.equal(cc.vaultAddress, null);

  const evalResults = await re.evaluateAll({
    asset: 'ETH/USDC',
    price: 2450,
    timestamp: Date.now(),
    source: 'backpack'
  });
  assert.equal(evalResults.length, 2);
  const vaultEval = evalResults.find((r) => r.firebaseUid === 'uid-vault-user')!;
  const paperEval = evalResults.find((r) => r.firebaseUid === 'uid-paper-user')!;
  assert.equal(vaultEval.outcome, 'PENDING_APPROVAL');
  assert.equal(vaultEval.tradeId, '77');
  assert.equal(paperEval.outcome, 'EXECUTED');
  assert.equal(paperEval.txHash, undefined);
  assert.deepEqual(submittedVaults, ['0x1111111111111111111111111111111111111111']);
});

test('Kill Switch toggle automatically cancels all active AI/manual paper positions, limit orders, strategies, pending approvals, locks trading until toggled off', async () => {
  const ctx = await createFullTestContext();
  try {
    // 1. Place a MANUAL Spot paper BUY (ETH/USDC) and an AI_AGENT paper BUY (SOL/USDC)
    const manualBuy = await fetch(`${ctx.baseUrl}/api/paper/trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'ETH/USDC',
        side: 'BUY',
        orderType: 'MARKET',
        quantity: 2,
        price: 2500,
        source: 'MANUAL'
      })
    });
    assert.equal(manualBuy.status, 200);

    const agentBuy = await fetch(`${ctx.baseUrl}/api/paper/trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'SOL/USDC',
        side: 'BUY',
        orderType: 'MARKET',
        quantity: 10,
        price: 150,
        source: 'AI_AGENT',
        aiModel: 'Gemma-4-31B-IT'
      })
    });
    assert.equal(agentBuy.status, 200);

    // 2. Place a resting manual LIMIT order below market
    const limitRes = await fetch(`${ctx.baseUrl}/api/orderbook/order`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ side: 'BUY', type: 'LIMIT', price: 2000, quantity: 0.5 })
    });
    assert.equal(limitRes.status, 200);

    // 3. Create an active AI rule & seed a PENDING_APPROVAL trade
    const stratRes = await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Kill Switch Strategy Check',
        assetPair: 'ETH/USDC',
        action: 'BUY',
        trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2300 },
        tradeAmount: 0.25,
        spendingCap: { maxPerTradeSpend: 0.5, maxTotalSpend: 2.0 },
        approvalThreshold: { thresholdAmount: 0.2 },
        active: true
      })
    });
    assert.equal(stratRes.status, 201);

    await ctx.eventListener.pushEventForUser('uid-alice', {
      tradeId: 'PND-KILL-1',
      timestamp: Date.now(),
      status: 'PENDING_APPROVAL',
      asset: 'ETH/USDC',
      action: 'BUY',
      amount: 1,
      price: 2500,
      reason: 'Awaiting owner approval'
    });

    // 4. Toggle Kill Switch ON -> cancels ALL trades (agent + manual), limit orders, rules, and pending approvals
    const killOnRes = await fetch(`${ctx.baseUrl}/api/kill-switch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: true })
    });
    assert.equal(killOnRes.status, 200);
    const killJson = (await killOnRes.json()) as {
      success: boolean;
      active: boolean;
      deactivatedCount: number;
      cancelledOrdersCount: number;
      closedPositionsCount: number;
      rejectedPendingCount: number;
      portfolio: { positions: Record<string, unknown>; cashBalanceUsd: number };
    };

    assert.equal(killJson.success, true);
    assert.equal(killJson.active, true);
    assert.equal(killJson.deactivatedCount, 1);
    assert.equal(killJson.cancelledOrdersCount, 1);
    assert.equal(killJson.closedPositionsCount, 2);
    assert.equal(killJson.rejectedPendingCount, 1);
    assert.deepEqual(killJson.portfolio.positions, {});
    assert.equal(killJson.portfolio.cashBalanceUsd, 100_000);
    assert.equal(ctx.matchingEngine.getOpenOrders('uid-alice').length, 0);
    assert.equal(
      ctx.ruleEngine.getUserConfigs('uid-alice').every((c) => c.active === false),
      true
    );

    // 5. While Kill Switch is ON, new manual & AI orders are halted with 423
    const blockedPaper = await fetch(`${ctx.baseUrl}/api/paper/trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'ETH/USDC',
        side: 'BUY',
        orderType: 'MARKET',
        quantity: 0.1,
        price: 2500,
        source: 'MANUAL'
      })
    });
    assert.equal(blockedPaper.status, 423);

    const blockedAi = await fetch(`${ctx.baseUrl}/api/ai/paper-trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'buy 1 sol', activeSymbol: 'SOL/USDC' })
    });
    assert.equal(blockedAi.status, 423);

    // 6. Toggle Kill Switch OFF -> resumes trading
    const resumeRes = await fetch(`${ctx.baseUrl}/api/kill-switch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false })
    });
    assert.equal(resumeRes.status, 200);
    assert.equal(((await resumeRes.json()) as { active: boolean }).active, false);

    const resumedBuy = await fetch(`${ctx.baseUrl}/api/paper/trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'ETH/USDC',
        side: 'BUY',
        orderType: 'MARKET',
        quantity: 0.2,
        price: 2500,
        source: 'MANUAL'
      })
    });
    assert.equal(resumedBuy.status, 200);
  } finally {
    await ctx.close();
  }
});

test('AI agent honors options (Max Budget cap, CANCEL pair, CSV export) and blocks over-budget trades', async () => {
  const ctx = await createFullTestContext();
  try {
    // 1. Over-budget AI order is rejected/cancelled by Max Budget option
    const overBudget = await fetch(`${ctx.baseUrl}/api/ai/paper-trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'buy the 1000 SOL',
        activeSymbol: 'SOL/USDC',
        marketPrices: { 'SOL/USDC': 70 },
        options: {
          maxBudgetUsd: 5000
        }
      })
    });
    assert.equal(overBudget.status, 400);
    const overJson = (await overBudget.json()) as { code: string };
    assert.equal(overJson.code, 'MAX_BUDGET_EXCEEDED');

    // 2. Within Max Budget ($80,000), execute AI buy 500 SOL + manual ETH spot trade
    const okBuy = await fetch(`${ctx.baseUrl}/api/ai/paper-trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '',
        activeSymbol: 'SOL/USDC',
        marketPrices: { 'SOL/USDC': 70 },
        forceExecute: true,
        options: {
          action: 'BUY',
          symbol: 'SOL/USDC',
          orderMode: 'MARKET',
          quantity: 500,
          maxBudgetUsd: 80000,
          applyOverrides: true
        }
      })
    });
    assert.equal(okBuy.status, 200);
    const okJson = (await okBuy.json()) as {
      status: string;
      portfolio: { positions: Record<string, { quantity: number }> };
    };
    assert.equal(okJson.status, 'executed');
    assert.equal(okJson.portfolio.positions['SOL/USDC']?.quantity, 500);

    // 3. Cancel ONLY SOL/USDC via agent CANCEL option
    const cancelSol = await fetch(`${ctx.baseUrl}/api/ai/paper-trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '',
        activeSymbol: 'SOL/USDC',
        marketPrices: { 'SOL/USDC': 70 },
        options: {
          action: 'CANCEL',
          symbol: 'SOL/USDC',
          applyOverrides: true
        }
      })
    });
    assert.equal(cancelSol.status, 200);
    const cancelJson = (await cancelSol.json()) as {
      status: string;
      closedPositionsCount: number;
      portfolio: { positions: Record<string, unknown>; trades: unknown[] };
    };
    assert.equal(cancelJson.status, 'cancelled');
    assert.equal(cancelJson.closedPositionsCount, 1);
    assert.equal(cancelJson.portfolio.positions['SOL/USDC'], undefined);
    assert.equal(cancelJson.portfolio.trades.length, 2);

    // 4. Export CSV contains header and all previous executed trades
    const csvRes = await fetch(`${ctx.baseUrl}/api/paper/trades.csv`, {
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Trade ID,Timestamp (ISO),Symbol,Asset,Side'));
    assert.ok(csvText.includes('SOL/USDC,SOL,BUY'));
    assert.ok(csvText.includes('SOL/USDC,SOL,SELL'));
  } finally {
    await ctx.close();
  }
});

test('Security hardening: read-only ContractClient, non-loopback key isolation, CORS allowlist, VAULT owner ACL, server paper quotes, and simulation gating', async () => {
  const prevAllowAnvil = process.env.ALLOW_ANVIL_DEV_KEYS;
  const prevAgentKey = process.env.AGENT_PRIVATE_KEY;
  const prevOwnerKey = process.env.OWNER_PRIVATE_KEY;
  delete process.env.AGENT_PRIVATE_KEY;
  delete process.env.OWNER_PRIVATE_KEY;
  delete process.env.ALLOW_ANVIL_DEV_KEYS;

  try {
    // 1. ContractClient operates read-only without silent hardcoded keys
    const readOnlyClient = new ContractClient('', 'http://127.0.0.1:8545');
    assert.equal(readOnlyClient.agentAccount, null);
    assert.equal(readOnlyClient.ownerAccount, null);
    readOnlyClient.setVaultAddress('0x1111111111111111111111111111111111111111');
    await assert.rejects(() => readOnlyClient.submitTrade(0.1, 2500), VaultSignerNotConfiguredError);
    await assert.rejects(() => readOnlyClient.approveTrade('1'), VaultSignerNotConfiguredError);
    await assert.rejects(() => readOnlyClient.killSwitch(), VaultSignerNotConfiguredError);

    // 2. ALLOW_ANVIL_DEV_KEYS=true must NEVER enable Anvil keys on non-loopback RPC URLs
    process.env.ALLOW_ANVIL_DEV_KEYS = 'true';
    const remoteClient = new ContractClient('', 'https://mainnet.infura.io/v3/demo');
    assert.equal(remoteClient.agentAccount, null);
    assert.equal(remoteClient.ownerAccount, null);

    const localClient = new ContractClient('', 'http://127.0.0.1:8545');
    assert.ok(localClient.agentAccount);
    assert.ok(localClient.ownerAccount);
  } finally {
    if (prevAllowAnvil === undefined) delete process.env.ALLOW_ANVIL_DEV_KEYS;
    else process.env.ALLOW_ANVIL_DEV_KEYS = prevAllowAnvil;
    if (prevAgentKey === undefined) delete process.env.AGENT_PRIVATE_KEY;
    else process.env.AGENT_PRIVATE_KEY = prevAgentKey;
    if (prevOwnerKey === undefined) delete process.env.OWNER_PRIVATE_KEY;
    else process.env.OWNER_PRIVATE_KEY = prevOwnerKey;
  }

  // 3. Origin allowlist & Backpack query validation
  assert.equal(isOriginAllowed('http://localhost:3000'), true);
  assert.equal(isOriginAllowed('https://evil.example'), false);

  const bp = new BackpackClient();
  await assert.rejects(() => bp.getTicker('ETH_USDC&inject=1'), /Invalid market symbol/);
  await assert.rejects(() => bp.getKlines('ETH_USDC', 'invalid_tf'), /Invalid kline interval/);

  // 4. Simulation endpoints gated closed when allowSimulationEndpoints=false
  const gatedCtx = await createFullTestContext({ allowSimulationEndpoints: false });
  try {
    for (const [path, body] of [
      ['/api/price/nudge', { delta: -10 }],
      ['/api/price/set', { price: 1200 }],
      ['/api/price/reset', {}],
      ['/api/simulate-trade', { amount: 0.1 }]
    ] as const) {
      const r = await fetch(`${gatedCtx.baseUrl}${path}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      assert.equal(r.status, 403, `Expected 403 when simulation disabled for ${path}`);
    }
  } finally {
    await gatedCtx.close();
  }

  // 5. Cross-user VAULT isolation, CORS 403, POST /api/config validation, and server-side paper prices
  const aliceVault = '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9';
  const ctx = await createFullTestContext({
    initialVaultAddress: aliceVault,
    vaultOwnerUid: 'uid-alice',
    allowSimulationEndpoints: true
  });

  try {
    // Disallowed CORS origin is rejected with 403
    const corsEvil = await fetch(`${ctx.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(corsEvil.status, 403);

    // Invalid POST /api/config payload returns 400
    const badConfig = await fetch(`${ctx.baseUrl}/api/config`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bad', action: 'BUY', tradeAmount: -5 })
    });
    assert.equal(badConfig.status, 400);

    // Non-owner Bob cannot save a VAULT strategy (403)
    const bobVaultStrat = await fetch(`${ctx.baseUrl}/api/strategies`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-bob', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bob Hijack',
        assetPair: 'ETH/USDC',
        action: 'BUY',
        trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2400 },
        tradeAmount: 0.2,
        spendingCap: { maxPerTradeSpend: 1, maxTotalSpend: 5 },
        approvalThreshold: { thresholdAmount: 0.5 },
        executionMode: 'VAULT',
        vaultAddress: aliceVault
      })
    });
    assert.equal(bobVaultStrat.status, 403);

    // Non-owner Bob's pending numeric trade cannot invoke on-chain approveTrade (403)
    ctx.legacyTradeEventsByUid.set('uid-bob', [
      {
        tradeId: '42',
        timestamp: Date.now(),
        status: 'PENDING_APPROVAL',
        asset: 'ETH/USDC',
        action: 'BUY',
        amount: 1,
        price: 2500,
        mode: 'VAULT',
        verifiedOnChain: true
      }
    ]);
    const bobApprove = await fetch(`${ctx.baseUrl}/api/trade/approve`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-bob', 'Content-Type': 'application/json' },
      body: JSON.stringify({ tradeId: '42' })
    });
    assert.equal(bobApprove.status, 403);

    // Bob calling /api/kill-switch with only PAPER strategies deactivates Bob's strategies cleanly
    // without touching Alice's configured server AgentVault
    const bobPaperKill = await fetch(`${ctx.baseUrl}/api/kill-switch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-bob' }
    });
    assert.equal(bobPaperKill.status, 200);
    assert.equal((ctx.getContractCalls() as { contractKillCalls: number }).contractKillCalls, 0);

    // Owner Alice calling /api/kill-switch executes on-chain killSwitch and engages kill-switch halt
    const aliceKill = await fetch(`${ctx.baseUrl}/api/kill-switch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice' }
    });
    assert.equal(aliceKill.status, 200);
    assert.equal((ctx.getContractCalls() as { contractKillCalls: number }).contractKillCalls, 1);

    // Disengage kill-switch before exercising paper trade price enforcement
    const aliceResume = await fetch(`${ctx.baseUrl}/api/kill-switch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false })
    });
    assert.equal(aliceResume.status, 200);

    // POST /api/price/set rejects non-positive prices
    const badPriceSet = await fetch(`${ctx.baseUrl}/api/price/set`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ price: -100 })
    });
    assert.equal(badPriceSet.status, 400);

    // POST /api/paper/trade and /api/paper/close ignore forged client prices and use server quote ($2500)
    const forgedTradeRes = await fetch(`${ctx.baseUrl}/api/paper/trade`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'ETH/USDC', side: 'BUY', quantity: 1, price: 0.01 })
    });
    assert.equal(forgedTradeRes.status, 200);
    const forgedTradeJson = (await forgedTradeRes.json()) as { trade: { price: number } };
    assert.equal(forgedTradeJson.trade.price, 2500);

    const forgedCloseRes = await fetch(`${ctx.baseUrl}/api/paper/close`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fb-alice', 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: 'ETH/USDC', price: 999999 })
    });
    assert.equal(forgedCloseRes.status, 200);
    const forgedCloseJson = (await forgedCloseRes.json()) as { trade: { price: number } };
    assert.equal(forgedCloseJson.trade.price, 2500);
  } finally {
    await ctx.close();
  }
});
