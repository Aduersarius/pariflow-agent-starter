#!/usr/bin/env node
/**
 * DEMO-first runner for the Pariflow Agent CLI (`pariflow-agent`).
 * Reproduces the whale-alert screening rules from:
 * https://pariflow.com/blog/ai-trading-strategy-30-days
 *
 * Safety:
 * - Never executes LIVE trades.
 * - `--mode scan` is strictly read-only (`account` + `top-trades`).
 * - `--mode draft` creates a server-side DEMO strategy draft (does not start it).
 * - `--mode start` explicitly activates a DEMO strategy via `--confirm`.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCAL_SERVER = fileURLToPath(new URL('../src/pariflow-agent.mjs', import.meta.url));
const BIN = process.env.PARIFLOW_AGENT_BIN || process.execPath;
const BIN_PREFIX = process.env.PARIFLOW_AGENT_BIN ? [] : [LOCAL_SERVER];

function parseCli(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function runAgent(args) {
  try {
    const stdout = execFileSync(BIN, [...BIN_PREFIX, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    return JSON.parse(stdout);
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : err.message;
    console.error(`[pariflow-agent error] command: ${BIN} ${args.join(' ')}`);
    console.error(stderr);
    process.exit(1);
  }
}

function toNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function evaluateWhaleTape(raw, config) {
  const rows = Array.isArray(raw) ? raw : raw?.trades || raw?.items || raw?.data || [];
  const minAmount = config.minSignalAmount ?? 70000;
  const maxEntry = config.clientReviewGuardrails?.maxEntryPrice ?? 0.9;
  const maxPerEvent = config.clientReviewGuardrails?.maxCopiesPerEvent ?? 1;

  // Track earlier >=minAmount whale outcomes per event (backward-looking conflict check)
  const seenEventOutcome = new Map();
  const copiedPerEvent = new Map();
  const accepted = [];
  const rejected = [];

  for (const row of rows) {
    const id = row.id || row.whaleTradeId || 'unknown';
    const side = String(row.side || '').toUpperCase();
    const amount = toNumber(row.amount ?? row.usdAmount ?? row.notional) ?? 0;
    const price = toNumber(row.price ?? row.externalPrice);
    const eventKey = String(row.eventId || row.eventSlug || row.externalEventTitle || row.marketTitle || '');
    const outcome = String(row.outcome || row.externalOutcome || row.option || '').trim();

    if (side && side !== 'BUY') {
      rejected.push({ id, eventKey, reason: `side=${side} (BUY only)` });
      continue;
    }
    if (amount < minAmount) {
      rejected.push({ id, eventKey, reason: `amount=$${amount} < $${minAmount}` });
      continue;
    }
    if (!eventKey || !outcome) {
      rejected.push({ id, eventKey, reason: 'missing exact event/outcome mapping' });
      continue;
    }

    const prior = seenEventOutcome.get(eventKey);
    if (prior && prior !== outcome) {
      rejected.push({ id, eventKey, outcome, reason: `conflicting earlier whale on "${prior}"` });
      continue;
    }
    if (!prior) seenEventOutcome.set(eventKey, outcome);

    if (price !== null && price >= maxEntry) {
      rejected.push({ id, eventKey, outcome, price, reason: `entry price ${price} >= ${maxEntry} (poor payoff skew)` });
      continue;
    }

    const count = copiedPerEvent.get(eventKey) || 0;
    if (count >= maxPerEvent) {
      rejected.push({ id, eventKey, outcome, reason: `already accepted ${count}x for this event` });
      continue;
    }
    copiedPerEvent.set(eventKey, count + 1);
    accepted.push({ id, eventKey, outcome, amount, price });
  }

  return { totalRows: rows.length, accepted, rejected };
}

const args = parseCli(process.argv.slice(2));
const mode = args.mode || 'scan';
const configPath = resolve(args.config || 'configs/whale-replay-demo.json');
const config = JSON.parse(readFileSync(configPath, 'utf8'));

if (mode === 'scan') {
  const account = runAgent(['account']);
  const tape = runAgent([
    'top-trades',
    '--date', args.date || 'today',
    '--limit', String(args.limit || 25),
    '--source', 'WHALE_ALERT',
    '--min-amount', String(config.minSignalAmount),
  ]);
  const review = evaluateWhaleTape(tape, config);
  console.log(JSON.stringify({
    mode: 'READ_ONLY_SCAN',
    accountSummary: account,
    filterConfig: {
      minSignalAmount: config.minSignalAmount,
      maxEntryPrice: config.clientReviewGuardrails?.maxEntryPrice ?? 0.9,
      maxCopiesPerEvent: config.clientReviewGuardrails?.maxCopiesPerEvent ?? 1,
    },
    counts: {
      scanned: review.totalRows,
      accepted: review.accepted.length,
      rejected: review.rejected.length,
    },
    acceptedCandidates: review.accepted,
    rejectedSample: review.rejected.slice(0, 10),
  }, null, 2));
} else if (mode === 'draft') {
  const draft = runAgent([
    'create-strategy',
    '--name', config.name,
    '--duration-days', String(config.durationDays),
    '--scan-interval-minutes', String(config.scanIntervalMinutes),
    '--min-signal-amount', String(config.minSignalAmount),
    '--max-expiry-days', String(config.maxExpiryDays),
    '--slippage-cents', String(config.slippageCents),
    '--min-risk-pct', String(config.minRiskPct),
    '--max-risk-pct', String(config.maxRiskPct),
    '--max-position-size', String(config.maxPositionSize),
    '--max-open-exposure-pct', String(config.maxOpenExposurePct),
    '--max-daily-new-risk', String(config.maxDailyNewRisk),
    '--max-signals-per-run', String(config.maxSignalsPerRun),
  ]);
  console.log(JSON.stringify({
    note: 'DRAFT created (DEMO-only). No orders have been placed. Inspect the rules, then run --mode start --strategy-id <id>.',
    draft,
  }, null, 2));
} else if (mode === 'start') {
  if (!args['strategy-id']) {
    console.error('Missing --strategy-id <id>');
    process.exit(1);
  }
  // IMPORTANT: pass `--confirm` as a standalone flag (not `--confirm=true`)
  const started = runAgent([
    'start-strategy',
    '--strategy-id', args['strategy-id'],
    '--confirm',
  ]);
  console.log(JSON.stringify(started, null, 2));
} else if (mode === 'status') {
  if (!args['strategy-id']) {
    console.error('Missing --strategy-id <id>');
    process.exit(1);
  }
  console.log(JSON.stringify(runAgent(['strategy-status', '--strategy-id', args['strategy-id']]), null, 2));
} else if (mode === 'pause') {
  if (!args['strategy-id']) {
    console.error('Missing --strategy-id <id>');
    process.exit(1);
  }
  const cmd = ['pause-strategy', '--strategy-id', args['strategy-id']];
  if (args.reason) cmd.push('--reason', args.reason);
  console.log(JSON.stringify(runAgent(cmd), null, 2));
} else {
  console.error('Usage: node scripts/run-demo-strategy.mjs --mode <scan|draft|start|status|pause> [--config path] [--strategy-id id]');
  process.exit(1);
}
