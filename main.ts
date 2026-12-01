// BTC 4h scalp race bot — slow-trend core + stacked $100 scalp lots,
// long-only, one CBBTC position, deterministic BigInt math.
//
// Why this shape: the race window is only 240 one-minute bars and an entry
// meets the bar only with at least 20 trades there, every buy at least
// $100 — so the bot is built to cycle, but the dev window shows that
// fast momentum alone LOSES money here (the best pure 5-bar ladder was
// -$7.32 over the 24h dev window: every rung barely covers the ~26 bps
// round-trip cost of fee + slippage + impact). The money on this window
// is in the slow drift (BTC rose +290 bps over the dev window), so the
// bot splits the job in two:
//
//   - CORE: one lot of up to $700, bought when the 60-bar return clears
//     +1.00% and held until the 60-bar return falls to -0.80% (or a 1.50%
//     trailing stop / 3.00% hard stop). It rides the drift and pays for
//     the cycling. The core buy always leaves at least $100 cash so the
//     scalp sleeve is never starved while the core is held.
//   - SCALP: up to 5 concurrent lots of $100 each, bought on a 5-bar
//     return of +0.18%. Each lot is its own trade: it exits whole on the
//     first ladder rung (+0.20% above its entry — a $100 lot's quarter
//     would be $25, under the $100 minimum sell, so the floor rule sells
//     the whole remainder instead) or on a hard exit (5-bar return at or
//     below -0.20%, 0.25% trail, 1.00% stop). Stacking lots is what clears
//     the trade bar: one lot at a time cycled only ~10 trades per 240
//     bars on the quiet slices, while 5 stacked lots at the +0.18%
//     threshold clear 21+ on every 240-bar slice of the dev window when
//     each slice is run standalone.
//
// REJECTION-PROOF SELLS (the lesson of the first grade): the replay
// rejects a sell that does not empty the position when it is worth under
// $100 at the latest close, and a bot that forgets a rejected lot strands
// its capital in a phantom position it can never sell. So this bot never
// issues a sell it has not checked: all lots exiting on a bar are bundled
// into ONE sell order, sent only when it empties the position or is worth
// at least $100 at the latest close; otherwise the lots are kept and the
// exit is retried on the next bar. A $100 lot sold after a fall is worth
// under $100, so that bundle waits for the price to recover instead of
// being rejected.
//
// Backtest (exact-port replay of the kit harness with the engine's
// below_min_notional rejection modelled, dev window 1440 bars, 30 Nov
// 10:00 -> 1 Dec 10:00 UTC): net PnL +$18.57, 191 trades, max drawdown
// 0.77%, worst standalone 240-bar slice 21 trades (above the 20-trade
// race bar). Five lots at the +0.18% threshold were chosen over four at
// +0.20% (+$17.52, 175 trades, worst slice 19) for the extra guardrail
// margin at a better PnL.
//
// Every order is a real decision on that bar's close — at most one buy
// per batch, sells drawn from the named lots, never split fills. All
// tunable values are constants at the top, in basis points unless noted.
// Deterministic: integer (BigInt) math only, no clock, no environment,
// no Math.random. The lots are tracked internally because the harness
// holds a single position per symbol: a buy pending from the last bar is
// recognised by the position growing on this bar.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

// ---------------------------------------------------------------- parameters
/** Lookback window, in bars, for the core trend return: 60 minutes. */
const C_W_BARS = 60;
/** Enter the core when the 60-bar return is at least this (bps): +1.00%. */
const CORE_UP_BPS = 100;
/** Exit the core (sell everything) when the 60-bar return falls to this (bps). */
const CORE_DOWN_BPS = -80;
/** Core trailing stop (bps below the peak close since entry): 1.50%. */
const CORE_TRAIL_BPS = 150;
/** Core hard stop (bps below the entry close): 3.00%. */
const CORE_STOP_BPS = 300;
/** Core size cap (quote units): $700. The buy leaves at least $100 cash. */
const CORE_SIZE_QUOTE_UNITS = 700_000_000n;
/** One scalp lot (quote units): $100, the race's minimum buy. */
const LOT_SIZE_QUOTE_UNITS = 100_000_000n;
/** Most scalp lots held at once: 5, chosen over 4 for guardrail margin
 *  (worst standalone 240-bar slice 21 trades vs 19 at a better PnL). */
