import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAgentRunnerApp } from '../../agent-runner/src/app.js';
import {
  createMcpTokenRepository,
  type McpTokenCollectionLike,
  type McpTokenDocument
} from '../../agent-runner/src/db/mcpTokenRepository.js';
import type { PersistedStrategy } from '../../agent-runner/src/db/strategyRepository.js';
import type { Order } from '../../agent-runner/src/orderbook/types.js';
import { MatchingEngine } from '../../agent-runner/src/orderbook/matchingEngine.js';
import { PriceFeedService } from '../../agent-runner/src/priceFeed.js';
import { ContractClient } from '../../agent-runner/src/contractClient.js';
import { RuleEngine } from '../../agent-runner/src/ruleEngine.js';
import { EventListenerService } from '../../agent-runner/src/eventListener.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_DIST = path.resolve(__dirname, '../dist/index.js');

function createTestCollection(): McpTokenCollectionLike {
  const docs: McpTokenDocument[] = [];
  function matches(doc: McpTokenDocument, filter: Record<string, unknown>) {
    return Object.entries(filter).every(
      ([k, v]) => (doc as unknown as Record<string, unknown>)[k] === v
    );
  }
  return {
    async findOne(filter) {
      return docs.find((d) => matches(d, filter)) ?? null;
    },
    find(filter) {
      const rows = docs.filter((d) => matches(d, filter));
      return {
        sort() {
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
      docs.push({ ...doc });
      return { insertedId: doc.id };
    },
    async findOneAndUpdate(filter, update) {
      const idx = docs.findIndex((d) => matches(d, filter));
      if (idx === -1) return null;
      docs[idx] = { ...docs[idx], ...(update.$set as Partial<McpTokenDocument>) };
      return { ...docs[idx] };
    },
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => matches(d, filter));
      if (idx !== -1) {
        docs[idx] = { ...docs[idx], ...(update.$set as Partial<McpTokenDocument>) };
      }
      return { modifiedCount: idx === -1 ? 0 : 1 };
    }
  };
}

