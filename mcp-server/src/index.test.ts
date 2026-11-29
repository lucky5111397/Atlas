import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAgentRunnerApp } from '../../agent-runner/src/app.js';
import {
  ALL_MCP_PERMISSIONS,
  createMcpTokenRepository,
  hashMcpToken,
  type McpPermission,
  type McpTokenDocument
} from '../../agent-runner/src/db/mcpTokenRepository.js';
import {
  createPaperPortfolioRepository,
  type PaperPortfolioDocument
} from '../../agent-runner/src/db/paperPortfolioRepository.js';
import {
  createPaperPreviewRepository,
  type PaperPreviewDocument
} from '../../agent-runner/src/db/paperPreviewRepository.js';
import {
  createIdempotencyRepository,
  type IdempotencyDocument
} from '../../agent-runner/src/db/idempotencyRepository.js';
import {
  createStrategyRepository,
  type StrategyDocument
} from '../../agent-runner/src/db/strategyRepository.js';
import {
  createOrderRepository,
  type OrderDocument
} from '../../agent-runner/src/db/orderRepository.js';
import {
  createFillRepository,
  type OrderFillDocument
} from '../../agent-runner/src/db/fillRepository.js';
import {
  createOrderbookPreviewRepository,
  type OrderbookPreviewDocument
} from '../../agent-runner/src/db/orderbookPreviewRepository.js';
import {
  createAuditRepository,
  type AuditEventDocument
} from '../../agent-runner/src/db/auditRepository.js';
import { ForbiddenError } from '../../agent-runner/src/db/mongoClient.js';
import {
  createMarketQuoteService,
  type QuoteOverrideInput
} from '../../agent-runner/src/marketQuoteService.js';
import { MatchingEngine } from '../../agent-runner/src/orderbook/matchingEngine.js';
import { PriceFeedService } from '../../agent-runner/src/priceFeed.js';
import { ContractClient } from '../../agent-runner/src/contractClient.js';
import { RuleEngine } from '../../agent-runner/src/ruleEngine.js';
import { EventListenerService } from '../../agent-runner/src/eventListener.js';
import type { TradeEventPayload } from '../../shared/types/agentConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(__dirname, '..');
const MCP_SERVER_DIST = path.resolve(MCP_ROOT, 'dist/index.js');
const CODEX_CONFIG_PATH = path.resolve(MCP_ROOT, 'codex_config.example.toml');
const CLAUDE_CONFIG_PATH = path.resolve(MCP_ROOT, 'claude_desktop_config.example.json');

const ALL_EXPECTED_TOOLS = [
  'cancel_local_book_order',
  'delete_my_strategy',
  'draft_strategy',
  'get_local_book_depth',
  'get_market_quote',
  'get_my_paper_portfolio',
  'get_my_strategy',
  'get_trade_audit_trail',
  'list_my_open_orders',
  'list_my_strategies',
  'list_my_trade_events',
  'pause_my_strategy',
  'place_local_book_order',
  'place_paper_order',
  'preview_local_book_order',
  'preview_paper_order',
  'resume_my_strategy',
  'save_my_strategy'
].sort();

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
        if (!v.some((sub) => matchFilter(doc, sub as Record<string, unknown>))) {
          return false;
        }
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
        const cmp = String(av ?? '').localeCompare(String(bv ?? ''));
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

