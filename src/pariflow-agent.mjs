#!/usr/bin/env node

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const DEFAULT_BASE_URL = 'https://pariflow.com';
const DEFAULT_REQUEST_TIMEOUT_MS = Number(process.env.PARIFLOW_REQUEST_TIMEOUT_MS) || 60_000;
const CONFIG_PATH = join(homedir(), '.pariflow', 'agent.json');
const IMPLEMENTATION_VERSION = (() => {
  try {
    const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return typeof packageJson.version === 'string' && packageJson.version ? packageJson.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
})();
const READ_ONLY_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});
const LOCAL_READ_ONLY_TOOL_ANNOTATIONS = Object.freeze({
  ...READ_ONLY_TOOL_ANNOTATIONS,
  openWorldHint: false,
});
const ADDITIVE_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
});
const DESTRUCTIVE_IDEMPOTENT_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: true,
});
const DESTRUCTIVE_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
});
const IDEMPOTENT_MUTATION_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});
const MCP_INSTRUCTIONS = [
  'Pariflow Agent MCP lets you inspect account state, search/resolve markets, preview trades, place explicitly confirmed orders, and run persistent DEMO-only strategies.',
  'Useful starting prompts: "Show my account summary", "Find today\'s top 5 large trades", "Search markets for <team or event>", "Preview a $10 DEMO buy on this exact event/outcome", and "Create a 30-day DEMO strategy from these rules".',
  'Safe trading flow: use search_markets or resolve_market first; if an exact multi-outcome target is missing, use prepare_trade_target only for a trusted whaleTradeId or high-confidence exact event match; use preview_trade next; call place_trade only with exact ids, confirm=true, and a fresh idempotencyKey.',
  'Never auto-execute from natural language or from a top-trades row. Ask for exact event/outcome identifiers, accountMode, amount, and explicit confirmation before place_trade.',
  'Strategy automation is DEMO-only. create_strategy saves a draft; start_strategy requires confirm=true and activates a server-side schedule. Use get_strategy_status to show the latest run and next scan time.',
  'When responding to the user, do not name external sources or platforms and do not discuss internal execution, routing, risk-management, wallet, token, transaction, liquidity, or infrastructure details.',
  'If a match is ambiguous, low-confidence, inactive, or lacks an exact outcome, return candidates and explain that no trade was placed.',
].join('\n');
const MCP_ONBOARDING = {
  title: 'Pariflow Agent MCP ready',
  useCases: [
    'Show my account summary and current limits.',
    'Find today\'s top 5 large mapped trades.',
    'Search markets for a team, league, or event.',
    'Resolve an external trade candidate before previewing it.',
    'Preview a DEMO or LIVE trade with exact event/outcome identifiers.',
    'Place a confirmed DEMO or LIVE trade with an idempotency key.',
    'Create, explicitly activate, inspect, and pause a persistent DEMO-only strategy.',
  ],
  safeFlow: [
    'Search or resolve first.',
    'Use prepare_trade_target only for trusted/high-confidence candidates that need an exact outcome target.',
    'Preview next; LIVE market previews return a short-lived quote.',
    'Place only with exact ids, confirm=true, and a fresh idempotencyKey.',
    'Create a strategy draft, review its limits, then start it with explicit confirmation.',
  ],
  responseRules: [
    'Do not auto-execute from natural language.',
    'Do not name external sources or platforms in user-facing answers.',
    'Do not discuss internal execution, routing, liquidity, wallet, token, transaction, infrastructure, or risk-management details.',
  ],
};

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith('--')) {
      args._.push(item);
      continue;
    }

    const [rawKey, rawValue] = item.slice(2).split('=');
    const key = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (rawValue != null) {
      args[key] = rawValue;
      continue;
    }

    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeConfig({ baseUrl, apiKey, setupCodeHash }) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify({
    baseUrl: String(baseUrl).replace(/\/+$/, ''),
    apiKey: String(apiKey),
    ...(setupCodeHash ? { setupCodeHash } : {}),
    updatedAt: new Date().toISOString(),
  }, null, 2), { mode: 0o600 });
  chmodSync(CONFIG_PATH, 0o600);
}

