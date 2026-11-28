import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAgentRunnerApp } from './app.js';
import {
  createAmdTokenLabClient,
  getAmdTokenLabConfig
} from './ai/amdTokenLabClient.js';
import { createStrategyDraftGenerator } from './ai/strategyDraft.js';
import { MatchingEngine } from './orderbook/matchingEngine.js';
import { PriceFeedService } from './priceFeed.js';
import { ContractClient } from './contractClient.js';
import { RuleEngine } from './ruleEngine.js';
import { EventListenerService } from './eventListener.js';

interface MockFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

async function createTestServer(options: {
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}) {
  const matchingEngine = new MatchingEngine('ETH/USDC', 3000);
  const priceFeed = new PriceFeedService(matchingEngine);
  const contractClient = new ContractClient('');
  const ruleEngine = new RuleEngine(contractClient, matchingEngine);
  const eventListener = new EventListenerService(contractClient);

  const sideEffects = {
    upsertStrategy: 0,
    saveUserOrder: 0,
    setUserConfig: 0,
    evaluateAll: 0,
    createOrder: 0,
    submitTrade: 0,
    pushEventForUser: 0
  };

  const origSetUserConfig = ruleEngine.setUserConfig.bind(ruleEngine);
  ruleEngine.setUserConfig = (...args) => {
    sideEffects.setUserConfig++;
    return origSetUserConfig(...args);
  };
  const origEvaluateAll = ruleEngine.evaluateAll.bind(ruleEngine);
  ruleEngine.evaluateAll = async (...args) => {
    sideEffects.evaluateAll++;
    return origEvaluateAll(...args);
  };
  const origCreateOrder = matchingEngine.createOrder.bind(matchingEngine);
  matchingEngine.createOrder = (...args) => {
    sideEffects.createOrder++;
    return origCreateOrder(...args);
  };
  contractClient.submitTrade = async () => {
    sideEffects.submitTrade++;
    throw new Error('Should never submit on-chain trade from draft endpoint');
  };
  eventListener.pushEventForUser = async () => {
    sideEffects.pushEventForUser++;
    throw new Error('Should never push trade event from draft endpoint');
  };

  const amdClient = createAmdTokenLabClient({
    apiKey: options.apiKey ?? 'test-secret-amd-key-should-never-leak',
    baseUrl: 'https://api.tokenlab.amd.com/v1',
    model: 'Gemma-4-31B-IT',
    timeoutMs: options.timeoutMs ?? 2000,
    fetchImpl: options.fetchImpl
  });

  const app = createAgentRunnerApp({
    matchingEngine,
    priceFeed,
    contractClient,
    ruleEngine,
    eventListener,
    aiDraftGenerator: createStrategyDraftGenerator(amdClient),
    auth: {
      isFirebaseConfigured: () => true,
      verifyFirebaseToken: async (tok) => {
        if (tok === 'fb-alice') {
          return { uid: 'uid-alice', email: 'alice@example.com', name: 'Alice' };
        }
        throw new Error('Invalid Firebase token');
      },
      verifyMcpConnectionToken: async () => ({ ok: false, reason: 'invalid' })
    },
    repositories: {
      upsertStrategy: async () => {
        sideEffects.upsertStrategy++;
        throw new Error('Should never save strategy from draft endpoint');
      },
      saveUserOrder: async () => {
        sideEffects.saveUserOrder++;
        throw new Error('Should never save order from draft endpoint');
      }
    }
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    sideEffects,
    close: () =>
      new Promise<void>((resolve, reject) => {
        priceFeed.stop();
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}

function makeChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion',
      model: 'Gemma-4-31B-IT',
      choices: [{ index: 0, message: { role: 'assistant', content } }]
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }
  );
}

test('AMD config allows blank API key at startup and rejects draft requests with AI_NOT_CONFIGURED', async () => {
  const blankConfig = getAmdTokenLabConfig({});
  assert.equal(blankConfig.isConfigured, false);
  assert.equal(blankConfig.baseUrl, 'https://api.tokenlab.amd.com/v1');
  assert.equal(blankConfig.model, 'Gemma-4-31B-IT');
  assert.equal(blankConfig.timeoutMs, 60_000);

  assert.equal(getAmdTokenLabConfig({ AMD_TOKENLAB_TIMEOUT_MS: '45000' }).timeoutMs, 45_000);
  assert.equal(getAmdTokenLabConfig({ AMD_TOKENLAB_TIMEOUT_MS: '0' }).timeoutMs, 60_000);
  assert.equal(getAmdTokenLabConfig({ AMD_TOKENLAB_TIMEOUT_MS: 'invalid' }).timeoutMs, 60_000);

  const prevEnvTimeout = process.env.AMD_TOKENLAB_TIMEOUT_MS;
  try {
    process.env.AMD_TOKENLAB_TIMEOUT_MS = '75000';
    assert.equal(createAmdTokenLabClient({ apiKey: 'k' }).timeoutMs, 75_000);
  } finally {
    if (prevEnvTimeout === undefined) {
      delete process.env.AMD_TOKENLAB_TIMEOUT_MS;
    } else {
      process.env.AMD_TOKENLAB_TIMEOUT_MS = prevEnvTimeout;
    }
  }

  let providerCalls = 0;
  const ctx = await createTestServer({
    apiKey: '',
    fetchImpl: async () => {
      providerCalls++;
      throw new Error('Should not call provider when unconfigured');
    }
  });

  try {
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);

    const draftRes = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH below 3000 USDC' })
    });
    assert.equal(draftRes.status, 503);
    const body = (await draftRes.json()) as { error: string; code: string };
    assert.equal(body.code, 'AI_NOT_CONFIGURED');
    assert.equal(providerCalls, 0);
  } finally {
    await ctx.close();
  }
});

