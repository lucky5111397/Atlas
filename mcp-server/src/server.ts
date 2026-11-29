import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  AtlasApiError,
  createAtlasClientFromEnv,
  type AtlasApiClient
} from './atlasClient.js';

export interface CreateAtlasMcpServerOptions {
  clientFactory?: () => AtlasApiClient;
}

const EmptyStrictInputSchema = z.object({}).strict();

const GetMarketQuoteSchema = z
  .object({
    symbol: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .describe('Trading pair symbol such as ETH/USDC, BTC/USDC, or SOL/USDC.')
  })
  .strict();

const PreviewPaperOrderSchema = z
  .object({
    symbol: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .describe('Trading pair symbol for PAPER market execution (e.g. ETH/USDC, SOL/USDC).'),
    side: z.enum(['BUY', 'SELL']).describe('Order side: BUY or SELL.'),
    orderType: z
      .enum(['MARKET', 'LIMIT'])
      .optional()
      .describe('Order type. PAPER mode only supports MARKET orders; LIMIT is rejected.'),
    quantity: z
      .number()
      .positive()
      .finite()
      .optional()
      .describe('Positive base-asset quantity to trade (omit only when closePosition is true).'),
    closePosition: z
      .boolean()
      .optional()
      .describe('Set true to preview closing the full open PAPER position for symbol.')
  })
  .strict();

const ExecutePreviewOrderSchema = z
  .object({
    previewId: z
      .string()
      .trim()
      .min(1)
      .describe('Short-lived previewId returned by the matching preview tool.'),
    idempotencyKey: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .describe('Caller-supplied idempotency key so retries never duplicate or double-charge.')
  })
  .strict();

const StrategySelectorSchema = z
  .object({
    id: z.string().trim().min(1).optional().describe('Strategy ID.'),
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Exact strategy name (must match uniquely among your strategies).')
  })
  .strict();

const DraftStrategySchema = z
  .object({
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .describe('Natural-language trading strategy prompt (ETH/USDC automated rules only).')
  })
  .strict();

const SaveStrategySchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Optional strategy ID to update an existing PAPER strategy.'),
    name: z.string().trim().min(1).max(80).optional().describe('Descriptive strategy name.'),
    assetPair: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .optional()
      .describe("Asset pair for automated strategies (currently 'ETH/USDC')."),
    action: z.enum(['BUY', 'SELL']).optional().describe('Trade action when triggered.'),
    tradeAmount: z
      .number()
      .positive()
      .finite()
      .optional()
      .describe('Order size in base asset (ETH).'),
    trigger: z
      .object({
        asset: z.string().trim().min(1).max(32).optional(),
        type: z.enum(['PRICE_BELOW', 'PRICE_ABOVE']),
        targetPrice: z.number().positive().finite()
      })
      .strict()
      .optional()
      .describe('Trigger condition and target price in USDC.'),
    spendingCap: z
      .object({
        maxTotalSpend: z.number().positive().finite(),
        maxPerTradeSpend: z.number().positive().finite(),
        currentTotalSpend: z.number().nonnegative().finite().optional()
      })
      .strict()
      .optional()
      .describe('Per-trade and cumulative spending caps in base asset.'),
    approvalThreshold: z
      .object({
        thresholdAmount: z.number().nonnegative().finite()
      })
      .strict()
      .optional()
      .describe('Amount above which manual approval is required.'),
    active: z
      .boolean()
      .optional()
      .describe('Whether the PAPER strategy starts active. Defaults to false unless explicitly set true.')
  })
  .strict();

const GetLocalBookDepthSchema = z
  .object({
    symbol: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .optional()
      .describe("Optional pair filter. LOCAL_BOOK only supports 'ETH/USDC'.")
  })
  .strict();

const PreviewLocalBookOrderSchema = z
  .object({
    symbol: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .optional()
      .describe("Pair symbol. LOCAL_BOOK only supports 'ETH/USDC'."),
    side: z.enum(['BUY', 'SELL']).describe('Order side: BUY or SELL.'),
    type: z
      .enum(['LIMIT', 'MARKET'])
      .optional()
      .describe('Order type: LIMIT (default) or MARKET.'),
    price: z
      .number()
      .positive()
      .finite()
      .optional()
      .describe('Limit price in USDC (required for LIMIT orders).'),
    quantity: z.number().positive().finite().describe('Order quantity in ETH.')
  })
  .strict();

