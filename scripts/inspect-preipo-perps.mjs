#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LOCAL_SERVER = fileURLToPath(new URL('../src/pariflow-agent.mjs', import.meta.url));
const BIN = process.env.PARIFLOW_AGENT_BIN || process.execPath;
const BIN_PREFIX = process.env.PARIFLOW_AGENT_BIN ? [] : [LOCAL_SERVER];
const WATCHLIST = ['SPCX', 'ANT', 'IO-ANTH', 'IO-OAI', 'NVDA', 'TSLA', 'GOLD', 'SILVER', 'SP500'];

const raw = execFileSync(BIN, [...BIN_PREFIX, 'list-perps', '--limit', '500'], { encoding: 'utf8' });
const parsed = JSON.parse(raw);
const instruments = Array.isArray(parsed) ? parsed : parsed?.instruments || parsed?.data || [];

const matched = instruments.filter((item) => {
  const sym = String(item.symbol || item.coin || '').toUpperCase();
  return WATCHLIST.some((w) => sym === w || sym.endsWith(`-${w}`));
});

console.log(JSON.stringify({
  totalPerpsAvailable: instruments.length,
  watchlistMatches: matched.length,
  note: 'Perps support DEMO preview via `pariflow-agent preview-perp --symbol <SYM> --side BUY --size 1 --leverage 2 --account-mode DEMO`. Live perps currently support market orders + TP/SL (limit orders are DEMO-only).',
  markets: matched,
}, null, 2));
