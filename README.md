# Pariflow Agent Starter (MCP + CLI — DEMO-First Workflow)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)
<!-- Replace after claiming on glama.ai/mcp (required by awesome-mcp-servers PR checklist):
[![Glama MCP](https://glama.ai/mcp/servers/@Aduersarius/pariflow-agent-starter/badge.svg)](https://glama.ai/mcp/servers/@Aduersarius/pariflow-agent-starter)
-->

Starter templates, risk-bounded DEMO strategy configs, and Claude Code / Codex / Cursor workflows for the **Pariflow Agent MCP & CLI** (`pariflow-agent`).

Use an AI coding agent to pull large mapped prediction-market whale flow, filter conflicting signals, preview orders, inspect 211 perpetual futures (including Pre-IPO SpaceX/Anthropic/OpenAI and 24/7 NVDA/TSLA/Gold/S&P 500), and run a **persistent 30-day server-side DEMO strategy** against live market quotes — using a free `$10,000` virtual balance with zero real funds at risk.

> **Important Safety Boundaries**
> - **Read-only keys cannot trade.** Start with a read-only key for discovery, account checks, and order previews.
> - **Scheduled strategy automation is strictly `DEMO`-only.** Server-side strategies (`create_strategy` / `start_strategy`) cannot use `LIVE` funds (`DEMO_ONLY_AUTOMATION`).
> - **Drafts never auto-start.** `create_strategy` only saves rules; `start_strategy` requires explicit `confirm: true`.
> - **Direct orders require explicit confirmation + idempotency key.** `place_trade` and `place_perp_order` reject execution without `confirm: true` and a fresh `idempotencyKey` (`CONFIRM_REQUIRED`).
> - **Not affiliated with Paraflow.** Pariflow (`pariflow.com`) is a prediction market and perpetual futures trading platform; it is unrelated to the Paraflow AI design tool.

---

## Requirements

- **OS:** macOS or Linux
- **Runtime:** Node.js 20+ and `npm`
- **Account:** Free Pariflow account with `$10,000` virtual demo balance (`https://pariflow.com/trading-demo` — email or Google sign-up, no card or deposit required)

---

## Quick Setup (1-Click Guided or Manual CLI)

### Option A — 1-Click Setup in Claude Code, Codex, or Cursor (Recommended)

1. Sign in to [pariflow.com](https://pariflow.com) and open **Settings → Agent access**.
2. Create a scoped key (leave **trading disabled** for read-only exploration, or enable it to create/start `DEMO` strategies).
3. Click your client:
   - **Claude Code:** Opens Claude Code with a bounded setup prompt and a single-use 10-minute setup code.
   - **Codex:** Opens a new Codex task with the same prefilled setup prompt.
   - **Cursor:** Triggers Cursor's native 1-click MCP installer and copies the follow-up verification prompt to your clipboard.
4. The bootstrap installs `pariflow-agent` locally, exchanges the one-time setup code via `POST /api/agent/setup/claim`, writes `~/.pariflow/agent.json` with `0600` (owner-only) permissions, and calls `get_started` to confirm the connection. Your permanent key is never placed in a deep link or chat transcript.

### Option B — Manual CLI & Stdio MCP Setup

```bash
# 1. Install the local CLI + stdio MCP runtime (~/.local/bin/pariflow-agent)
curl -fsSL https://pariflow.com/api/agent/install | sh

# 2. Authenticate with a 10-minute setup code (recommended)
PARIFLOW_SETUP_CODE=YOUR_ONE_TIME_CODE "$HOME/.local/bin/pariflow-agent" connect

# OR configure with an API key directly (saved to ~/.pariflow/agent.json, mode 0600)
PARIFLOW_API_KEY=YOUR_AGENT_KEY "$HOME/.local/bin/pariflow-agent" configure

# Alternative: skip local file config and export environment variables
export PARIFLOW_BASE_URL=https://pariflow.com
export PARIFLOW_API_KEY=YOUR_AGENT_KEY
```

Add `pariflow` to your MCP client config:

**Claude Code (`claude mcp add`)**
```bash
claude mcp add pariflow -- sh -lc '"$HOME/.local/bin/pariflow-agent" mcp'
```

**Cursor (`.cursor/mcp.json`) / Claude Desktop / Generic MCP Clients**
```json
{
  "mcpServers": {
    "pariflow": {
      "command": "sh",
      "args": ["-lc", "\"$HOME/.local/bin/pariflow-agent\" mcp"]
    }
  }
}
```

**Codex (`~/.codex/config.toml`)**
```toml
[mcp_servers.pariflow]
command = "sh"
args = ["-lc", "\"$HOME/.local/bin/pariflow-agent\" mcp"]
```

Verify the server responds by asking your agent to call `get_started` and `get_account_summary`.

---

## Reproducing the 30-Day Whale-Tape Replay Workflow

This repo implements the exact rule set tested in Pariflow Research's 30-day paper replay ([methodology & full trade log](https://pariflow.com/blog/ai-trading-strategy-30-days), May 29 – June 27, 2026):

| Filter Stage | Alerts Cut | Remaining |
|---|---:|---:|
| Raw 30-day Polymarket whale-alert window | — | **26,885** |
| Buy side only | −6,561 | 20,324 |
| Trade size ≥ $70,000 | −17,817 | 2,507 |
| Maps cleanly to 1 exact outcome | −1,144 | 1,363 |
| Resolves within 7 days | −681 | 682 |
| No earlier opposite ≥$70k whale in same event | −346 | 336 |
| Fits bankroll/daily/exposure risk caps | −276 | **60 copied trades** |

**Recorded Replay Metrics & Honest Caveats (Paper Only — No Live Funds):**
- **Paper result:** `$5,000` start → `$8,954.09` (`+79.1%`), peaking at `$10,284` on June 24; 48 wins / 12 losses (80% win rate); `$22,449` total staked across 37 events (all 60 resolved within 22h; 42/60 within 3h).
- **Day-1 Drawdown:** The first 3 copied trades all lost (Thunder vs. Spurs `$500` @ 42¢, SK Brann twice `$270` @ 57¢ and `$230` @ 58¢), dropping the paper account **−20% to `$4,000`** before its first win.
- **High-Price Tail Risk (≥90¢):** 11 copies entered at 90¢+ won 10 times (`+$87`) and lost once (Spain @ 92¢, `−$479`) for **−$392 net**.
- **Duplicate Event Concentration:** 18 of 37 events were copied more than once; **half of all 12 losses** came from double-copied events (SK Brann, Turkiye, Korea Republic).
- **Slippage Assumption:** The replay assumed flat `1¢` slippage rather than full live orderbook depth impact.

Because of those findings, `scripts/run-demo-strategy.mjs` adds two client-side pre-flight guardrails when reviewing live candidates: flagging entries **`>= 0.90`** and flagging **duplicate events** before you confirm anything.

### Run the Starter Script (Safe Read-Only Dry Run First)

```bash
# Step 1: Read-only shortlist (zero orders, zero strategy writes)
node scripts/run-demo-strategy.mjs --mode scan

# Step 2: Create a DEMO strategy DRAFT (does NOT start or place orders)
node scripts/run-demo-strategy.mjs --mode draft --config configs/whale-replay-demo.json

# Step 3: Explicitly activate the DEMO strategy after inspecting the draft ID
node scripts/run-demo-strategy.mjs --mode start --strategy-id <STRATEGY_ID>

# Step 4: Check latest scheduled run, accepted/skipped counts, and next scan time
node scripts/run-demo-strategy.mjs --mode status --strategy-id <STRATEGY_ID>

# Step 5: Pause without deleting run history
node scripts/run-demo-strategy.mjs --mode pause --strategy-id <STRATEGY_ID> --reason "Completed demo test"
```

### Bonus: Inspect Pre-IPO & 24/7 TradFi Perpetuals via CLI

```bash
# Read-only scan of SpaceX (SPCX), Anthropic (ANT / IO-ANTH), OpenAI (IO-OAI), NVDA, GOLD, SP500
node scripts/inspect-preipo-perps.mjs
```

---

## Complete MCP Tool Surface (19 Tools + 1 Prompt)

Verified directly against `pariflow-agent.mjs` (`https://pariflow.com/api/agent/cli`). Every tool carries standard MCP `readOnlyHint` / `destructiveHint` / `idempotentHint` annotations.

| Category | MCP Tool | Permission | Purpose |
|---|---|---|---|
| Onboarding | `get_started` | local read | Returns safe flow, starter prompts, and response rules |
| Account | `get_account_summary` | `read` | Balances (`DEMO`/`LIVE`), active mode, and account risk limits |
| Discovery | `get_top_trades` | `read` | Largest mapped trades (`date`, `limit`, `source`, `accountType`, `minAmount`) |
| Discovery | `search_markets` | `read` | Search prediction events and perps (`q`, `type: ALL\|PREDICTION\|PERP`, `limit`) |
| Discovery | `resolve_market` | `read` | Resolve external title/whale print to exact Pariflow event/outcome IDs |
| Discovery | `prepare_trade_target` | `trade` | Map a missing outcome for a trusted high-confidence signal (never executes) |
| Predictions | `preview_trade` | `read` | Estimated fill price (`LIVE` returns short-lived `quoteId` + `quoteExpiresAt`) |
| Predictions | `place_trade` | `trade` | Execute `DEMO` or `LIVE` order (requires `confirm: true` + `idempotencyKey`) |
| Predictions | `list_orders` | `read` | Inspect recent orders (`status`, `eventId`, `accountType`, `limit`, `offset`) |
| Perps | `list_perps` | `read` | List 211 perp instruments with live mark prices, hourly funding, max leverage |
| Perps | `get_perp_market` | `read` | Live market bounds, fees, and funding for one perp symbol (e.g., `SPCX`, `BTC`) |
| Perps | `preview_perp_order` | `read` | Preview fill price, required isolated margin, est. liquidation price, fee |
| Perps | `place_perp_order` | `trade` | Execute `DEMO`/`LIVE` perp order (`confirm: true`, `idempotencyKey`, `reduceOnly`) |
| Perps | `list_perp_positions` | `read` | List open perp positions (`entry`, `mark`, `leverage`, unrealized P&L) |
| Strategies | `create_strategy` | `trade` | Save a persistent **DEMO-only** strategy draft (`DRAFT` state) |
| Strategies | `start_strategy` | `trade` | Activate draft (`confirm: true`, `runNow` default `true`); runs server-side |
| Strategies | `pause_strategy` | `trade` | Stop future scans while keeping run history |
| Strategies | `get_strategy_status` | `read` | Inspect lifecycle state, latest run totals, end date, and next scan |
| Strategies | `list_strategies` | `read` | List saved strategies filtered by `DRAFT\|ACTIVE\|PAUSED\|COMPLETED` |

> **CLI Flag Notes:** Always pass `--account-mode DEMO` explicitly on `preview-trade` and `trade` (omitting it defaults to `LIVE`). On `start-strategy`, pass `--confirm` as a standalone boolean flag (not `--confirm=true`).

---

## Documentation & Links

- Full Agent MCP & CLI docs: https://docs.pariflow.com/developers/agent-mcp-cli
- 30-Day Whale Replay Methodology: https://pariflow.com/blog/ai-trading-strategy-30-days
- Free `$10K` Demo Account: https://pariflow.com/trading-demo
- License: [MIT](LICENSE) — Educational and research tooling only; not financial or trading advice.