const CancelLocalBookOrderSchema = z
  .object({
    orderId: z
      .string()
      .trim()
      .min(1)
      .describe('ID of your open or partially filled LOCAL_BOOK limit order to cancel.')
  })
  .strict();

const ListTradeEventsSchema = z
  .object({
    status: z.string().trim().min(1).optional(),
    outcome: z.string().trim().min(1).optional(),
    mode: z.string().trim().min(1).optional(),
    symbol: z.string().trim().min(1).optional(),
    since: z
      .union([z.number().finite(), z.string().trim().min(1)])
      .optional()
      .describe('Start timestamp filter (epoch ms or ISO-8601 string).'),
    until: z
      .union([z.number().finite(), z.string().trim().min(1)])
      .optional()
      .describe('End timestamp filter (epoch ms or ISO-8601 string).'),
    tradeId: z.string().trim().min(1).optional(),
    orderId: z.string().trim().min(1).optional(),
    correlationId: z.string().trim().min(1).optional(),
    cursor: z.string().trim().min(1).optional(),
    limit: z.number().int().min(1).max(200).optional()
  })
  .strict();

const GetTradeAuditTrailSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .describe('Trade ID, order ID, preview ID, or correlation ID to trace.')
  })
  .strict();

function formatJsonResult(payload: Record<string, unknown>, isError = false) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2)
      }
    ],
    structuredContent: payload,
    ...(isError ? { isError: true } : {})
  };
}

function formatErrorResult(err: unknown) {
  const codeSuffix =
    err instanceof AtlasApiError && err.code ? ` [${err.code}]` : '';
  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [
      {
        type: 'text' as const,
        text: `Failed to query Atlas backend${codeSuffix}: ${message}`
      }
    ],
    isError: true
  };
}

function formatPreviewInvalidatedResult(
  err: AtlasApiError,
  executeToolName: 'place_paper_order' | 'place_local_book_order'
) {
  return formatJsonResult(
    {
      error: err.message,
      code: err.code || 'PREVIEW_INVALIDATED',
      executed: false,
      requiresConfirmation: true,
      freshPreview: err.body.freshPreview ?? null,
      instruction: `The prior preview is invalid or market conditions drifted. Present freshPreview (previewId, price, priceSource/mode, and projected impact) to the user and ask for explicit confirmation before calling ${executeToolName} with freshPreview.previewId and a new idempotencyKey.`
    },
    true
  );
}

async function runTool(
  getClient: () => AtlasApiClient,
  fn: (client: AtlasApiClient) => Promise<Record<string, unknown>>,
  executeToolOnPreviewInvalidated?: 'place_paper_order' | 'place_local_book_order'
) {
  try {
    const client = getClient();
    const payload = await fn(client);
    return formatJsonResult(payload);
  } catch (err) {
    if (
      executeToolOnPreviewInvalidated &&
      err instanceof AtlasApiError &&
      err.status === 409 &&
      (err.code === 'PREVIEW_INVALIDATED' || err.body.freshPreview !== undefined)
    ) {
      return formatPreviewInvalidatedResult(err, executeToolOnPreviewInvalidated);
    }
    return formatErrorResult(err);
  }
}

async function resolveStrategyTarget(
  client: AtlasApiClient,
  args: { id?: string; name?: string }
): Promise<string> {
  const id = args.id?.trim();
  if (id) {
    return id;
  }

  const name = args.name?.trim();
  if (!name) {
    throw new Error('Provide either strategy "id" or "name".');
  }

  try {
    const strategies = await client.listMyStrategies();
    const exactMatches = strategies.filter((s) => s.name === name);
    const matches =
      exactMatches.length > 0
        ? exactMatches
        : strategies.filter((s) => s.name.trim().toLowerCase() === name.toLowerCase());

    if (matches.length === 1) {
      return matches[0].id;
    }
    if (matches.length > 1) {
      throw new Error(
        `Ambiguous strategy name "${name}" matched ${matches.length} strategies (${matches
          .map((m) => m.id)
          .join(', ')}). Specify the exact strategy id instead.`
      );
    }
    throw new Error(`Strategy "${name}" was not found for this account.`);
  } catch (err) {
    // Allow write:strategies tokens without read:strategies to delegate unique-name lookup to the backend.
    if (err instanceof AtlasApiError && err.status === 403) {
      return name;
    }
    throw err;
  }
}