async function startFixtureBackend(options?: {
  previewTtlMs?: number;
  initialQuotes?: Record<string, QuoteOverrideInput | null>;
}) {
  const mcpCol = createInMemoryCollection<McpTokenDocument>([
    (d) => d.tokenHash,
    (d) => d.id
  ]);
  const portfolioCol = createInMemoryCollection<PaperPortfolioDocument>([(d) => d.firebaseUid]);
  const paperPreviewCol = createInMemoryCollection<PaperPreviewDocument>([(d) => d.previewId]);
  const orderbookPreviewCol = createInMemoryCollection<OrderbookPreviewDocument>([
    (d) => d.previewId
  ]);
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
      'BTC/USDC': { price: 95000, priceSource: 'backpack', timestamp: 1732800000000 },
      'SOL/USDC': { price: 150, priceSource: 'backpack', timestamp: 1732800000000 }
    }
  });

  const matchingEngine = new MatchingEngine('ETH/USDC', 2500);
  const priceFeed = new PriceFeedService(matchingEngine);
  const contractClient = new ContractClient('');
  let contractSubmitCalls = 0;
  let contractKillCalls = 0;
  let setVaultCalls = 0;
  const origSetVault = contractClient.setVaultAddress.bind(contractClient);
  contractClient.setVaultAddress = (addr: string) => {
    setVaultCalls++;
    origSetVault(addr);
  };
  contractClient.submitTrade = async () => {
    contractSubmitCalls++;
    throw new Error('ContractClient.submitTrade must never be invoked for MCP or PAPER actions');
  };
  contractClient.killSwitch = async () => {
    contractKillCalls++;
    return { hash: '0x1111' as `0x${string}`, receipt: {} as any };
  };

  const ruleEngine = new RuleEngine(contractClient, matchingEngine);
  const eventListener = new EventListenerService(contractClient);
  contractClient.publicClient.watchContractEvent = (() =>
    () => {}) as unknown as typeof contractClient.publicClient.watchContractEvent;
  eventListener.setAuditAppender(auditRepo.appendAuditEvent);
  eventListener.pushEventForUser = async (uid, ev) => {
    const existing = legacyTradeEventsByUid.get(uid) ?? [];
    legacyTradeEventsByUid.set(uid, [ev, ...existing.filter((x) => x.tradeId !== ev.tradeId)]);
    return ev;
  };

  const app = createAgentRunnerApp({
    matchingEngine,
    priceFeed,
    contractClient,
    ruleEngine,
    eventListener,
    marketQuoteService: quoteService,
    previewTtlMs: options?.previewTtlMs,
    aiDraftGenerator: async (body) => ({
      status: 'draft_ready',
      summary: `Drafted PAPER rule from prompt: ${String((body as { prompt?: string })?.prompt ?? '')}`,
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
    }),
    auth: {
      isFirebaseConfigured: () => true,
      verifyFirebaseToken: async (tok) => {
        if (tok === 'fb-alice') return { uid: 'uid-alice', email: 'alice@example.com' };
        if (tok === 'fb-bob') return { uid: 'uid-bob', email: 'bob@example.com' };
        if (tok === 'fb-empty') return { uid: 'uid-empty', email: 'empty@example.com' };
        throw new Error('Unauthorized');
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
      appendAuditEvent: auditRepo.appendAuditEvent,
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
    apiUrl: `http://127.0.0.1:${port}`,
    quoteService,
    matchingEngine,
    ruleEngine,
    collections: {
      mcpCol,
      strategyCol,
      orderCol,
      auditCol
    },
    legacyTradeEventsByUid,
    repos: {
      strategyRepo,
      orderRepo
    },
    getContractCalls: () => ({ contractSubmitCalls, contractKillCalls, setVaultCalls }),
    close: () =>
      new Promise<void>((resolve, reject) => {
        priceFeed.stop();
        eventListener.stopContractWatcher();
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}

async function issueMcpToken(
  apiUrl: string,
  fbToken: string,
  permissions?: McpPermission[]
): Promise<{ token: string; id: string; permissions: string[] }> {
  const res = await fetch(`${apiUrl}/api/mcp/tokens`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(
      permissions ? { label: 'Test Scoped Client', permissions } : { label: 'Default Client' }
    )
  });
  assert.equal(res.status, 201);
  const json = (await res.json()) as {
    token: string;
    tokenMeta: { id: string; permissions: string[] };
  };
  return {
    token: json.token,
    id: json.tokenMeta.id,
    permissions: json.tokenMeta.permissions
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

  const client = new Client({ name: 'atlas-integration-test-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

function parseToolJson<T = Record<string, unknown>>(
  result: Awaited<ReturnType<Client['callTool']>>
): T {
  const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
  return JSON.parse(text) as T;
}

test('MCP stdio server tool discovery (all 18 tools), strict schemas, annotations, and client config examples', async () => {
  const backend = await startFixtureBackend();
  try {
    const issued = await issueMcpToken(backend.apiUrl, 'fb-alice', [...ALL_MCP_PERMISSIONS]);
    const client = await connectMcpClient(backend.apiUrl, issued.token);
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
        assert.equal(
          tool.annotations?.readOnlyHint,
          expectedReadOnly.has(tool.name),
          `${tool.name} readOnlyHint`
        );
        assert.equal(
          tool.annotations?.destructiveHint,
          expectedDestructive.has(tool.name),
          `${tool.name} destructiveHint`
        );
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
    await backend.close();
  }
});

test('Legacy read-only 2-tool token restrictions, empty accounts, and revoked/expired token rejection', async () => {
  const backend = await startFixtureBackend();
  try {
    // Seed Alice & Bob strategies and resting orders against real repositories
    const stratAlice = await backend.repos.strategyRepo.upsertStrategy('uid-alice', {
      id: 'strat-alice-ro',
      name: 'Alice Momentum Guard',
      assetPair: 'ETH/USDC',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2450 },
      spendingCap: { maxTotalSpend: 5, maxPerTradeSpend: 1.5, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 0.5 },
      action: 'BUY',
      tradeAmount: 0.4,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: ''
    });
    await backend.repos.strategyRepo.upsertStrategy('uid-bob', {
      id: 'strat-bob-ro',
      name: 'Bob Private Strategy',
      assetPair: 'ETH/USDC',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_ABOVE', targetPrice: 3900 },
      spendingCap: { maxTotalSpend: 8, maxPerTradeSpend: 2, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 1 },
      action: 'SELL',
      tradeAmount: 1.0,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: ''
    });

    const aliceEngineRes = backend.matchingEngine.createOrder({
      userId: 'uid-alice',
      symbol: 'ETH/USDC',
      side: 'BUY',
      type: 'LIMIT',
      price: 2350,
      quantity: 0.5
    });
    await backend.repos.orderRepo.saveUserOrder('uid-alice', aliceEngineRes.order);
    const bobEngineRes = backend.matchingEngine.createOrder({
      userId: 'uid-bob',
      symbol: 'ETH/USDC',
      side: 'SELL',
      type: 'LIMIT',
      price: 3500,
      quantity: 1.5
    });
    await backend.repos.orderRepo.saveUserOrder('uid-bob', bobEngineRes.order);

    // Default token issuance grants only ['read:strategies', 'read:orders']
    const aliceRo = await issueMcpToken(backend.apiUrl, 'fb-alice');
    assert.deepEqual(aliceRo.permissions, ['read:strategies', 'read:orders']);

    const client = await connectMcpClient(backend.apiUrl, aliceRo.token);
    try {
      const stratCall = await client.callTool({ name: 'list_my_strategies', arguments: {} });
      assert.ok(!stratCall.isError);
      const stratJson = parseToolJson<{ count: number; strategies: Array<{ id: string }> }>(stratCall);
      assert.equal(stratJson.count, 1);
      assert.equal(stratJson.strategies[0].id, stratAlice.id);

      const orderCall = await client.callTool({ name: 'list_my_open_orders', arguments: {} });
      assert.ok(!orderCall.isError);
      const orderJson = parseToolJson<{ count: number; orders: Array<{ id: string }> }>(orderCall);
      assert.equal(orderJson.count, 1);
      assert.equal(orderJson.orders[0].id, aliceEngineRes.order.id);

      const bookCall = await client.callTool({ name: 'get_local_book_depth', arguments: {} });
      assert.ok(!bookCall.isError);

      // Strict schema rejects userId passed by model
      const userIdReject = await client.callTool({
        name: 'list_my_strategies',
        arguments: { userId: 'uid-bob' }
      });
      assert.equal(userIdReject.isError, true);

      // All higher-privilege tools are denied with 403 by backend
      for (const [tool, args] of [
        ['get_my_paper_portfolio', {}],
        ['get_market_quote', { symbol: 'ETH/USDC' }],
        ['preview_paper_order', { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.01 }],
        ['place_paper_order', { previewId: 'p1', idempotencyKey: 'k1' }],
        ['save_my_strategy', {
          name: 'Blocked',
          action: 'BUY',
          tradeAmount: 0.1,
          trigger: { type: 'PRICE_BELOW', targetPrice: 2400 },
          spendingCap: { maxPerTradeSpend: 0.2, maxTotalSpend: 1 },
          approvalThreshold: { thresholdAmount: 0.2 }
        }],
        ['pause_my_strategy', { id: stratAlice.id }],
        ['resume_my_strategy', { id: stratAlice.id }],
        ['delete_my_strategy', { id: stratAlice.id }],
        ['place_local_book_order', { previewId: 'p2', idempotencyKey: 'k2' }],
        ['cancel_local_book_order', { orderId: aliceEngineRes.order.id }],
        ['list_my_trade_events', {}],
        ['get_trade_audit_trail', { id: aliceEngineRes.order.id }]
      ] as Array<[string, Record<string, unknown>]>) {
        const res = await client.callTool({ name: tool, arguments: args });
        assert.equal(res.isError, true, `${tool} must be rejected for read-only 2-tool token`);
      }

      // Revoke Alice's token -> MCP calls fail cleanly
      const revokeRes = await fetch(`${backend.apiUrl}/api/mcp/tokens/${aliceRo.id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer fb-alice' }
      });
      assert.equal(revokeRes.status, 200);

      const postRevoke = await client.callTool({ name: 'list_my_strategies', arguments: {} });
      assert.equal(postRevoke.isError, true);
    } finally {
      await client.close();
    }

    // Expired token rejection
    const expiredRaw = 'atlas_mcp_0000000000000000000000000000000000000000000000000000000000000099';
    backend.collections.mcpCol.docs.push({
      id: 'mcp_expired_stdio',
      firebaseUid: 'uid-alice',
      tokenHash: hashMcpToken(expiredRaw),
      tokenHint: 'atlas_mcp_0000...0099',
      label: 'Expired',
      permissions: ['read:strategies', 'read:orders'],
      createdAt: new Date(Date.now() - 86_400_000 * 2),
      expiresAt: new Date(Date.now() - 5000),
      revokedAt: null,
      lastUsedAt: null
    });
    const expiredClient = await connectMcpClient(backend.apiUrl, expiredRaw);
    try {
      const res = await expiredClient.callTool({ name: 'list_my_strategies', arguments: {} });
      assert.equal(res.isError, true);
    } finally {
      await expiredClient.close();
    }

    // Empty account returns empty lists cleanly
    const emptyIssued = await issueMcpToken(backend.apiUrl, 'fb-empty');
    const emptyClient = await connectMcpClient(backend.apiUrl, emptyIssued.token);
    try {
      const emptyStrats = parseToolJson(
        await emptyClient.callTool({ name: 'list_my_strategies', arguments: {} })
      );
      assert.deepEqual(emptyStrats, { count: 0, strategies: [] });
      const emptyOrders = parseToolJson(
        await emptyClient.callTool({ name: 'list_my_open_orders', arguments: {} })
      );
      assert.deepEqual(emptyOrders, { count: 0, orders: [] });
    } finally {
      await emptyClient.close();
    }
  } finally {
    await backend.close();
  }
});

test('Acceptance demo flow, cross-user denial, stale preview, idempotent retry, local-book partial fills/cancel, and audit pagination/trail against real createAgentRunnerApp', async () => {
  const backend = await startFixtureBackend({ previewTtlMs: 60_000 });
  try {
    // Seed Strategy X, Strategy Z, Bob's strategy, and resting open orders (Order Y for Alice + Bob's order)
    const stratX = await backend.repos.strategyRepo.upsertStrategy('uid-alice', {
      id: 'strat-alice-x',
      name: 'Strategy X',
      assetPair: 'ETH/USDC',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2400 },
      spendingCap: { maxTotalSpend: 2, maxPerTradeSpend: 0.5, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 0.5 },
      action: 'BUY',
      tradeAmount: 0.2,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: ''
    });
    const stratZ = await backend.repos.strategyRepo.upsertStrategy('uid-alice', {
      id: 'strat-alice-z',
      name: 'Strategy Z',
      assetPair: 'ETH/USDC',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_ABOVE', targetPrice: 3200 },
      spendingCap: { maxTotalSpend: 3, maxPerTradeSpend: 1, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 1 },
      action: 'SELL',
      tradeAmount: 0.3,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: ''
    });
    backend.ruleEngine.setUserConfig('uid-alice', stratX);
    backend.ruleEngine.setUserConfig('uid-alice', stratZ);

    const bobStrat = await backend.repos.strategyRepo.upsertStrategy('uid-bob', {
      id: 'strat-bob-1',
      name: 'Bob Private Strategy',
      assetPair: 'ETH/USDC',
      trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 2300 },
      spendingCap: { maxTotalSpend: 5, maxPerTradeSpend: 1, currentTotalSpend: 0 },
      approvalThreshold: { thresholdAmount: 1 },
      action: 'BUY',
      tradeAmount: 0.5,
      active: true,
      executionMode: 'PAPER',
      vaultAddress: ''
    });
    backend.ruleEngine.setUserConfig('uid-bob', bobStrat);

    const orderYRes = backend.matchingEngine.createOrder({
      userId: 'uid-alice',
      symbol: 'ETH/USDC',
      side: 'BUY',
      type: 'LIMIT',
      price: 2350,
      quantity: 0.5
    });
    await backend.repos.orderRepo.saveUserOrder('uid-alice', orderYRes.order);

    const bobOrderRes = backend.matchingEngine.createOrder({
      userId: 'uid-bob',
      symbol: 'ETH/USDC',
      side: 'SELL',
      type: 'LIMIT',
      price: 3500,
      quantity: 1.0
    });
    await backend.repos.orderRepo.saveUserOrder('uid-bob', bobOrderRes.order);

    const aliceFull = await issueMcpToken(backend.apiUrl, 'fb-alice', [...ALL_MCP_PERMISSIONS]);
    const bobFull = await issueMcpToken(backend.apiUrl, 'fb-bob', [...ALL_MCP_PERMISSIONS]);
    const aliceWriteOnly = await issueMcpToken(backend.apiUrl, 'fb-alice', ['write:strategies']);

    const aliceClient = await connectMcpClient(backend.apiUrl, aliceFull.token);
    try {
      // Turn 1: Show paper balance & positions
      const portRes = await aliceClient.callTool({ name: 'get_my_paper_portfolio', arguments: {} });
      assert.ok(!portRes.isError);
      const portJson = parseToolJson<{ portfolio: { cashBalanceUsd: number } }>(portRes);
      assert.equal(portJson.portfolio.cashBalanceUsd, 100_000);

      // Turn 2: Preview paper buy of 0.01 ETH without mutating portfolio
      const prevRes = await aliceClient.callTool({
        name: 'preview_paper_order',
        arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.01 }
      });
      assert.ok(!prevRes.isError);
      const prevJson = parseToolJson<{
        previewId: string;
        correlationId: string;
        mode: string;
        price: number;
        priceSource: string;
        cashBeforeUsd: number;
        cashAfterUsd: number;
      }>(prevRes);
      assert.equal(prevJson.mode, 'PAPER');
      assert.equal(prevJson.price, 2500);
      assert.equal(prevJson.priceSource, 'backpack');
      assert.equal(prevJson.cashBeforeUsd, 100_000);
      assert.equal(prevJson.cashAfterUsd, 99_975);

      const postPreviewPort = parseToolJson<{ portfolio: { cashBalanceUsd: number } }>(
        await aliceClient.callTool({ name: 'get_my_paper_portfolio', arguments: {} })
      );
      assert.equal(postPreviewPort.portfolio.cashBalanceUsd, 100_000);

      // Paper LIMIT rejection & raw/confirmed bypass rejection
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

      // Turn 3: Execute once + idempotent retry charges once
      const exec1 = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prevJson.previewId, idempotencyKey: 'demo-key-1' }
      });
      assert.ok(!exec1.isError, `Expected place_paper_order success, got: ${JSON.stringify(exec1)}`);
      const exec1Json = parseToolJson<{
        idempotentReplay: boolean;
        trade: { id: string };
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

      // Stale preview (>1% price drift -> 409 PREVIEW_INVALIDATED + freshPreview -> confirm freshPreview)
      const prevDrift = parseToolJson<{ previewId: string }>(
        await aliceClient.callTool({
          name: 'preview_paper_order',
          arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.02 }
        })
      );
      backend.quoteService.setTestQuoteOverride('ETH/USDC', {
        price: 2650,
        priceSource: 'backpack',
        timestamp: 1732800050000
      });
      const staleRes = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prevDrift.previewId, idempotencyKey: 'demo-key-stale' }
      });
      assert.equal(staleRes.isError, true);
      const staleJson = parseToolJson<{
        code: string;
        executed: boolean;
        requiresConfirmation: boolean;
        freshPreview: { previewId: string; price: number };
      }>(staleRes);
      assert.equal(staleJson.code, 'PREVIEW_INVALIDATED');
      assert.equal(staleJson.executed, false);
      assert.equal(staleJson.requiresConfirmation, true);
      assert.equal(staleJson.freshPreview.price, 2650);

      const freshConfirmRes = await aliceClient.callTool({
        name: 'place_paper_order',
        arguments: {
          previewId: staleJson.freshPreview.previewId,
          idempotencyKey: 'demo-key-fresh-confirm'
        }
      });
      assert.ok(!freshConfirmRes.isError);

      // Quote unavailable propagates cleanly (503 QUOTE_UNAVAILABLE)
      backend.quoteService.setTestQuoteOverride('ETH/USDC', null);
      const quoteUnavailableRes = await aliceClient.callTool({
        name: 'get_market_quote',
        arguments: { symbol: 'ETH/USDC' }
      });
      assert.equal(quoteUnavailableRes.isError, true);
      backend.quoteService.setTestQuoteOverride('ETH/USDC', {
        price: 2500,
        priceSource: 'backpack',
        timestamp: 1732800060000
      });

      // Turn 4: Show audit trail and pagination + legacy gap event
      backend.legacyTradeEventsByUid.set('uid-alice', [
        ...(backend.legacyTradeEventsByUid.get('uid-alice') ?? []),
        {
          tradeId: 'LEGACY-MCP-1',
          timestamp: 1732700000000,
          status: 'EXECUTED',
          asset: 'ETH/USDC',
          action: 'BUY',
          amount: 0.25,
          price: 2450
        }
      ]);

      const trailRes = await aliceClient.callTool({
        name: 'get_trade_audit_trail',
        arguments: { id: exec1Json.trade.id }
      });
      assert.ok(!trailRes.isError);
      const trailJson = parseToolJson<{
        correlationId: string;
        mode: string;
        timeline: Array<{
          eventType: string;
          actorType: string;
          priceSource?: string;
          cashBeforeUsd?: number;
          cashAfterUsd?: number;
        }>;
      }>(trailRes);
      assert.equal(trailJson.correlationId, prevJson.correlationId);
      assert.equal(trailJson.mode, 'PAPER');
      const execEv = trailJson.timeline.find((e) => e.eventType === 'EXECUTE');
      assert.ok(execEv);
      assert.equal(execEv.actorType, 'MCP');
      assert.equal(execEv.priceSource, 'backpack');
      assert.equal(execEv.cashBeforeUsd, 100_000);
      assert.equal(execEv.cashAfterUsd, 99_975);

      const page1 = parseToolJson<{ events: Array<{ id: string }>; nextCursor: string | null }>(
        await aliceClient.callTool({
          name: 'list_my_trade_events',
          arguments: { limit: 2 }
        })
      );
      assert.equal(page1.events.length, 2);
      assert.ok(page1.nextCursor);
      const page2 = parseToolJson<{ events: Array<{ id: string }> }>(
        await aliceClient.callTool({
          name: 'list_my_trade_events',
          arguments: { limit: 2, cursor: page1.nextCursor! }
        })
      );
      assert.ok(page2.events.length >= 1);
      const ids1 = new Set(page1.events.map((e) => e.id));
      for (const ev of page2.events) {
        assert.ok(!ids1.has(ev.id), 'Cursor pagination must not repeat events');
      }

      const legacyTrail = parseToolJson<{ gaps: string[] }>(
        await aliceClient.callTool({
          name: 'get_trade_audit_trail',
          arguments: { id: 'LEGACY-MCP-1' }
        })
      );
      assert.ok(legacyTrail.gaps.includes('missing_correlation_id'));

      // Turn 5: Pause Strategy X by name without touching Strategy Z or Bob's strategy; cancel Order Y
      const pauseRes = await aliceClient.callTool({
        name: 'pause_my_strategy',
        arguments: { name: 'Strategy X' }
      });
      assert.ok(!pauseRes.isError);
      assert.equal(backend.ruleEngine.getStrategyConfig('uid-alice', stratX.id)?.active, false);
      assert.equal(backend.ruleEngine.getStrategyConfig('uid-alice', stratZ.id)?.active, true);
      assert.equal(backend.ruleEngine.getStrategyConfig('uid-bob', bobStrat.id)?.active, true);

      const cancelY = await aliceClient.callTool({
        name: 'cancel_local_book_order',
        arguments: { orderId: orderYRes.order.id }
      });
      assert.ok(!cancelY.isError);
      assert.equal(backend.matchingEngine.getOrderById(orderYRes.order.id)?.status, 'CANCELLED');
      assert.equal(backend.matchingEngine.getOrderById(orderYRes.order.id)?.remainingQuantity, 0);
      assert.equal(backend.matchingEngine.getOrderById(bobOrderRes.order.id)?.status, 'OPEN');

      // Draft + Save (active defaults false, PAPER forced) + Get + Resume + Delete + Ambiguity
      const drafted = parseToolJson<{ draft: Record<string, unknown> }>(
        await aliceClient.callTool({
          name: 'draft_strategy',
          arguments: { prompt: 'buy 0.1 ETH below $2400' }
        })
      );
      const saved = parseToolJson<{
        strategy: { id: string; active: boolean; executionMode: string };
      }>(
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

      const fetched = parseToolJson<{ strategy: { id: string } }>(
        await aliceClient.callTool({
          name: 'get_my_strategy',
          arguments: { id: saved.strategy.id }
        })
      );
      assert.equal(fetched.strategy.id, saved.strategy.id);

      const deleted = await aliceClient.callTool({
        name: 'delete_my_strategy',
        arguments: { id: saved.strategy.id }
      });
      assert.ok(!deleted.isError);
      assert.equal(backend.ruleEngine.getStrategyConfig('uid-alice', saved.strategy.id), undefined);

      // Local-book unsupported pair, partial-fill LIMIT resting + cancel, and MARKET remainder NOT open
      const badDepth = await aliceClient.callTool({
        name: 'get_local_book_depth',
        arguments: { symbol: 'SOL/USDC' }
      });
      assert.equal(badDepth.isError, true);

      const depth = parseToolJson<{ asks: Array<{ price: number; amount: number }> }>(
        await aliceClient.callTool({ name: 'get_local_book_depth', arguments: {} })
      );
      const bestAsk = depth.asks[0];
      assert.ok(bestAsk);

      const lbLimitPrev = parseToolJson<{ previewId: string }>(
        await aliceClient.callTool({
          name: 'preview_local_book_order',
          arguments: {
            symbol: 'ETH/USDC',
            side: 'BUY',
            type: 'LIMIT',
            price: bestAsk.price,
            quantity: Number((bestAsk.amount + 1.0).toFixed(4))
          }
        })
      );
      const lbLimitExec = parseToolJson<{
        order: { id: string; status: string; remainingQuantity: number };
      }>(
        await aliceClient.callTool({
          name: 'place_local_book_order',
          arguments: { previewId: lbLimitPrev.previewId, idempotencyKey: 'lb-lim-partial-1' }
        })
      );
      assert.equal(lbLimitExec.order.status, 'PARTIALLY_FILLED');
      assert.equal(lbLimitExec.order.remainingQuantity, 1.0);

      const totalAsksRemaining = backend.matchingEngine
        .getDepth(50)
        .asks.reduce((s, lvl) => s + lvl.amount, 0);
      const lbMarketPrev = parseToolJson<{ previewId: string; correlationId: string }>(
        await aliceClient.callTool({
          name: 'preview_local_book_order',
          arguments: {
            symbol: 'ETH/USDC',
            side: 'BUY',
            type: 'MARKET',
            quantity: Number((totalAsksRemaining + 5).toFixed(2))
          }
        })
      );
      const lbMarketExec = parseToolJson<{
        order: {
          id: string;
          status: string;
          remainingQuantity: number;
          finalizedReason?: string;
        };
      }>(
        await aliceClient.callTool({
          name: 'place_local_book_order',
          arguments: { previewId: lbMarketPrev.previewId, idempotencyKey: 'lb-mkt-partial-1' }
        })
      );
      assert.equal(lbMarketExec.order.status, 'PARTIALLY_FILLED');
      assert.equal(lbMarketExec.order.remainingQuantity, 0);
      assert.equal(
        lbMarketExec.order.finalizedReason,
        'UNFILLED_MARKET_REMAINDER_CANCELLED'
      );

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

      const lbTrail = parseToolJson<{
        timeline: Array<{ eventType: string }>;
        fills: Array<{ role: string }>;
      }>(
        await aliceClient.callTool({
          name: 'get_trade_audit_trail',
          arguments: { id: lbMarketExec.order.id }
        })
      );
      assert.ok(lbTrail.timeline.some((e) => e.eventType === 'PREVIEW'));
      assert.ok(lbTrail.timeline.some((e) => e.eventType === 'ORDER_EXECUTE'));
      assert.ok(lbTrail.timeline.some((e) => e.eventType === 'FILL'));
      assert.ok(lbTrail.fills.length >= 1);

      // Cross-user denial checks (Alice cannot touch Bob's strategy, order, preview, or audit trail)
      const bobClient = await connectMcpClient(backend.apiUrl, bobFull.token);
      let bobPreviewId: string;
      try {
        const bobPrev = parseToolJson<{ previewId: string }>(
          await bobClient.callTool({
            name: 'preview_paper_order',
            arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.1 }
          })
        );
        bobPreviewId = bobPrev.previewId;
      } finally {
        await bobClient.close();
      }

      for (const [tool, args] of [
        ['get_my_strategy', { id: bobStrat.id }],
        ['pause_my_strategy', { id: bobStrat.id }],
        ['resume_my_strategy', { id: bobStrat.id }],
        ['delete_my_strategy', { id: bobStrat.id }],
        ['cancel_local_book_order', { orderId: bobOrderRes.order.id }],
        ['place_paper_order', { previewId: bobPreviewId, idempotencyKey: 'steal-bob-1' }],
        ['get_trade_audit_trail', { id: bobOrderRes.order.id }]
      ] as Array<[string, Record<string, unknown>]>) {
        const denied = await aliceClient.callTool({ name: tool, arguments: args });
        assert.equal(denied.isError, true, `${tool} must reject cross-user access`);
      }
    } finally {
      await aliceClient.close();
    }

    // Write-strategies-only token can resume Strategy X by name via backend fallback
    const writeOnlyClient = await connectMcpClient(backend.apiUrl, aliceWriteOnly.token);
    try {
      const resumed = await writeOnlyClient.callTool({
        name: 'resume_my_strategy',
        arguments: { name: 'Strategy X' }
      });
      assert.ok(!resumed.isError);
      assert.equal(backend.ruleEngine.getStrategyConfig('uid-alice', stratX.id)?.active, true);
    } finally {
      await writeOnlyClient.close();
    }

    // Zero ContractClient invocations across all MCP / PAPER / LOCAL_BOOK actions
    assert.deepEqual(backend.getContractCalls(), {
      contractSubmitCalls: 0,
      contractKillCalls: 0,
      setVaultCalls: 0
    });
  } finally {
    await backend.close();
  }
});

test('Short preview TTL invalidates expired preview and returns freshPreview over MCP', async () => {
  const backend = await startFixtureBackend({ previewTtlMs: 15 });
  try {
    const aliceIssued = await issueMcpToken(backend.apiUrl, 'fb-alice', [
      'read:portfolio',
      'write:paper'
    ]);
    const client = await connectMcpClient(backend.apiUrl, aliceIssued.token);
    try {
      const prev = parseToolJson<{ previewId: string }>(
        await client.callTool({
          name: 'preview_paper_order',
          arguments: { symbol: 'ETH/USDC', side: 'BUY', quantity: 0.05 }
        })
      );
      await new Promise((r) => setTimeout(r, 40));

      const expiredRes = await client.callTool({
        name: 'place_paper_order',
        arguments: { previewId: prev.previewId, idempotencyKey: 'ttl-exp-1' }
      });
      assert.equal(expiredRes.isError, true);
      const expiredJson = parseToolJson<{
        code: string;
        executed: boolean;
        freshPreview: { previewId: string };
      }>(expiredRes);
      assert.equal(expiredJson.code, 'PREVIEW_INVALIDATED');
      assert.equal(expiredJson.executed, false);
      assert.ok(expiredJson.freshPreview.previewId);

      const freshExec = await client.callTool({
        name: 'place_paper_order',
        arguments: {
          previewId: expiredJson.freshPreview.previewId,
          idempotencyKey: 'ttl-fresh-1'
        }
      });
      assert.ok(!freshExec.isError);
    } finally {
      await client.close();
    }
  } finally {
    await backend.close();
  }
});