test('POST /api/ai/strategy-draft enforces Firebase auth and rejects MCP tokens and invalid inputs', async () => {
  let providerCalls = 0;
  const ctx = await createTestServer({
    fetchImpl: async () => {
      providerCalls++;
      return makeChatCompletionResponse('{}');
    }
  });

  try {
    const noAuth = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH' })
    });
    assert.equal(noAuth.status, 401);

    const mcpTokenAuth = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer atlas_mcp_1234567890abcdef',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH' })
    });
    assert.equal(mcpTokenAuth.status, 401);

    const emptyPrompt = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: '   ' })
    });
    assert.equal(emptyPrompt.status, 400);
    assert.equal(((await emptyPrompt.json()) as { code: string }).code, 'INVALID_INPUT');

    const tooLongPrompt = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'a'.repeat(2001) })
    });
    assert.equal(tooLongPrompt.status, 400);
    assert.equal(((await tooLongPrompt.json()) as { code: string }).code, 'INVALID_INPUT');

    assert.equal(providerCalls, 0);
  } finally {
    await ctx.close();
  }
});

test('POST /api/ai/strategy-draft returns draft_ready for complete prompt and has zero side effects', async () => {
  const calls: MockFetchCall[] = [];
  const ctx = await createTestServer({
    fetchImpl: async (input, init) => {
      const headersObj: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => {
        headersObj[k.toLowerCase()] = v;
      });
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: headersObj,
        body: JSON.parse(String(init?.body || '{}'))
      });

      return makeChatCompletionResponse(
        '```json\n' +
          JSON.stringify({
            status: 'draft_ready',
            summary:
              'Buy 0.01 ETH when ETH/USDC is at or below 3,000 USDC, capped at 0.05 ETH/trade and 0.2 ETH total.',
            draft: {
              name: 'ETH 3000 Hinglish Buy',
              assetPair: 'ETH/USDC',
              action: 'BUY',
              trigger: {
                asset: 'ETH/USDC',
                type: 'PRICE_BELOW',
                targetPrice: 3000
              },
              tradeAmount: 0.01,
              spendingCap: {
                maxPerTradeSpend: 0.05,
                maxTotalSpend: 0.2
              },
              approvalThreshold: {
                thresholdAmount: 0.02
              },
              active: true
            }
          }) +
          '\n```'
      );
    }
  });

  try {
    const prompt =
      'ETH 3,000 USDC ya usse neeche aaye toh 0.01 ETH buy karna. Max per trade 0.05 ETH, total 0.2 ETH, approval above 0.02 ETH.';
    const res = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt })
    });

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      status: string;
      summary: string;
      draft: Record<string, unknown>;
    };

    assert.equal(json.status, 'draft_ready');
    assert.equal(json.draft.assetPair, 'ETH/USDC');
    assert.equal(json.draft.action, 'BUY');
    assert.equal(json.draft.tradeAmount, 0.01);
    assert.deepEqual(json.draft.trigger, {
      asset: 'ETH/USDC',
      type: 'PRICE_BELOW',
      targetPrice: 3000
    });
    assert.deepEqual(json.draft.spendingCap, {
      maxPerTradeSpend: 0.05,
      maxTotalSpend: 0.2,
      currentTotalSpend: 0
    });
    assert.deepEqual(json.draft.approvalThreshold, { thresholdAmount: 0.02 });
    // Backend always forces preview drafts to active: false even if model said true
    assert.equal(json.draft.active, false);

    // Verify upstream OpenAI-compatible request
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.tokenlab.amd.com/v1/chat/completions');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].headers.authorization, 'Bearer test-secret-amd-key-should-never-leak');
    assert.equal(calls[0].body.model, 'Gemma-4-31B-IT');

    // Verify zero persistence or trading side effects
    assert.deepEqual(ctx.sideEffects, {
      upsertStrategy: 0,
      saveUserOrder: 0,
      setUserConfig: 0,
      evaluateAll: 0,
      createOrder: 0,
      submitTrade: 0,
      pushEventForUser: 0
    });
  } finally {
    await ctx.close();
  }
});