async function startFixtureServer() {
  const testCollection = createTestCollection();
  const mcpRepo = createMcpTokenRepository(async () => testCollection);
  const matchingEngine = new MatchingEngine('ETH/USDC', 2500);
  const priceFeed = new PriceFeedService(matchingEngine);
  const contractClient = new ContractClient('');
  const ruleEngine = new RuleEngine(contractClient, matchingEngine);
  const eventListener = new EventListenerService(contractClient);

  const strategies: Record<string, PersistedStrategy[]> = {
    'uid-alice': [
      {
        id: 'strat-alice-momentum',
        firebaseUid: 'uid-alice',
        name: 'Alice Momentum Guard',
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
    ],
    'uid-bob': [
      {
        id: 'strat-bob-private',
        firebaseUid: 'uid-bob',
        name: 'Bob Private Strategy',
        assetPair: 'ETH/USDC',
        trigger: { asset: 'ETH/USDC', type: 'PRICE_ABOVE', targetPrice: 3900 },
        spendingCap: { maxTotalSpend: 8, maxPerTradeSpend: 2, currentTotalSpend: 0 },
        approvalThreshold: { thresholdAmount: 1 },
        action: 'SELL',
        tradeAmount: 1.0,
        active: true,
        vaultAddress: '',
        createdAt: 1732790000000,
        updatedAt: 1732790000000
      }
    ]
  };

  const orders: Record<string, Order[]> = {
    'uid-alice': [
      {
        id: 'ord-alice-1',
        userId: 'uid-alice',
        symbol: 'ETH/USDC',
        side: 'BUY',
        type: 'LIMIT',
        price: 2410,
        quantity: 0.75,
        filledQuantity: 0.25,
        remainingQuantity: 0.5,
        status: 'PARTIALLY_FILLED',
        timestamp: 1732790100000
      }
    ],
    'uid-bob': [
      {
        id: 'ord-bob-1',
        userId: 'uid-bob',
        symbol: 'ETH/USDC',
        side: 'SELL',
        type: 'LIMIT',
        price: 3500,
        quantity: 2.0,
        filledQuantity: 0,
        remainingQuantity: 2.0,
        status: 'OPEN',
        timestamp: 1732790200000
      }
    ]
  };

  const fbMap: Record<string, { uid: string }> = {
    'fb-alice': { uid: 'uid-alice' },
    'fb-empty': { uid: 'uid-empty' }
  };

  const app = createAgentRunnerApp({
    matchingEngine,
    priceFeed,
    contractClient,
    ruleEngine,
    eventListener,
    auth: {
      isFirebaseConfigured: () => true,
      verifyFirebaseToken: async (tok) => {
        const user = fbMap[tok];
        if (!user) throw new Error('Unauthorized');
        return user;
      },
      verifyMcpConnectionToken: mcpRepo.verifyToken
    },
    repositories: {
      listStrategiesByUid: async (uid) => strategies[uid] ?? [],
      listOpenOrdersByUid: async (uid) =>
        (orders[uid] ?? []).filter(
          (o) => o.status === 'OPEN' || o.status === 'PARTIALLY_FILLED'
        ),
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
    close: () =>
      new Promise<void>((resolve, reject) => {
        priceFeed.stop();
        server.close((err) => (err ? reject(err) : resolve()));
      })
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

  const client = new Client({ name: 'atlas-test-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

test('MCP stdio server tool discovery, owner-scoped reads, empty accounts, and revoked token rejection', async () => {
  const backend = await startFixtureServer();
  try {
    // Issue token for Alice via Firebase-authenticated endpoint
    const aliceTokenRes = await fetch(`${backend.apiUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ label: 'Test Claude Desktop' })
    });
    assert.equal(aliceTokenRes.status, 201);
    const aliceIssued = (await aliceTokenRes.json()) as {
      token: string;
      tokenMeta: { id: string };
    };

    const client = await connectMcpClient(backend.apiUrl, aliceIssued.token);
    try {
      // 1. Tool discovery: exactly two read-only tools, no userId parameter
      const listed = await client.listTools();
      const toolNames = listed.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, ['list_my_open_orders', 'list_my_strategies']);

      for (const tool of listed.tools) {
        const props = Object.keys(
          (tool.inputSchema?.properties as Record<string, unknown> | undefined) ?? {}
        );
        assert.deepEqual(props, [], `Tool ${tool.name} must not accept userId or extra params`);
        assert.equal(tool.annotations?.readOnlyHint, true);
      }

      // 2. Call list_my_strategies for Alice
      const stratCall = await client.callTool({ name: 'list_my_strategies', arguments: {} });
      assert.ok(!stratCall.isError, `Expected no error from list_my_strategies, got: ${JSON.stringify(stratCall)}`);
      const stratText = (stratCall.content as Array<{ type: string; text: string }>)[0].text;
      const stratParsed = JSON.parse(stratText) as {
        count: number;
        strategies: PersistedStrategy[];
      };
      assert.equal(stratParsed.count, 1);
      assert.equal(stratParsed.strategies[0].id, 'strat-alice-momentum');
      assert.ok(!stratText.includes('strat-bob-private'));

      // 3. Call list_my_open_orders for Alice
      const orderCall = await client.callTool({ name: 'list_my_open_orders', arguments: {} });
      assert.ok(!orderCall.isError, `Expected no error from list_my_open_orders, got: ${JSON.stringify(orderCall)}`);
      const orderText = (orderCall.content as Array<{ type: string; text: string }>)[0].text;
      const orderParsed = JSON.parse(orderText) as {
        count: number;
        orders: Order[];
      };
      assert.equal(orderParsed.count, 1);
      assert.equal(orderParsed.orders[0].id, 'ord-alice-1');
      assert.ok(!orderText.includes('ord-bob-1'));

      // 4. Attempting to pass userId from model is rejected by strict schema
      const invalidArgsCall = await client.callTool({
        name: 'list_my_strategies',
        arguments: { userId: 'uid-bob' }
      });
      assert.equal(invalidArgsCall.isError, true);
      const invalidArgsText = (
        invalidArgsCall.content as Array<{ type: string; text: string }>
      )[0].text;
      assert.match(invalidArgsText, /Invalid arguments/i);

      // 5. Revoke Alice's token and confirm MCP calls fail cleanly
      const revokeRes = await fetch(
        `${backend.apiUrl}/api/mcp/tokens/${aliceIssued.tokenMeta.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer fb-alice' }
        }
      );
      assert.equal(revokeRes.status, 200);

      const revokedStratCall = await client.callTool({
        name: 'list_my_strategies',
        arguments: {}
      });
      assert.equal(revokedStratCall.isError, true);

      const revokedOrderCall = await client.callTool({
        name: 'list_my_open_orders',
        arguments: {}
      });
      assert.equal(revokedOrderCall.isError, true);
    } finally {
      await client.close();
    }

    // 6. Empty account returns empty lists cleanly
    const emptyTokenRes = await fetch(`${backend.apiUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-empty',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ label: 'Empty User Client' })
    });
    const emptyIssued = (await emptyTokenRes.json()) as { token: string };

    const emptyClient = await connectMcpClient(backend.apiUrl, emptyIssued.token);
    try {
      const emptyStratCall = await emptyClient.callTool({
        name: 'list_my_strategies',
        arguments: {}
      });
      assert.ok(!emptyStratCall.isError);
      const emptyStratParsed = JSON.parse(
        (emptyStratCall.content as Array<{ type: string; text: string }>)[0].text
      );
      assert.deepEqual(emptyStratParsed, { count: 0, strategies: [] });

      const emptyOrderCall = await emptyClient.callTool({
        name: 'list_my_open_orders',
        arguments: {}
      });
      assert.ok(!emptyOrderCall.isError);
      const emptyOrderParsed = JSON.parse(
        (emptyOrderCall.content as Array<{ type: string; text: string }>)[0].text
      );
      assert.deepEqual(emptyOrderParsed, { count: 0, orders: [] });
    } finally {
      await emptyClient.close();
    }
  } finally {
    await backend.close();
  }
});
