import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createAtlasClientFromEnv, type AtlasApiClient } from './atlasClient.js';

export interface CreateAtlasMcpServerOptions {
  clientFactory?: () => AtlasApiClient;
}

const EmptyStrictInputSchema = z.object({}).strict();

function formatErrorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [
      {
        type: 'text' as const,
        text: `Failed to query Atlas backend: ${message}`
      }
    ],
    isError: true
  };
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
        'List the authenticated Atlas user’s saved trading strategies (read-only). User identity is resolved from the configured ATLAS_MCP_TOKEN.',
      inputSchema: EmptyStrictInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async () => {
      try {
        const client = getClient();
        const strategies = await client.listMyStrategies();
        const payload = {
          count: strategies.length,
          strategies
        };
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(payload, null, 2)
            }
          ],
          structuredContent: payload
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    }
  );

  server.registerTool(
    'list_my_open_orders',
    {
      title: 'List My Atlas Open Orders',
      description:
        'List the authenticated Atlas user’s open or partially filled orders (read-only). User identity is resolved from the configured ATLAS_MCP_TOKEN.',
      inputSchema: EmptyStrictInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async () => {
      try {
        const client = getClient();
        const orders = await client.listMyOpenOrders();
        const payload = {
          count: orders.length,
          orders
        };
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(payload, null, 2)
            }
          ],
          structuredContent: payload
        };
      } catch (err) {
        return formatErrorResult(err);
      }
    }
  );

  return server;
}