test('POST /api/ai/strategy-draft handles incomplete Hinglish prompt via needs_input without inventing caps', async () => {
  const ctx = await createTestServer({
    fetchImpl: async () =>
      makeChatCompletionResponse(
        JSON.stringify({
          status: 'needs_input',
          question:
            'Please specify max per-trade spend (ETH), max total budget (ETH), and human approval threshold (ETH).',
          missingFields: [
            'spendingCap.maxPerTradeSpend',
            'spendingCap.maxTotalSpend',
            'approvalThreshold.thresholdAmount'
          ],
          summary: 'Buy 0.01 ETH when ETH/USDC is at or below 3,000 USDC.',
          draft: {
            assetPair: 'ETH/USDC',
            action: 'BUY',
            trigger: {
              asset: 'ETH/USDC',
              type: 'PRICE_BELOW',
              targetPrice: 3000
            },
            tradeAmount: 0.01
          }
        })
      )
  });

  try {
    const res = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        prompt: 'ETH 3,000 USDC ya usse neeche aaye toh 0.01 ETH buy karna.'
      })
    });

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      status: string;
      question: string;
      missingFields: string[];
      draft: Record<string, unknown>;
    };

    assert.equal(json.status, 'needs_input');
    assert.deepEqual(json.missingFields, [
      'spendingCap.maxPerTradeSpend',
      'spendingCap.maxTotalSpend',
      'approvalThreshold.thresholdAmount'
    ]);
    assert.equal(json.draft.assetPair, 'ETH/USDC');
    assert.equal(json.draft.action, 'BUY');
    assert.equal(json.draft.tradeAmount, 0.01);
    assert.deepEqual(json.draft.trigger, {
      asset: 'ETH/USDC',
      type: 'PRICE_BELOW',
      targetPrice: 3000
    });
    assert.equal(json.draft.spendingCap, undefined);
    assert.equal(json.draft.approvalThreshold, undefined);
    assert.equal(json.draft.active, false);
  } finally {
    await ctx.close();
  }
});

test('POST /api/ai/strategy-draft strips unsupported assetPair in needs_input when assetPair is flagged missing', async () => {
  const ctx = await createTestServer({
    fetchImpl: async () =>
      makeChatCompletionResponse(
        JSON.stringify({
          status: 'needs_input',
          question: 'Only ETH/USDC is supported right now. Would you like to create this strategy for ETH/USDC instead?',
          missingFields: ['assetPair', 'spendingCap.maxPerTradeSpend'],
          draft: {
            assetPair: 'BTC/USDC',
            action: 'BUY',
            tradeAmount: 0.1
          }
        })
      )
  });

  try {
    const res = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 BTC' })
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      status: string;
      missingFields: string[];
      draft: Record<string, unknown>;
    };
    assert.equal(json.status, 'needs_input');
    assert.equal(json.draft.assetPair, undefined);
    assert.equal(json.draft.action, 'BUY');
    assert.equal(json.draft.tradeAmount, 0.1);
  } finally {
    await ctx.close();
  }
});

