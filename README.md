# btc-race-4h-20261201-1000

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/Jhoni1098/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/Jhoni1098/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Slow-trend core + stacked $100 scalp lots. The dev window shows fast momentum alone loses money here (best pure 5-bar ladder: -$7.32), while the slow drift pays (BTC +290 bps over the dev window) — so one $700 core lot rides the 60-bar trend (+1.00% in, -0.80% / 1.50% trail / 3.00% stop out) and up to 4 concurrent $100 scalp lots cycle on 5-bar momentum (+0.20% in, whole-lot exit on the first ladder rung or a 0.25% trail / 1.00% stop). Stacking lots is what clears the 20-trade bar: one lot at a time managed only ~10 trades per 240 bars on the quiet slices. Verified with the kit's own `grade-local` on the dev window (1440 bars): net PnL +$18.57, 190 trades, 0 rejected, max drawdown 0.77%, guardrails met (trades_ok, drawdown_ok, compliant), two executions reproduced byte for byte; still +$5.17 at 2x fees. Worst standalone 240-bar slice: 21 trades.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=nd0791d4&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
