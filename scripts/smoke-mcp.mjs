#!/usr/bin/env node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const temporaryHome = mkdtempSync(join(tmpdir(), 'pariflow-mcp-smoke-'));
const serverPath = fileURLToPath(new URL('../src/pariflow-agent.mjs', import.meta.url));

const client = new Client({ name: 'pariflow-mcp-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath, 'mcp'],
  env: {
    ...process.env,
    HOME: temporaryHome,
    PARIFLOW_API_KEY: 'smoke-test-read-only-key',
  },
  stderr: 'pipe',
});

try {
  await client.connect(transport);
  const result = await client.listTools();
  const toolNames = new Set(result.tools.map((tool) => tool.name));
  const expected = [
    'get_started',
    'get_account_summary',
    'get_top_trades',
    'search_markets',
    'resolve_market',
    'prepare_trade_target',
    'preview_trade',
    'place_trade',
    'list_orders',
    'list_perps',
    'get_perp_market',
    'preview_perp_order',
    'place_perp_order',
    'list_perp_positions',
    'create_strategy',
    'start_strategy',
    'pause_strategy',
    'get_strategy_status',
    'list_strategies',
  ];
  for (const name of expected) {
    if (!toolNames.has(name)) {
      throw new Error(`Missing expected MCP tool: ${name}`);
    }
  }
  const placeTrade = result.tools.find((t) => t.name === 'place_trade');
  if (placeTrade?.annotations?.destructiveHint !== true || placeTrade?.annotations?.idempotentHint !== true) {
    throw new Error('place_trade safety annotations missing');
  }
  process.stdout.write(`MCP stdio smoke test passed (${result.tools.length} tools verified from local src/pariflow-agent.mjs).\n`);
} finally {
  await client.close().catch(() => undefined);
  rmSync(temporaryHome, { recursive: true, force: true });
}