test('POST /api/ai/strategy-draft rejects invalid model output and converts inconsistent caps to needs_input', async () => {
  let mockOutput = 'not json at all';
  const ctx = await createTestServer({
    fetchImpl: async () => makeChatCompletionResponse(mockOutput)
  });

  try {
    const invalidJsonRes = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy ETH' })
    });
    assert.equal(invalidJsonRes.status, 502);
    assert.equal(
      ((await invalidJsonRes.json()) as { code: string }).code,
      'INVALID_PROVIDER_OUTPUT'
    );

    mockOutput = JSON.stringify({
      status: 'draft_ready',
      summary: 'Invalid pair test',
      draft: {
        assetPair: 'BTC/USDC',
        action: 'BUY',
        trigger: { asset: 'BTC/USDC', type: 'PRICE_BELOW', targetPrice: 60000 },
        tradeAmount: 0.1,
        spendingCap: { maxPerTradeSpend: 1, maxTotalSpend: 5 },
        approvalThreshold: { thresholdAmount: 0.5 }
      }
    });
    const unsupportedPairRes = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy BTC' })
    });
    assert.equal(unsupportedPairRes.status, 502);
    assert.equal(
      ((await unsupportedPairRes.json()) as { code: string }).code,
      'INVALID_PROVIDER_OUTPUT'
    );

    // Conflicting caps (tradeAmount 2 > maxPerTradeSpend 1) -> needs_input
    mockOutput = JSON.stringify({
      status: 'draft_ready',
      summary: 'Conflicting caps',
      draft: {
        assetPair: 'ETH/USDC',
        action: 'BUY',
        trigger: { asset: 'ETH/USDC', type: 'PRICE_BELOW', targetPrice: 3000 },
        tradeAmount: 2,
        spendingCap: { maxPerTradeSpend: 1, maxTotalSpend: 5 },
        approvalThreshold: { thresholdAmount: 0.5 }
      }
    });
    const conflictRes = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 2 ETH max 1 per trade' })
    });
    assert.equal(conflictRes.status, 200);
    const conflictJson = (await conflictRes.json()) as {
      status: string;
      missingFields: string[];
    };
    assert.equal(conflictJson.status, 'needs_input');
    assert.ok(conflictJson.missingFields.includes('spendingCap.maxPerTradeSpend'));
  } finally {
    await ctx.close();
  }
});

test('POST /api/ai/strategy-draft maps Token Lab rate limits, timeouts, and upstream errors cleanly without leaking API key', async () => {
  let mode: '429_retry_after' | '429_reset_header' | '503' | 'timeout' = '429_retry_after';
  let upstreamCalls = 0;

  const ctx = await createTestServer({
    timeoutMs: 80,
    fetchImpl: async (_input, init) => {
      upstreamCalls++;
      if (mode === '429_retry_after') {
        return new Response(JSON.stringify({ error: 'rate limit' }), {
          status: 429,
          headers: { 'Retry-After': '17' }
        });
      }
      if (mode === '429_reset_header') {
        return new Response(JSON.stringify({ error: 'rate limit' }), {
          status: 429,
          headers: { 'x-ratelimit-reset-requests': '4s' }
        });
      }
      if (mode === '503') {
        return new Response('upstream failure', { status: 503 });
      }
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? Object.assign(new Error('Timeout'), { name: 'TimeoutError' }));
        });
      });
    }
  });

  try {
    // 1. 429 with Retry-After
    const res429 = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH below 3000' })
    });
    assert.equal(res429.status, 429);
    assert.equal(res429.headers.get('retry-after'), '17');
    const json429 = (await res429.json()) as {
      code: string;
      retryAfterSeconds?: number;
      error: string;
    };
    assert.equal(json429.code, 'RATE_LIMITED');
    assert.equal(json429.retryAfterSeconds, 17);
    assert.ok(!json429.error.includes('test-secret-amd-key'));

    // 2. 429 with x-ratelimit-reset-requests
    mode = '429_reset_header';
    const resReset = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH below 3000' })
    });
    assert.equal(resReset.status, 429);
    assert.equal(((await resReset.json()) as { retryAfterSeconds?: number }).retryAfterSeconds, 4);

    // 3. Upstream 503
    mode = '503';
    const res503 = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH below 3000' })
    });
    assert.equal(res503.status, 503);
    assert.equal(((await res503.json()) as { code: string }).code, 'PROVIDER_UNAVAILABLE');

    // 4. Timeout
    mode = 'timeout';
    const resTimeout = await fetch(`${ctx.baseUrl}/api/ai/strategy-draft`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fb-alice',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Buy 0.1 ETH below 3000' })
    });
    assert.equal(resTimeout.status, 503);
    assert.equal(((await resTimeout.json()) as { code: string }).code, 'PROVIDER_UNAVAILABLE');

    // Confirm no automatic retries burned RPM quota
    assert.equal(upstreamCalls, 4);
  } finally {
    await ctx.close();
  }
});
