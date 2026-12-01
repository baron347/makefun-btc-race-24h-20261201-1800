// BTC breakout race bot (make.fun btc-race-24h-20261201-1800, bars-replay/v1).
//
// Design, fitted on the frozen 24h dev window (1,440 one-minute cbBTC bars,
// 2026-11-30 18:01Z to 2026-12-01 18:00Z):
// - One-minute moves are mostly noise while a full-size round trip costs
//   ~26 bps in fee + slippage + pool impact, so fast scalping at full size
//   cannot win. The window dips early (58,082), then trends up for ~14
//   hours (to 61,192) and chops into the close (+2.7% overall). Mean
//   reversion, dip-buying and fast EMA flipping all lose money on this
//   window (fees eat every small move); only slow breakout riding wins.
// - ENTRY (breakout): buy with all cash when the close breaks above the
//   high of the previous 75 bars by at least 3 bps. A 75-bar (75-minute)
//   high is a real regime break, not a one-minute wiggle.
// - EXIT: sell everything on the first of (a) the close trailing 1.0%
//   below the peak close since entry, (b) the close falling 1.5% below
//   the entry close. The wide exits let a trend run: on dev the bot rides
//   one breakout from ~58,204 to ~60,760 (+4.4%) before the trail takes
//   it out, then catches a second, smaller leg.
// - The parameters sit on a plateau, not a spike: lookback 60-120 bars,
//   trail 100-120 bps and stop 150-200 bps are all profitable on the dev
//   window, and the same set is profitable on the neighbouring 24h window
//   (the 4h race's dev window, ending 8 hours earlier). 75 / 100 / 150 is
//   the middle of that plateau.
// - Long only, at most one position, all comparisons in exact integer
//   arithmetic on raw price units (no floats anywhere in the decision),
//   deterministic: pure functions of the closes seen so far. No network,
//   no wall clock, no randomness, no files outside the repository.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Breakout lookback in bars; entry premium, trailing stop and stop-loss in bps.
const LOOKBACK = 75;
const ENTRY_BPS = 3;
const TRAIL_BPS = 100;
const STOP_BPS = 150;
const MAX_SLIPPAGE_BPS = 300;

// Bot state (one run only; deterministic per run).
const closes: bigint[] = [];
let holding = false;
let entryClose = 0n;
let peakClose = 0n;
let seq = 0;

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    if (state.warmingUp) return [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = BigInt(bar.c);
    if (close <= 0n) return [];
    closes.push(close);

    const qty = state.positions.get(SYMBOL)?.qty ?? 0n;
    const cash = state.cash;

    if (holding) {
      if (close > peakClose) peakClose = close;
      const trailLine = (peakClose * BigInt(10_000 - TRAIL_BPS)) / 10_000n;
      const stopLine = (entryClose * BigInt(10_000 - STOP_BPS)) / 10_000n;
      if (close <= trailLine || close <= stopLine) {
        holding = false;
        if (qty > 0n) {
          return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `o${++seq}` }];
        }
      }
      return [];
    }

    // Flat: buy the breakout above the previous LOOKBACK-bar high.
    if (closes.length > LOOKBACK && cash > 0n) {
      let high = 0n;
      for (let k = closes.length - LOOKBACK - 1; k < closes.length - 1; k++) {
        if (closes[k] > high) high = closes[k];
      }
      if (close >= (high * BigInt(10_000 + ENTRY_BPS)) / 10_000n) {
        holding = true;
        entryClose = close;
        peakClose = close;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `o${++seq}` }];
      }
    }
    return [];
  },
});
