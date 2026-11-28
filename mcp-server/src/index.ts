#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAtlasMcpServer } from './server.js';

async function main(): Promise<void> {
  const server = createAtlasMcpServer();
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
    } catch {
      // Ignore shutdown errors
    }
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());

  await server.connect(transport);
  console.error('[atlas-mcp] stdio server listening');
}

main().catch((err) => {
  console.error('[atlas-mcp] fatal startup error:', err);
  process.exit(1);
});