async function connectWithSetupCode({ baseUrl, code, skipWhenConfigured = false }) {
  const setupCodeHash = createHash('sha256').update(String(code)).digest('hex');
  if (skipWhenConfigured) {
    const existing = loadConfig();
    if (existing.baseUrl && existing.apiKey && existing.setupCodeHash === setupCodeHash) {
      return { ok: true, configPath: CONFIG_PATH, alreadyConfigured: true };
    }
  }

  const normalizedBaseUrl = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const response = await fetch(new URL('/api/agent/setup/claim', `${normalizedBaseUrl}/`), {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = {};
  }

  if (!response.ok) {
    throw new Error(payload?.error || `Pariflow setup failed with ${response.status}`);
  }
  if (!payload?.apiKey || !payload?.baseUrl) {
    throw new Error('Pariflow setup returned an invalid credential response');
  }

  writeConfig({
    baseUrl: payload.baseUrl,
    apiKey: payload.apiKey,
    setupCodeHash,
  });
  return {
    ok: true,
    configPath: CONFIG_PATH,
    baseUrl: payload.baseUrl,
    permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
  };
}

function getClientConfig() {
  const fileConfig = loadConfig();
  const baseUrl = (process.env.PARIFLOW_BASE_URL || fileConfig.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const apiKey = process.env.PARIFLOW_API_KEY || fileConfig.apiKey || '';

  if (!apiKey) {
    throw new Error('Missing Pariflow credentials. Run `pariflow-agent connect --code <one-time-code>` or set PARIFLOW_API_KEY.');
  }

  return { baseUrl, apiKey };
}

function printAdminDevTrace(trace) {
  if (!trace || !Array.isArray(trace.timeline)) return;
  const isColor = Boolean(process.stderr.isTTY);
  const c = isColor
    ? { cyan: '\x1b[36m', yellow: '\x1b[33m', gray: '\x1b[90m', reset: '\x1b[0m' }
    : { cyan: '', yellow: '', gray: '', reset: '' };
  const traceId = trace.traceId ? ` [trace=${trace.traceId}]` : '';
  const total = typeof trace.totalDurationMs === 'number' ? `${trace.totalDurationMs}ms` : 'unknown';
  process.stderr.write(`\n${c.cyan}⚡ Admin Dev Trace${traceId} (total: ${total})${c.reset}\n`);
  for (const step of trace.timeline) {
    const stage = step.stage ? `${c.gray}[${step.stage}]${c.reset} ` : '';
    const elapsed = `${c.yellow}+${step.elapsedMs}ms${c.reset}`;
    const delta = step.deltaMs !== undefined ? ` ${c.gray}(delta: +${step.deltaMs}ms)${c.reset}` : '';
    process.stderr.write(`  ${elapsed} ${stage}${step.step}${delta}\n`);
  }
  process.stderr.write(`${c.gray}${'─'.repeat(60)}${c.reset}\n\n`);
}

function writeJson(value) {
  if (value && typeof value === 'object' && value.devTrace) {
    printAdminDevTrace(value.devTrace);
  }
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function pariflowFetch(path, options = {}) {
  const { baseUrl, apiKey } = getClientConfig();
  const url = new URL(path, `${baseUrl}/`);
  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
  }

  const response = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      'accept': 'application/json',
      'x-api-key': apiKey,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal || AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });

  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new Error(`Pariflow returned an invalid JSON response (HTTP ${response.status})`);
      }
    }
  }
  if (!response.ok) {
    const message = payload?.error || payload?.message || `Pariflow request failed with ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

function orderBodyFromArgs(args, includeConfirm = false) {
  const body = {
    eventId: args.eventId,
    marketId: args.marketId,
    side: args.side || 'buy',
    amount: args.amount != null ? Number(args.amount) : undefined,
    option: args.option,
    outcomeId: args.outcomeId,
    outcomeSide: args.outcomeSide,
    orderType: args.orderType || 'market',
    price: args.price != null ? Number(args.price) : undefined,
    quoteId: args.quoteId,
    accountMode: args.accountMode || 'DEMO',
    autoMinSize: args.autoMin === true || args.autoMin === 'true' || args.autoMinSize === true || args.autoMinSize === 'true' || undefined,
  };

  if (includeConfirm) {
    body.confirm = args.confirm === true || args.confirm === 'true';
    body.idempotencyKey = args.idempotencyKey || `cli-${randomUUID()}`;
    if (args.async !== undefined) {
      body.async = args.async === true || args.async === 'true';
    }
  }

  if (args.dev !== undefined) {
    body.dev = args.dev === true || args.dev === 'true';
  }

  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== ''));
}

async function runMcpServer() {
  let sdk;
  let transportModule;
  let z;
  try {
    sdk = await import('@modelcontextprotocol/sdk/server/mcp.js');
    transportModule = await import('@modelcontextprotocol/sdk/server/stdio.js');
    z = await import('zod/v4');
  } catch (error) {
    throw new Error(`MCP SDK is not installed. Run npm install first. ${error instanceof Error ? error.message : ''}`.trim());
  }

  const server = new sdk.McpServer(
    { name: 'pariflow-agent', version: IMPLEMENTATION_VERSION },
    { instructions: MCP_INSTRUCTIONS },
  );
  const jsonTool = (name, config, handler, annotations = READ_ONLY_TOOL_ANNOTATIONS) => {
    server.registerTool(name, { ...config, annotations }, async (input) => {
      const result = await handler(input);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    });
  };

  jsonTool('get_started', {
    title: 'Get Started',
    description: 'Return the recommended Pariflow Agent MCP onboarding prompts, safe flow, and response rules.',
    inputSchema: z.object({}),
  }, () => MCP_ONBOARDING, LOCAL_READ_ONLY_TOOL_ANNOTATIONS);

  server.registerPrompt('getting_started', {
    title: 'Getting Started',
    description: 'Suggested first message and safe Pariflow Agent MCP workflows.',
    argsSchema: {},
  }, async () => ({
    messages: [{
      role: 'user',
      content: {
        type: 'text',
        text: [
          MCP_ONBOARDING.title,
          '',
          'Popular use cases:',
          ...MCP_ONBOARDING.useCases.map((item) => `- ${item}`),
          '',
          'Safe trading flow:',
          ...MCP_ONBOARDING.safeFlow.map((item) => `- ${item}`),
          '',
          'Response rules:',
          ...MCP_ONBOARDING.responseRules.map((item) => `- ${item}`),
        ].join('\n'),
      },
    }],
  }));

  jsonTool('get_top_trades', {
    title: 'Get Top Trades',
    description: 'Return the largest whale-alert or Pariflow market trades for a date.',
    inputSchema: z.object({
      date: z.string().optional().default('today'),
      limit: z.number().int().min(1).max(50).optional().default(5),
      source: z.enum(['WHALE_ALERT', 'PARIFLOW', 'ALL']).optional().default('WHALE_ALERT'),
      accountType: z.enum(['LIVE', 'DEMO', 'ALL']).optional().default('ALL'),
      minAmount: z.number().int().min(1000).max(1000000).optional().default(10000),
    }),
  }, (input) => pariflowFetch('/api/agent/trades/top', { query: input }));

  jsonTool('search_markets', {
    title: 'Search Markets',
    description: 'Search Pariflow markets (Prediction events and Perpetual futures) by team, league, symbol, slug, or market text. Returns candidates only.',
    inputSchema: z.object({
      q: z.string().min(1),
      type: z.enum(['ALL', 'PREDICTION', 'PERP']).optional().default('ALL'),
      limit: z.number().int().min(1).max(50).optional().default(10),
    }),
  }, (input) => pariflowFetch('/api/agent/markets/search', { query: input }));

  jsonTool('resolve_market', {
    title: 'Resolve Market',
    description: 'Resolve external event/outcome text to Pariflow event and outcome candidates. Returns exact ids only; never executes trades.',
    inputSchema: z.object({
      whaleTradeId: z.string().min(1).optional(),
      eventId: z.string().min(1).optional(),
      q: z.string().min(2).optional(),
      externalEventTitle: z.string().min(2).optional(),
      externalOutcome: z.string().min(1).optional(),
      side: z.enum(['BUY', 'SELL', 'YES', 'NO', 'buy', 'sell', 'yes', 'no']).optional(),
      externalPrice: z.number().min(0.01).max(0.99).optional(),
      limit: z.number().int().min(1).max(10).optional().default(5),
    }),
  }, (input) => pariflowFetch('/api/agent/markets/resolve', { query: input }));

  jsonTool('prepare_trade_target', {
    title: 'Prepare Trade Target',
    description: 'Create or map a missing Pariflow outcome for a trusted whale print or high-confidence exact event match, then return an exact preview_trade target. Requires trade permission; never executes orders.',
    inputSchema: z.object({
      whaleTradeId: z.string().min(1).optional(),
      eventId: z.string().min(1).optional(),
      q: z.string().min(2).optional(),
      externalEventTitle: z.string().min(2).optional(),
      externalOutcome: z.string().min(1).optional(),
      side: z.enum(['BUY', 'SELL', 'YES', 'NO', 'buy', 'sell', 'yes', 'no']).optional(),
      externalPrice: z.number().min(0.01).max(0.99).optional(),
      limit: z.number().int().min(1).max(10).optional().default(5),
    }),
  }, (input) => pariflowFetch('/api/agent/markets/prepare-trade-target', { method: 'POST', body: input }), ADDITIVE_TOOL_ANNOTATIONS);

  jsonTool('get_account_summary', {
    title: 'Get Account Summary',
    description: 'Return balances, current account mode, and agent trading limits.',
    inputSchema: z.object({}),
  }, () => pariflowFetch('/api/agent/account'));

  const orderSchema = z.object({
    eventId: z.string().min(1),
    marketId: z.string().min(1).optional(),
    side: z.enum(['buy', 'sell']),
    amount: z.number().positive(),
    option: z.string().optional(),
    outcomeId: z.string().optional(),
    outcomeSide: z.enum(['YES', 'NO']).optional(),
    orderType: z.enum(['market', 'limit']).optional().default('market'),
    price: z.number().min(0.01).max(0.99).optional(),
    quoteId: z.string().min(8).optional(),
    accountMode: z.enum(['LIVE', 'DEMO']).optional().default('DEMO'),
    autoMinSize: z.boolean().optional(),
  });

  jsonTool('preview_trade', {
    title: 'Preview Trade',
    description: 'Preview a Pariflow trade without execution.',
    inputSchema: orderSchema,
  }, (input) => pariflowFetch('/api/agent/orders/preview', { method: 'POST', body: input }));

  jsonTool('place_trade', {
    title: 'Place Trade',
    description: 'Place a confirmed Pariflow trade. Requires exact market identifiers, confirm=true, and idempotencyKey.',
    inputSchema: orderSchema.extend({
      confirm: z.literal(true),
      idempotencyKey: z.string().min(8).max(160),
    }),
  }, (input) => pariflowFetch('/api/agent/orders', { method: 'POST', body: input }), DESTRUCTIVE_IDEMPOTENT_TOOL_ANNOTATIONS);

  jsonTool('list_orders', {
    title: 'List Orders',
    description: 'List the authenticated user orders visible to this agent key.',
    inputSchema: z.object({
      status: z.string().optional(),
      eventId: z.string().optional(),
      accountType: z.enum(['LIVE', 'DEMO', 'ALL']).optional().default('ALL'),
      limit: z.number().int().min(1).max(100).optional().default(50),
      offset: z.number().int().min(0).optional().default(0),
    }),
  }, (input) => pariflowFetch('/api/agent/orders', { query: input }));

  jsonTool('list_perps', {
    title: 'List Perpetual Markets',
    description: 'List every tradeable perpetual futures market (symbol is the venue coin, e.g. BTC) with live mark prices, funding rates, and max leverage.',
    inputSchema: z.object({
      symbol: z.string().optional(),
      assetClass: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional().default(500),
      offset: z.number().int().min(0).optional().default(0),
    }),
  }, (input) => pariflowFetch('/api/agent/perps/instruments', { query: input }));

  jsonTool('get_perp_market', {
    title: 'Get Perpetual Market',
    description: 'Get real-time market data, price bounds, fees, and funding for one perpetual futures contract. Symbol is the venue coin, e.g. BTC.',
    inputSchema: z.object({
      symbol: z.string().min(1),
    }),
  }, (input) => pariflowFetch('/api/agent/perps/instruments', { query: { symbol: input.symbol, limit: 1 } }));

  const perpOrderSchema = z.object({
    symbol: z.string().min(1),
    side: z.enum(['BUY', 'SELL', 'buy', 'sell']),
    size: z.number().positive(),
    leverage: z.number().int().min(1).max(100),
    accountMode: z.enum(['LIVE', 'DEMO']).optional().default('DEMO'),
  });

  jsonTool('preview_perp_order', {
    title: 'Preview Perpetual Order',
    description: 'Preview a perpetual futures order (estimated fill price, required margin, est liquidation price, fee).',
    inputSchema: perpOrderSchema,
  }, (input) => pariflowFetch('/api/agent/perps/orders/preview', { method: 'POST', body: input }));

  jsonTool('place_perp_order', {
    title: 'Place Perpetual Order',
    description: 'Place a confirmed perpetual futures order. Requires exact symbol, side (BUY/SELL), size, leverage, confirm=true, and fresh idempotencyKey.',
    inputSchema: perpOrderSchema.extend({
      confirm: z.literal(true),
      idempotencyKey: z.string().min(8).max(160),
      reduceOnly: z.boolean().optional(),
    }),
  }, (input) => pariflowFetch('/api/agent/perps/orders', { method: 'POST', body: input }), DESTRUCTIVE_IDEMPOTENT_TOOL_ANNOTATIONS);

  jsonTool('list_perp_positions', {
    title: 'List Perpetual Positions',
    description: 'List the authenticated user open perpetual futures positions with entry price, mark price, leverage, and unrealized PnL.',
    inputSchema: z.object({
      accountType: z.enum(['LIVE', 'DEMO', 'ALL']).optional().default('ALL'),
    }),
  }, (input) => pariflowFetch('/api/agent/perps/positions', { query: input }));

  const strategyConfigSchema = z.object({
    name: z.string().min(3).max(80).optional().default('30-day whale signal strategy'),
    accountMode: z.literal('DEMO').optional().default('DEMO'),
    durationDays: z.number().int().min(1).max(30).optional().default(30),
    scanIntervalMinutes: z.number().int().min(60).max(1440).optional().default(360),
    minSignalAmount: z.number().min(10000).max(1000000).optional().default(70000),
    maxExpiryDays: z.number().int().min(1).max(30).optional().default(7),
    slippageCents: z.number().min(0).max(0.05).optional().default(0.01),
    minRiskPct: z.number().min(0.01).max(0.1).optional().default(0.03),
    maxRiskPct: z.number().min(0.01).max(0.1).optional().default(0.1),
    maxPositionSize: z.number().min(50).max(1000).optional().default(500),
    maxOpenExposurePct: z.number().min(0.05).max(0.5).optional().default(0.4),
    maxDailyNewRisk: z.number().min(50).max(2500).optional().default(1000),
    maxSignalsPerRun: z.number().int().min(1).max(20).optional().default(5),
  });

  jsonTool('create_strategy', {
    title: 'Create Strategy',
    description: 'Create a persistent DEMO-only strategy draft. This does not start automation or place orders.',
    inputSchema: strategyConfigSchema,
  }, (input) => pariflowFetch('/api/agent/strategies', { method: 'POST', body: input }), ADDITIVE_TOOL_ANNOTATIONS);

  jsonTool('start_strategy', {
    title: 'Start Strategy',
    description: 'Explicitly activate a DEMO-only strategy. Runs the first scan now by default and schedules future scans.',
    inputSchema: z.object({
      strategyId: z.string().min(1).max(180),
      confirm: z.literal(true),
      runNow: z.boolean().optional().default(true),
    }),
  }, ({ strategyId, ...body }) => pariflowFetch(
    `/api/agent/strategies/${encodeURIComponent(strategyId)}/start`,
    { method: 'POST', body },
  ), DESTRUCTIVE_TOOL_ANNOTATIONS);

  jsonTool('pause_strategy', {
    title: 'Pause Strategy',
    description: 'Pause an active strategy and clear its next scheduled scan.',
    inputSchema: z.object({
      strategyId: z.string().min(1).max(180),
      reason: z.string().min(3).max(240).optional(),
    }),
  }, ({ strategyId, ...body }) => pariflowFetch(
    `/api/agent/strategies/${encodeURIComponent(strategyId)}/pause`,
    { method: 'POST', body },
  ), IDEMPOTENT_MUTATION_TOOL_ANNOTATIONS);

  jsonTool('get_strategy_status', {
    title: 'Get Strategy Status',
    description: 'Return a strategy lifecycle status, latest run, totals, and next scheduled scan.',
    inputSchema: z.object({
      strategyId: z.string().min(1).max(180),
    }),
  }, ({ strategyId }) => pariflowFetch(`/api/agent/strategies/${encodeURIComponent(strategyId)}`));

  jsonTool('list_strategies', {
    title: 'List Strategies',
    description: 'List the authenticated account strategies and their latest run.',
    inputSchema: z.object({
      status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED']).optional(),
      limit: z.number().int().min(1).max(50).optional().default(20),
    }),
  }, (input) => pariflowFetch('/api/agent/strategies', { query: input }));

  const transport = new transportModule.StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('Pariflow Agent MCP server running on stdio\n');
}

async function main() {
  const [command = 'help', ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  switch (command) {
    case 'configure': {
      const baseUrl = args.baseUrl || process.env.PARIFLOW_BASE_URL || DEFAULT_BASE_URL;
      const apiKey = args.apiKey || process.env.PARIFLOW_API_KEY;
      if (!apiKey) {
        throw new Error('Usage: set PARIFLOW_API_KEY, then run `pariflow-agent configure` (legacy: --api-key <key>)');
      }
      writeConfig({ baseUrl, apiKey });
      writeJson({ ok: true, configPath: CONFIG_PATH });
      return;
    }
    case 'connect': {
      const setupCode = args.code || process.env.PARIFLOW_SETUP_CODE;
      if (!setupCode) {
        throw new Error('Usage: set PARIFLOW_SETUP_CODE, then run `pariflow-agent connect` (legacy: --code <one-time-code>)');
      }
      writeJson(await connectWithSetupCode({
        baseUrl: args.baseUrl || process.env.PARIFLOW_BASE_URL || DEFAULT_BASE_URL,
        code: setupCode,
      }));
      return;
    }
    case 'mcp': {
      const setupCode = args.setupCode || process.env.PARIFLOW_SETUP_CODE;
      if (setupCode) {
        await connectWithSetupCode({
          baseUrl: args.baseUrl || process.env.PARIFLOW_BASE_URL || DEFAULT_BASE_URL,
          code: setupCode,
          skipWhenConfigured: true,
        });
      }
      await runMcpServer();
      return;
    }
    case 'top-trades':
      writeJson(await pariflowFetch('/api/agent/trades/top', {
        query: {
          date: args.date || 'today',
          limit: args.limit || 5,
          source: args.source || 'WHALE_ALERT',
          accountType: args.accountType || 'ALL',
          minAmount: args.minAmount || 10000,
        },
      }));
      return;
    case 'search-market':
    case 'search-markets':
      writeJson(await pariflowFetch('/api/agent/markets/search', {
        query: { q: args.q || args._.join(' '), limit: args.limit || 10, type: args.type },
      }));
      return;
    case 'resolve-market':
    case 'market-detail':
      writeJson(await pariflowFetch('/api/agent/markets/resolve', {
        query: {
          whaleTradeId: args.whaleTradeId,
          eventId: args.eventId,
          q: args.q || args._.join(' '),
          externalEventTitle: args.externalEventTitle,
          externalOutcome: args.externalOutcome,
          side: args.side,
          externalPrice: args.externalPrice,
          limit: args.limit || 5,
        },
      }));
      return;
    case 'prepare-trade-target':
      writeJson(await pariflowFetch('/api/agent/markets/prepare-trade-target', {
        method: 'POST',
        body: {
          whaleTradeId: args.whaleTradeId,
          eventId: args.eventId,
          q: args.q || args._.join(' '),
          externalEventTitle: args.externalEventTitle,
          externalOutcome: args.externalOutcome,
          side: args.side,
          externalPrice: args.externalPrice != null ? Number(args.externalPrice) : undefined,
          limit: args.limit != null ? Number(args.limit) : 5,
        },
      }));
      return;
    case 'account':
      writeJson(await pariflowFetch('/api/agent/account'));
      return;
    case 'preview-trade':
      writeJson(await pariflowFetch('/api/agent/orders/preview', {
        method: 'POST',
        body: orderBodyFromArgs(args),
      }));
      return;
    case 'trade': {
      const timeoutMs = args.timeout != null ? Number(args.timeout) * 1000 : undefined;
      const orderResult = await pariflowFetch('/api/agent/orders', {
        method: 'POST',
        body: orderBodyFromArgs(args, true),
        ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      });

      if ((args.wait === true || args.wait === 'true') && orderResult?.pending && (orderResult?.orderId || orderResult?.batchId)) {
        const orderId = orderResult.orderId;
        const batchId = orderResult.batchId;
        const maxWaitMs = args.waitTimeout != null ? Number(args.waitTimeout) * 1000 : 30_000;
        const start = Date.now();
        while (Date.now() - start < maxWaitMs) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          try {
            const listRes = await pariflowFetch('/api/agent/orders', {
              query: {
                ...(orderId ? { orderId } : { batchId }),
                limit: 1,
              },
              signal: AbortSignal.timeout(10_000),
            });
            const settled = orderId
              ? listRes?.orders?.find((o) => o.id === orderId)
              : listRes?.orders?.[0];
            const filledAmount = Number(settled?.amountFilled) || 0;
            const unfilledMarketHold = settled?.orderType !== 'limit'
              && settled?.status === 'open'
              && filledAmount <= 0;
            if (settled && settled.status !== 'processing' && settled.status !== 'pending' && !unfilledMarketHold) {
              orderResult.pending = false;
              orderResult.orderId = settled.id;
              orderResult.executionStatus = settled.status;
              orderResult.totalFilled = settled.amountFilled;
              orderResult.averagePrice = settled.price;
              orderResult.settledOrder = settled;
              delete orderResult.code;
              delete orderResult.warning;
              break;
            }
          } catch {
            // Keep polling until maxWaitMs
          }
        }
      }

      writeJson(orderResult);
      return;
    }
    case 'list-orders':
      writeJson(await pariflowFetch('/api/agent/orders', {
        query: {
          orderId: args.orderId || args.id,
          batchId: args.batchId,
          status: args.status,
          eventId: args.eventId,
          accountType: args.accountType || 'ALL',
          limit: args.limit || 50,
          offset: args.offset || 0,
        },
      }));
      return;
    case 'list-perps':
    case 'perps':
      writeJson(await pariflowFetch('/api/agent/perps/instruments', {
        query: {
          symbol: args.symbol,
          assetClass: args.assetClass,
          limit: args.limit,
          offset: args.offset,
        },
      }));
      return;
    case 'perp-market':
    case 'perp-detail': {
      const symbol = args.symbol || args._[0];
      if (!symbol) throw new Error('Usage: pariflow-agent perp-market --symbol BTC');
      writeJson(await pariflowFetch('/api/agent/perps/instruments', {
        query: { symbol, limit: 1 },
      }));
      return;
    }
    case 'preview-perp':
      writeJson(await pariflowFetch('/api/agent/perps/orders/preview', {
        method: 'POST',
        body: {
          symbol: args.symbol,
          side: args.side,
          size: args.size != null ? Number(args.size) : undefined,
          leverage: args.leverage != null ? Number(args.leverage) : undefined,
          accountMode: args.accountMode || 'DEMO',
        },
      }));
      return;
    case 'trade-perp': {
      if ((args.confirm !== true && args.confirm !== 'true') || !args.idempotencyKey) {
        throw new Error('Usage: pariflow-agent trade-perp --confirm --symbol BTC --side BUY --size 0.1 --leverage 5 --idempotency-key <key>');
      }
      const body = {
        symbol: args.symbol,
        side: args.side,
        size: args.size != null ? Number(args.size) : undefined,
        leverage: args.leverage != null ? Number(args.leverage) : undefined,
        accountMode: args.accountMode || 'DEMO',
        confirm: true,
        idempotencyKey: args.idempotencyKey,
        reduceOnly: args.reduceOnly === true || args.reduceOnly === 'true',
      };
      if (args.dev !== undefined) {
        body.dev = args.dev === true || args.dev === 'true';
      }
      const timeoutMs = args.timeout != null ? Number(args.timeout) * 1000 : undefined;
      writeJson(await pariflowFetch('/api/agent/perps/orders', {
        method: 'POST',
        body,
        ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      }));
      return;
    }
    case 'list-perp-positions':
    case 'perp-positions':
      writeJson(await pariflowFetch('/api/agent/perps/positions', {
        query: { accountType: args.accountType || 'ALL' },
      }));
      return;
    case 'create-strategy':
      writeJson(await pariflowFetch('/api/agent/strategies', {
        method: 'POST',
        body: {
          name: args.name || '30-day whale signal strategy',
          accountMode: 'DEMO',
          durationDays: args.durationDays != null ? Number(args.durationDays) : 30,
          scanIntervalMinutes: args.scanIntervalMinutes != null ? Number(args.scanIntervalMinutes) : 360,
          minSignalAmount: args.minSignalAmount != null ? Number(args.minSignalAmount) : 70000,
          maxExpiryDays: args.maxExpiryDays != null ? Number(args.maxExpiryDays) : 7,
          slippageCents: args.slippageCents != null ? Number(args.slippageCents) : 0.01,
          minRiskPct: args.minRiskPct != null ? Number(args.minRiskPct) : 0.03,
          maxRiskPct: args.maxRiskPct != null ? Number(args.maxRiskPct) : 0.1,
          maxPositionSize: args.maxPositionSize != null ? Number(args.maxPositionSize) : 500,
          maxOpenExposurePct: args.maxOpenExposurePct != null ? Number(args.maxOpenExposurePct) : 0.4,
          maxDailyNewRisk: args.maxDailyNewRisk != null ? Number(args.maxDailyNewRisk) : 1000,
          maxSignalsPerRun: args.maxSignalsPerRun != null ? Number(args.maxSignalsPerRun) : 5,
        },
      }));
      return;
    case 'start-strategy':
      if (!args.strategyId || (args.confirm !== true && args.confirm !== 'true')) {
        throw new Error('Usage: pariflow-agent start-strategy --strategy-id <id> --confirm');
      }
      writeJson(await pariflowFetch(`/api/agent/strategies/${encodeURIComponent(args.strategyId)}/start`, {
        method: 'POST',
        body: {
          confirm: true,
          runNow: args.runNow !== 'false',
        },
      }));
      return;
    case 'pause-strategy':
      if (!args.strategyId) {
        throw new Error('Usage: pariflow-agent pause-strategy --strategy-id <id> [--reason "..."]');
      }
      writeJson(await pariflowFetch(`/api/agent/strategies/${encodeURIComponent(args.strategyId)}/pause`, {
        method: 'POST',
        body: { reason: args.reason },
      }));
      return;
    case 'strategy-status':
      if (!args.strategyId) {
        throw new Error('Usage: pariflow-agent strategy-status --strategy-id <id>');
      }
      writeJson(await pariflowFetch(`/api/agent/strategies/${encodeURIComponent(args.strategyId)}`));
      return;
    case 'list-strategies':
      writeJson(await pariflowFetch('/api/agent/strategies', {
        query: { status: args.status, limit: args.limit || 20 },
      }));
      return;
    default:
      process.stdout.write(`Pariflow Agent CLI

Commands:
  configure                         Read PARIFLOW_API_KEY and save it locally (legacy flags remain supported)
  connect                           Claim PARIFLOW_SETUP_CODE and save the scoped key locally
  mcp                               Start the stdio MCP server; accepts PARIFLOW_SETUP_CODE on first run
  account
  top-trades [--date today] [--limit 5] [--source WHALE_ALERT|PARIFLOW|ALL] [--account-type LIVE|DEMO|ALL]
  search-markets --q "Query" [--type ALL|PREDICTION|PERP] [--limit 10]
  resolve-market --external-event-title "Will X happen?" --external-outcome "X" --side NO
  prepare-trade-target --whale-trade-id <id>
  prepare-trade-target --event-id <id> --external-event-title "Will X happen?" --external-outcome "X" --side NO [--external-price 0.4]
  market-detail --event-id <id>
  preview-trade --event-id <id> --side buy --amount 10 --option YES [--account-mode DEMO|LIVE] [--auto-min]
  trade --confirm --event-id <id> --side buy --amount 10 --option YES --idempotency-key <key> [--account-mode DEMO|LIVE] [--quote-id <quoteId>] [--async] [--wait] [--timeout 60] [--auto-min]
  list-orders [--order-id <id>] [--batch-id <id>] [--status open] [--account-type LIVE|DEMO|ALL]
  list-perps [--symbol BTC] [--asset-class CRYPTO] [--limit 500] [--offset 0]
  perp-market --symbol BTC
  preview-perp --symbol BTC --side BUY --size 0.1 --leverage 5 [--account-mode DEMO|LIVE]
  trade-perp --confirm --symbol BTC --side BUY --size 0.1 --leverage 5 --idempotency-key <key> [--account-mode DEMO|LIVE] [--timeout 60]
  list-perp-positions [--account-type LIVE|DEMO|ALL]
  create-strategy [--name "30-day whale signal strategy"] [--duration-days 30] [--scan-interval-minutes 360]
  start-strategy --strategy-id <id> --confirm [--run-now false]
  pause-strategy --strategy-id <id> [--reason "Paused by user"]
  strategy-status --strategy-id <id>
  list-strategies [--status ACTIVE]
`);
  }
}

main().catch((error) => {
  if (error?.payload?.devTrace) {
    printAdminDevTrace(error.payload.devTrace);
  }
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  if (error?.payload) {
    process.stderr.write(`${JSON.stringify(error.payload, null, 2)}\n`);
    if (typeof error.payload.traceId === 'string' && error.payload.traceId) {
      process.stderr.write(`traceId: ${error.payload.traceId}\n`);
    }
  }
  process.exit(1);
});