const MAX_LOTS = 5;
/** Lookback window, in bars, for the scalp momentum return: 5 minutes. */
const S_W_BARS = 5;
/** Enter a scalp lot when the 5-bar return is at least this (bps): +0.18%.
 *  18 bps, not 20, clears the trade bar on the quietest dev slice. */
const SCALP_UP_BPS = 18;
/** Hard-exit a scalp lot when the 5-bar return falls to this (bps): -0.20%. */
const SCALP_DOWN_BPS = -20;
/** Scalp trailing stop (bps below the lot's peak close): 0.25%. */
const SCALP_TRAIL_BPS = 25;
/** Scalp hard stop (bps below the lot's entry close): 1.00%. */
const SCALP_STOP_BPS = 100;
/** Take-profit ladder (bps above the lot's entry close). A $100 lot's
 *  quarter is $25, under the $100 minimum sell, so the first rung hit
 *  sells the whole lot — each lot is one clean round trip. */
const TP_LADDER_BPS = [20, 40, 60, 80];
/** Slippage cap on every order (bps): wide open, so a gap never rejects. */
const MAX_SLIPPAGE_BPS = 10000;
/** Minimum buy / sell value (quote units): this race refuses a buy under
 *  $100, and a sell under $100 unless it empties the position. */
const MIN_QUOTE_UNITS = 100_000_000n;

const SYMBOL = 'CBBTC';
const BPS = 10000n;

interface Lot {
  qty: bigint;
  entry: bigint;
  peak: bigint;
  rung: number;
}

// ---------------------------------------------------------------- state
/** Every close seen so far, raw (price_scale 5), oldest first. */
const closes: bigint[] = [];
/** The core lot, or null when no core is held. */
let core: Lot | null = null;
/** Open scalp lots, oldest first. */
let lots: Lot[] = [];
/** 'core' | 'scalp' when a buy was decided on the previous bar and its
 *  fill has not been recognised yet; null otherwise. */
let pending: 'core' | 'scalp' | null = null;
/** Close of the bar on which the pending buy was decided. */
let pendingEntry = 0n;
/** Position quantity at the end of the previous decide call. */
let seenQty = 0n;

/** True when the W-bar return is at least `thresholdBps` (signed). */
function returnAtLeast(w: number, thresholdBps: number): boolean {
  if (closes.length <= w) return false;
  const now = closes[closes.length - 1];
  const then = closes[closes.length - 1 - w];
  return now * BPS >= then * (BPS + BigInt(thresholdBps));
}

/** True when the W-bar return is at or below `thresholdBps` (signed). */
function returnAtMost(w: number, thresholdBps: number): boolean {
  if (closes.length <= w) return false;
  const now = closes[closes.length - 1];
  const then = closes[closes.length - 1 - w];
  return now * BPS <= then * (BPS + BigInt(thresholdBps));
}

/** True when the latest close has fallen `bps` below `reference`. */
function fellBelow(reference: bigint, bps: number): boolean {
  if (reference === 0n || closes.length === 0) return false;
  const now = closes[closes.length - 1];
  return now * BPS < reference * (BPS - BigInt(bps));
}

/** True when the latest close has risen `bps` above `reference`. */
function roseAbove(reference: bigint, bps: number): boolean {
  if (reference === 0n || closes.length === 0) return false;
  const now = closes[closes.length - 1];
  return now * BPS > reference * (BPS + BigInt(bps));
}