export function createAtlasMcpServer(options: CreateAtlasMcpServerOptions = {}): McpServer {
  const getClient = options.clientFactory ?? (() => createAtlasClientFromEnv(process.env));

  const server = new McpServer({
    name: 'atlas-mcp-server',
    version: '1.0.0'
  });

  server.registerTool(
    'list_my_strategies',
    {
      title: 'List My Atlas Strategies',
      description:
        'List the authenticated Atlas user’s saved PAPER/automated trading strategies (read-only; never executes live exchange trades). User identity is resolved from the configured ATLAS_MCP_TOKEN.',
      inputSchema: EmptyStrictInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    () =>
      runTool(getClient, async (client) => {
        const strategies = await client.listMyStrategies();
        return { count: strategies.length, strategies };
      })
  );

  server.registerTool(
    'list_my_open_orders',
    {
      title: 'List My Atlas Open Orders',
      description:
        'List the authenticated Atlas user’s open or partially filled LOCAL_BOOK limit orders in the simulated local matching engine (read-only; not live exchange orders). User identity is resolved from the configured ATLAS_MCP_TOKEN.',
      inputSchema: EmptyStrictInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    () =>
      runTool(getClient, async (client) => {
        const orders = await client.listMyOpenOrders();
        return { count: orders.length, orders };
      })
  );

  server.registerTool(
    'get_my_paper_portfolio',
    {
      title: 'Get My PAPER Portfolio',
      description:
        'Fetch the authenticated user’s PAPER trading portfolio (simulated USD cash balance, open positions, realized/unrealized P&L, and live server-side mark-to-market summary). Read-only; never touches live exchange funds.',
      inputSchema: EmptyStrictInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    () => runTool(getClient, (client) => client.getMyPaperPortfolio())
  );

  server.registerTool(
    'get_market_quote',
    {
      title: 'Get Server-Side Market Quote',
      description:
        'Read the current server-side market reference quote (price, priceSource, timestamp) for a symbol such as ETH/USDC. Read-only lookup; never places orders.',
      inputSchema: GetMarketQuoteSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.getMarketQuote(args.symbol))
  );

  server.registerTool(
    'preview_paper_order',
    {
      title: 'Preview PAPER Market Order',
      description:
        'Dry-run a PAPER market order using a live server-side quote without modifying the portfolio (simulated PAPER mode only; never executes on a live exchange; LIMIT orders are unsupported in PAPER mode). Present the returned previewId, price, priceSource, and projected cash/position impact to the user and ask for explicit confirmation before calling place_paper_order.',
      inputSchema: PreviewPaperOrderSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, async (client) => {
        if (args.closePosition !== true && args.quantity === undefined) {
          throw new Error('Provide a positive "quantity" or set "closePosition": true.');
        }
        return client.previewPaperOrder(args);
      })
  );

  server.registerTool(
    'place_paper_order',
    {
      title: 'Place Confirmed PAPER Order',
      description:
        'Execute a previously previewed PAPER market order using previewId and idempotencyKey (simulated USD paper portfolio only; never executes on a live exchange). Call ONLY after presenting the preview to the user and obtaining explicit confirmation. If 409 PREVIEW_INVALIDATED is returned, present freshPreview to the user for confirmation before retrying.',
      inputSchema: ExecutePreviewOrderSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.executePaperOrder(args), 'place_paper_order')
  );

  server.registerTool(
    'get_my_strategy',
    {
      title: 'Get My Strategy',
      description:
        'Read one of the authenticated user’s saved strategies by id or unique name (read-only).',
      inputSchema: StrategySelectorSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, async (client) => {
        const targetId = await resolveStrategyTarget(client, args);
        return client.getMyStrategy(targetId);
      })
  );

  server.registerTool(
    'draft_strategy',
    {
      title: 'Draft Automated Strategy',
      description:
        'Generate a non-binding AI strategy draft preview from a natural-language prompt (ETH/USDC only; read-only). Never persists, activates, or places live trades; review any missingFields or draft with the user before saving.',
      inputSchema: DraftStrategySchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.draftStrategy(args.prompt))
  );

  server.registerTool(
    'save_my_strategy',
    {
      title: 'Save My PAPER Strategy',
      description:
        'Create or update an automated PAPER strategy for the authenticated user (active defaults to false unless explicitly set true). Always runs in PAPER mode and never invokes live exchange or on-chain vault signers.',
      inputSchema: SaveStrategySchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, async (client) => {
        if (!args.id) {
          const missing: string[] = [];
          if (!args.name) missing.push('name');
          if (!args.action) missing.push('action');
          if (args.tradeAmount === undefined) missing.push('tradeAmount');
          if (!args.trigger) missing.push('trigger');
          if (!args.spendingCap) missing.push('spendingCap');
          if (!args.approvalThreshold) missing.push('approvalThreshold');
          if (missing.length > 0) {
            throw new Error(
              `Creating a new strategy requires: ${missing.join(', ')}. Use draft_strategy first or pass all required fields.`
            );
          }
        }
        return client.saveMyStrategy(args);
      })
  );

  server.registerTool(
    'pause_my_strategy',
    {
      title: 'Pause My Strategy',
      description:
        'Pause one of the authenticated user’s strategies by id or unique name without affecting other strategies or users.',
      inputSchema: StrategySelectorSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, async (client) => {
        const targetId = await resolveStrategyTarget(client, args);
        return client.pauseMyStrategy(targetId);
      })
  );

  server.registerTool(
    'resume_my_strategy',
    {
      title: 'Resume My Strategy',
      description:
        'Resume (activate) one of the authenticated user’s PAPER strategies by id or unique name without affecting other strategies or users.',
      inputSchema: StrategySelectorSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, async (client) => {
        const targetId = await resolveStrategyTarget(client, args);
        return client.resumeMyStrategy(targetId);
      })
  );

  server.registerTool(
    'delete_my_strategy',
    {
      title: 'Delete My Strategy',
      description:
        'Delete one of the authenticated user’s strategies by id or unique name without affecting other strategies or users.',
      inputSchema: StrategySelectorSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, async (client) => {
        const targetId = await resolveStrategyTarget(client, args);
        return client.deleteMyStrategy(targetId);
      })
  );

  server.registerTool(
    'get_local_book_depth',
    {
      title: 'Get LOCAL_BOOK Depth',
      description:
        'Read the simulated LOCAL_BOOK ETH/USDC matching-engine order book depth (bids, asks, lastPrice; read-only; not a live exchange order book).',
      inputSchema: GetLocalBookDepthSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.getLocalBookDepth(args.symbol))
  );

  server.registerTool(
    'preview_local_book_order',
    {
      title: 'Preview LOCAL_BOOK Order',
      description:
        'Dry-run a simulated LOCAL_BOOK order (ETH/USDC only; LIMIT or MARKET) against the local matching engine without resting or filling it (never touches live exchange funds). Present previewId, expected fills/resting behavior, and impact to the user and ask for explicit confirmation before calling place_local_book_order.',
      inputSchema: PreviewLocalBookOrderSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.previewLocalBookOrder(args))
  );

  server.registerTool(
    'place_local_book_order',
    {
      title: 'Place Confirmed LOCAL_BOOK Order',
      description:
        'Execute a previously previewed simulated LOCAL_BOOK order using previewId and idempotencyKey (ETH/USDC local matching engine only; never executes on a live exchange). Call ONLY after presenting the preview and obtaining explicit user confirmation.',
      inputSchema: ExecutePreviewOrderSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) =>
      runTool(getClient, (client) => client.executeLocalBookOrder(args), 'place_local_book_order')
  );

  server.registerTool(
    'cancel_local_book_order',
    {
      title: 'Cancel LOCAL_BOOK Order',
      description:
        'Cancel your own open or partially filled simulated LOCAL_BOOK limit order by orderId (never affects live exchanges or other users’ orders).',
      inputSchema: CancelLocalBookOrderSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.cancelLocalBookOrder(args.orderId))
  );

  server.registerTool(
    'list_my_trade_events',
    {
      title: 'List My Trade Audit Events',
      description:
        'Query the authenticated user’s append-only trade and execution audit events with optional filters and cursor pagination, including explicit legacy gap indicators (read-only).',
      inputSchema: ListTradeEventsSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.listMyTradeEvents(args))
  );

  server.registerTool(
    'get_trade_audit_trail',
    {
      title: 'Get Correlated Trade Audit Trail',
      description:
        'Fetch the full correlated audit trail for a tradeId, orderId, previewId, or correlationId (initiator, requested order, price & source, cash & position before/after, verification metadata, and legacy gaps; read-only).',
      inputSchema: GetTradeAuditTrailSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (args) => runTool(getClient, (client) => client.getTradeAuditTrail(args.id))
  );

  return server;
}
