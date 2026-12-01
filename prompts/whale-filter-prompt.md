# Pariflow MCP Prompt Pack (Claude Code / Codex / Cursor)

## Turn 1 — Verify Connection & Read-Only Account Check
Call `get_started` and `get_account_summary`. Summarize my DEMO balance, key permissions, and account risk limits. Do not place any orders.

## Turn 2 — Read-Only Whale Shortlist (Separating Retrieval from Execution)
Use `get_top_trades` (source: `WHALE_ALERT`, minAmount: `70000`, limit: `25`). Filter to BUY-side signals resolving within 7 days that resolve to one exact outcome via `resolve_market`. Flag any signal that:
1. Conflicts with an earlier $70k+ whale on an opposite outcome in the same event.
2. Trades at or above 90 cents (poor payoff skew).
3. Duplicates an event already on the shortlist.
Return a Markdown table with accept/reject reasons. Do not place anything yet.

## Turn 3 — Create Bounded 30-Day DEMO Strategy Draft (Does Not Auto-Start)
Call `create_strategy` with:
- accountMode: "DEMO"
- durationDays: 30
- scanIntervalMinutes: 360
- minSignalAmount: 70000
- maxExpiryDays: 7
- slippageCents: 0.01
- minRiskPct: 0.03
- maxRiskPct: 0.10
- maxPositionSize: 500
- maxOpenExposurePct: 0.40
- maxDailyNewRisk: 1000
- maxSignalsPerRun: 5
Show me the saved draft ID and full rule summary before starting anything.

## Turn 4 — Explicit Activation & Inspection
Looks good. Call `start_strategy` with `confirm: true` and `runNow: true` for that strategy ID, then call `get_strategy_status`. Report accepted vs. skipped counts, any DEMO orders placed, the strategy end date, and the next scheduled scan time.

## Bonus — Pre-IPO & 24/7 TradFi Perps Research (Read-Only + DEMO Preview)
Call `list_perps` and pull live mark prices, hourly funding rates, and max leverage for SpaceX (`SPCX`), Anthropic (`ANT`, `IO-ANTH`), OpenAI (`IO-OAI`), `NVDA`, `GOLD`, and `SP500`. Then call `preview_perp_order` for a 2x long `DEMO` position on `SPCX` so I can inspect required isolated margin, estimated fees, and liquidation price without placing an order.