await runBars({
  onBatch(state: BarsState): OrderInput[] {
    const close = state.close(SYMBOL);
    if (close === null) return [];
    closes.push(close);

    // Warm-up batches (if any) seed the lookback but never trade: the
    // replay would reject every order decided on one.
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL)?.qty ?? 0n;
    const cash = state.cash;

    // Recognise a pending buy's fill: the position grew since the last
    // decide call. A rejected buy leaves the quantity unchanged and the
    // pending flag is simply dropped.
    if (pending !== null && held > seenQty) {
      const filled = held - seenQty;
      const lot: Lot = { qty: filled, entry: pendingEntry, peak: pendingEntry, rung: 0 };
      if (pending === 'core') core = lot;
      else lots.push(lot);
      pending = null;
    } else if (pending !== null) {
      pending = null;
    }
    seenQty = held;

    // Core exit: sells everything left, scalp lots included. Selling the
    // whole position is always allowed, whatever its value.
    if (core !== null && held > 0n) {
      if (close > core.peak) core.peak = close;
      if (
        returnAtMost(C_W_BARS, CORE_DOWN_BPS) ||
        fellBelow(core.entry, CORE_STOP_BPS) ||
        fellBelow(core.peak, CORE_TRAIL_BPS)
      ) {
        core = null;
        lots = [];
        return [{ side: 'sell', symbol: SYMBOL, qty: held, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }

    // Scalp exits: collect every lot that wants out on this bar (hard
    // exit, or a ladder rung hit — a $100 lot's quarter is $25, under the
    // $100 floor, so any rung hit exits the whole lot). Bundle them into
    // ONE sell: a sell the replay would reject (under $100 without
    // emptying the position) is never sent — the lots are kept and the
    // exit is retried on the next bar instead.
    const scalpHeld = held - (core !== null ? core.qty : 0n);
    const exiting: Lot[] = [];
    for (const lot of lots) {
      if (scalpHeld <= 0n) break;
      if (close > lot.peak) lot.peak = close;
      const hardExit =
        returnAtMost(S_W_BARS, SCALP_DOWN_BPS) ||
        fellBelow(lot.entry, SCALP_STOP_BPS) ||
        fellBelow(lot.peak, SCALP_TRAIL_BPS);
      const rungHit =
        !hardExit &&
        lot.rung < TP_LADDER_BPS.length &&
        roseAbove(lot.entry, TP_LADDER_BPS[lot.rung]);
      if (hardExit || rungHit) exiting.push(lot);
    }
    if (exiting.length > 0) {
      let total = 0n;
      for (const lot of exiting) total += lot.qty;
      if (total > scalpHeld) total = scalpHeld;
      if (total > 0n && (total === held || state.value(SYMBOL, total, close) >= MIN_QUOTE_UNITS)) {
        lots = lots.filter((x) => !exiting.includes(x));
        return [{ side: 'sell', symbol: SYMBOL, qty: total, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      // Bundle too small to send without emptying the position: keep the
      // lots and retry next bar (their value recovers with the price, or
      // the core exit sweeps everything later).
    }

    // Entries: at most one buy per batch, core first. The core buy leaves
    // at least $100 cash so the scalp sleeve is never starved while the
    // core is held; a scalp lot is min($100, cash) and never under $100.
    if (core === null && pending === null && returnAtLeast(C_W_BARS, CORE_UP_BPS)) {
      const n = CORE_SIZE_QUOTE_UNITS < cash - MIN_QUOTE_UNITS ? CORE_SIZE_QUOTE_UNITS : cash - MIN_QUOTE_UNITS;
      if (n >= MIN_QUOTE_UNITS) {
        pendingEntry = close;
        pending = 'core';
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
    if (pending === null && lots.length < MAX_LOTS && returnAtLeast(S_W_BARS, SCALP_UP_BPS)) {
      const n = LOT_SIZE_QUOTE_UNITS < cash ? LOT_SIZE_QUOTE_UNITS : cash;
      if (n >= MIN_QUOTE_UNITS) {
        pendingEntry = close;
        pending = 'scalp';
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
    return [];
  },
});
